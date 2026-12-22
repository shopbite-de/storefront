import { expect, type Locator, type Page } from "@playwright/test";
import type { DataTable } from "playwright-bdd";
import { Given, Then, When } from "./fixtures";
import { definitionOf, escape, openCart } from "../support/storefront";

const orderCard = (page: Page) =>
  page.getByRole("region", { name: "Ihre Bestellung" });
const details = (page: Page) =>
  page.getByRole("region", { name: /Ihre Angaben/ });

/** Between two elements there may be no space, in an amount it does not break. */
const reads = (text: string) =>
  new RegExp(escape(text).replaceAll(" ", "\\s*"));

/**
 * What a guest could read of the feature; the checkout always links
 * "Liefergebiet und Versandkosten".
 */
const ABOUT_AREAS =
  /Liefergebiet (?!und Versandkosten)|Wohin wir liefern|Mindestbestellwert|je nach Adresse|liefern (leider )?nicht/;

/** The checkout has read who orders, and nothing is being loaded. */
async function settled(page: Page) {
  await page.waitForLoadState("networkidle");
  await expect(orderCard(page).getByRole("term").first()).toBeVisible();
}

/** The order button below the cart; its text says why it is off. */
async function expectNoOrder(page: Page, reason: string) {
  const button = orderCard(page).getByRole("button", { name: reads(reason) });
  await expect(button).toBeDisabled();
}

async function expectDeliveryCosts(scope: Locator, costs: string) {
  await expect(await definitionOf(scope, "Lieferung")).toHaveText(reads(costs));
}

Given("the restaurant delivers to", async ({ backend }, table: DataTable) => {
  await backend.setDeliveryAreas(
    table.hashes().map((row) => ({
      name: row.area!,
      postalCode: row["postal code"]!,
      ...(row.town && { town: row.town }),
      minimum: Number(row.minimum),
      fee: Number(row.fee),
    })),
  );
});

Given("the restaurant delivers everywhere", async ({ backend }) => {
  await backend.setDeliveryAreas([]);
});

Given("the question for my delivery area gets no answer", async ({ page }) => {
  await page.route("**/api/checkout/delivery-area", () => {});
});

When(
  "the restaurant stops delivering to me the moment I order",
  async ({ page, backend }) => {
    // after every check of the page, before the order reaches the backend
    await page.route("**/api/checkout/orders", async (route) => {
      await backend.setDeliveryAreas([
        { name: "Musterdorf", postalCode: "12346", minimum: 0, fee: 0 },
      ]);
      await route.continue();
    });
  },
);

When("I choose to pick it up instead", async ({ page }) => {
  await details(page).getByRole("button", { name: "Selbst abholen" }).click();
  await expect(
    details(page).getByText("Sie holen Ihre Bestellung bei uns ab."),
  ).toBeVisible();
});

When(
  "I add more {string} until the minimum is reached",
  async ({ page }, label: string) => {
    const more = orderCard(page).getByRole("button", {
      name: `${label}, eine mehr`,
    });
    const missing = details(page).getByText(/Es fehlen noch/);
    await expect(async () => {
      if (await missing.isVisible()) {
        await Promise.all([
          page.waitForResponse(
            (r) =>
              /\/api\/cart\/lines\//.test(r.url()) &&
              r.request().method() === "PATCH",
          ),
          more.click(),
        ]);
      }
      await expect(missing).toBeHidden({ timeout: 1000 });
    }).toPass({ timeout: 30_000 });
  },
);

Then("my cart lists the delivery areas", async ({ page }, table: DataTable) => {
  const cart = await openCart(page);
  await expect(cart.getByText("Wohin wir liefern")).toBeVisible();
  await expect(cart.getByRole("group").getByRole("listitem")).toHaveText(
    table.raw().map((cells) => reads(cells.join(" "))),
  );
});

Then("my cart shows the delivery costs {string}", async ({ page }, costs) => {
  await expectDeliveryCosts(await openCart(page), costs as string);
});

Then(
  "the checkout shows the delivery costs {string}",
  async ({ page }, costs: string) => {
    await expectDeliveryCosts(orderCard(page), costs);
  },
);

Then(
  "the confirmation shows the delivery costs {string}",
  async ({ page }, costs: string) => {
    await expect(
      await definitionOf(page.getByRole("main"), "Lieferkosten"),
    ).toHaveText(reads(costs));
  },
);

Then(
  "I am told I am in the delivery area {string} with the minimum {string} and the fee {string}",
  async ({ page }, area: string, minimum: string, fee: string) => {
    await expect(details(page)).toContainText(
      reads(
        `Wir liefern zu Ihnen: Liefergebiet ${area} Mindestbestellwert ${minimum} · Lieferkosten ${fee}`,
      ),
    );
  },
);

Then(
  "the checkout says only {string} about my address",
  async ({ page }, text: string) => {
    // the button above the notice is the last thing of the address
    await expect(details(page)).toHaveText(
      new RegExp(`Adresse bearbeiten\\s*${reads(text).source}\\s*$`),
    );
  },
);

Then(
  "I am told the restaurant does not deliver to {string}",
  async ({ page }, place: string) => {
    const text = reads(`Wir liefern leider nicht nach ${place}.`);
    await expect(details(page)).toContainText(text);
    // announced: the status region of the order card
    await expect(
      orderCard(page).getByRole("status").filter({ hasText: text }),
    ).toBeVisible();
  },
);

Then(
  "I am told what is missing to the minimum {string} of {string}",
  async ({ page }, minimum: string, area: string) => {
    const cart = await (await page.request.get("/api/cart")).json();
    const target = Number(minimum.replace(/[^\d]/g, ""));
    const missing = ((target - cart.subtotal.amountMinor) / 100)
      .toFixed(2)
      .replace(".", ",");
    const text = reads(
      `Es fehlen noch ${missing} € bis zum Mindestbestellwert.`,
    );
    await expect(details(page)).toContainText(text);
    await expect(details(page)).toContainText(
      reads(`Im Liefergebiet ${area} liefern wir ab ${minimum}.`),
    );
    await expect(
      details(page).getByRole("link", { name: "Zur Speisekarte" }),
    ).toBeVisible();
    await expect(
      orderCard(page).getByRole("status").filter({ hasText: text }),
    ).toBeVisible();
  },
);

Then(
  "the checkout does not let me order: {string}",
  async ({ page }, reason: string) => {
    await expectNoOrder(page, reason);
  },
);

Then("the checkout says nothing about delivery areas", async ({ page }) => {
  await settled(page);
  await expect(page.getByRole("main")).not.toContainText(ABOUT_AREAS);
});

Then("my cart says nothing about delivery areas", async ({ page }) => {
  await expect(await openCart(page)).not.toContainText(ABOUT_AREAS);
});
