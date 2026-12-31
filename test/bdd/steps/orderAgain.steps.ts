import { expect, type Page } from "@playwright/test";
import type { DataTable } from "playwright-bdd";
import type { Cart, Dish, DishDetail } from "../../../shared/domain";
import { Given, Then, When } from "./fixtures";
import {
  cartButton,
  escape,
  gotoHydrated,
  reads,
  waitForHydration,
} from "../support/storefront";

/** `POST /api/account/orders/<id>/again` */
const AGAIN = "**/api/account/orders/*/again";

const list = (cell = "") =>
  cell
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);

function required<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`The menu has no ${what}.`);
  return value;
}

/** A dish by its name, as the dish sheet knows it. */
async function detailOf(page: Page, name: string): Promise<DishDetail> {
  const found = await page.request.get("/api/search", {
    params: { query: name },
  });
  const { dishes } = (await found.json()) as { dishes: Dish[] };
  const { number } = required(
    dishes.find((dish) => dish.name === name),
    `"${name}"`,
  );
  const answer = await page.request.get("/api/menu/dishes", {
    params: { number },
  });
  return answer.json();
}

// Through the storefront's routes: the sheet of each dish has its scenarios
// in menu.feature.
Given("I have ordered", async ({ page }, table: DataTable) => {
  await gotoHydrated(page, "/");
  for (const row of table.hashes()) {
    const dish = await detailOf(page, row.dish!);
    const size = row.size
      ? required(
          dish.variantGroups
            .flatMap(({ options }) => options)
            .find((option) => option.name === row.size),
          row.size,
        ).id
      : undefined;
    const variant = size
      ? required(
          dish.variants.find(({ optionIds }) => optionIds.includes(size)),
          row.size!,
        )
      : undefined;
    const extras = dish.extraGroups.flatMap((group) => group.extras);
    const added = await page.request.post("/api/cart/lines", {
      headers: { origin: new URL(page.url()).origin },
      data: {
        dishId: dish.id,
        variantId: variant?.id ?? null,
        extraIds: list(row.with).map(
          (name) =>
            required(
              extras.find((extra) => extra.name === name),
              name,
            ).id,
        ),
        removedIngredientIds: list(row.without).map(
          (name) =>
            required(
              (variant ?? dish).ingredients.find(
                (ingredient) => ingredient.name === name,
              ),
              name,
            ).id,
        ),
        quantity: Number(row.quantity),
      },
    });
    expect(added.ok(), `"${row.dish}" goes into the cart`).toBe(true);
  }
  await gotoHydrated(page, "/bestellung/kasse");
  await page
    .getByRole("button", { name: "Zahlungspflichtig bestellen", exact: true })
    .click();
  await page.waitForURL(/\/bestellung\/[^/]+\/erfolg$/);
});

const againButton = (page: Page) =>
  page
    .getByRole("main")
    .getByRole("button", { name: /^Noch einmal bestellen ?: Bestellung \S+$/ });

async function openOrders(page: Page) {
  await gotoHydrated(page, "/konto/bestellungen");
  await expect(
    page.getByRole("main").getByRole("link", { name: /^Bestellung / }),
  ).toHaveCount(1);
}

/** The orders, unless the page already shows a button to order again. */
async function press(page: Page) {
  if (!(await againButton(page).isVisible())) await openOrders(page);
  await againButton(page).click();
}

When("I open my orders", async ({ page }) => {
  await openOrders(page);
});

When("I open that order", async ({ page }) => {
  await openOrders(page);
  await page
    .getByRole("main")
    .getByRole("link", { name: /^Bestellung / })
    .click();
  await page.waitForURL(/\/konto\/bestellung\/[^/]+$/);
  await waitForHydration(page);
});

When("I order it again", async ({ page }) => {
  await press(page);
});

When(
  "I open my orders and order it again before my cart is loaded",
  async ({ page }) => {
    let letGo = () => {};
    const isAnswered = new Promise<void>((done) => (letGo = done));
    await page.route("**/api/cart", async (route) => {
      await isAnswered;
      await route.continue();
    });
    // the page never comes to rest: press until it is hydrated
    await page.goto("/konto/bestellungen");
    const answered = page.waitForResponse(/\/again$/);
    let isSent = false;
    page.once("request", function note(request) {
      if (request.url().endsWith("/again")) isSent = true;
      else page.once("request", note);
    });
    await expect(async () => {
      if (!isSent) await againButton(page).click({ timeout: 1_000 });
      await expect.poll(() => isSent, { timeout: 500 }).toBe(true);
    }).toPass({ timeout: 15_000 });
    await answered;
    letGo();
  },
);

When("I order it again after a reload", async ({ page }) => {
  await page.unroute(AGAIN);
  await page.reload();
  await waitForHydration(page);
  await againButton(page).click();
});

When("I order it again with the keyboard", async ({ page }) => {
  await againButton(page).focus();
  await page.keyboard.press("Enter");
});

When("I press to order it again twice in a row", async ({ page }) => {
  await openOrders(page);
  await againButton(page).dblclick();
});

When("I order it again but the answer is lost", async ({ page }) => {
  await page.route(AGAIN, async (route) => {
    await route.fetch();
    await route.abort();
  });
  await press(page);
});

When("I order it again without a connection", async ({ page }) => {
  await page.route(AGAIN, (route) => route.abort());
  await press(page);
  await expect(againAlert(page)).toBeVisible();
  await page.unroute(AGAIN);
});

When("I order it again but my session has ended", async ({ page }) => {
  await openOrders(page);
  await page.context().clearCookies();
  await againButton(page).click();
});

/** What the cart sheet says about the order that was ordered again. */
const outcome = (page: Page) =>
  page
    .getByRole("dialog", { name: "Ihre Bestellung" })
    .getByRole("region", { name: "Noch einmal bestellt" });

const againAlert = (page: Page) => page.getByRole("main").getByRole("alert");

Then("the cart says {string}", async ({ page }, text: string) => {
  await expect(outcome(page)).toContainText(text);
});

Then("nothing is missing and every price is the same", async ({ page }) => {
  await expect(outcome(page)).toBeVisible();
  await expect(outcome(page).getByRole("listitem")).toHaveCount(0);
});

Then(
  "the cart says that these are missing",
  async ({ page }, table: DataTable) => {
    const items = outcome(page).getByRole("listitem");
    await expect(items).toHaveCount(table.raw().length);
    for (const [index, [dish, reason]] of table.raw().entries()) {
      await expect(items.nth(index)).toContainText(
        new RegExp(`${escape(dish!)}\\s*${escape(reason!)}`),
      );
    }
  },
);

Then(
  "the cart says that {string} costs {string}",
  async ({ page }, dish: string, price: string) => {
    const items = outcome(page).getByRole("listitem");
    await expect(items).toHaveCount(1);
    await expect(items).toContainText(dish);
    await expect(items).toContainText(reads(price));
  },
);

const cartOf = async (page: Page): Promise<Cart> =>
  (await page.request.get("/api/cart")).json();

Then("my cart holds exactly", async ({ page }, table: DataTable) => {
  await expect(outcome(page)).toBeVisible();
  // the backend's cart, and the sheet shows the same dishes
  const { lines } = await cartOf(page);
  const held = lines.map((line) =>
    [
      line.quantity,
      [
        line.name,
        ...line.extras.map(({ name }) => `+${name}`),
        ...line.removedIngredients.map((name) => `-${name}`),
      ].join(" "),
      line.variant.map(({ option }) => option).join(", "),
    ].join(" | "),
  );
  const wanted = table.raw().map((row) => row.join(" | "));
  expect(held.sort()).toEqual(wanted.sort());
  await expect(
    page
      .getByRole("dialog", { name: "Ihre Bestellung" })
      .getByRole("group", { name: /^Menge / }),
  ).toHaveCount(wanted.length);
});

Then("my cart holds {int} dishes", async ({ page }, count: number) => {
  await expect
    .poll(async () =>
      (await cartOf(page)).lines.reduce((sum, line) => sum + line.quantity, 0),
    )
    .toBe(count);
  // the header says so too, unless the sheet hides it from the guest: it
  // may still be about to open
  const sheet = page.getByRole("dialog", { name: "Ihre Bestellung" });
  await expect(async () => {
    if (await sheet.isVisible()) return;
    await expect(cartButton(page)).toHaveAccessibleName(
      `Warenkorb, ${count} Artikel`,
      { timeout: 500 },
    );
  }).toPass({ timeout: 10_000 });
});

When("I close the cart with the keyboard", async ({ page }) => {
  await expect(outcome(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(outcome(page)).toBeHidden();
});

Then("the button to order again has the focus", async ({ page }) => {
  await expect(againButton(page)).toBeFocused();
});

When("I choose the {string} anew", async ({ page }, name: string) => {
  await outcome(page)
    .getByRole("link", {
      name: new RegExp(`^Neu auswählen ?: ${escape(name)}$`),
    })
    .click();
});

Then("the dish sheet of {string} is open", async ({ page }, name: string) => {
  await expect(
    page.getByRole("dialog", { name: new RegExp(`${escape(name)}$`) }),
  ).toBeVisible();
});

Then(
  "I am told to press again and that nothing comes twice",
  async ({ page }) => {
    await expect(againAlert(page)).toContainText(
      "Bitte drücken Sie noch einmal",
    );
    await expect(againAlert(page)).toContainText("nicht doppelt");
  },
);

Then("I am asked to log in again", async ({ page }) => {
  await expect(againAlert(page)).toContainText("nicht mehr angemeldet");
  await expect(
    againAlert(page).getByRole("link", { name: "Neu anmelden" }),
  ).toBeVisible();
});

Then("my order says that the restaurant takes no orders", async ({ page }) => {
  await expect(
    page.getByRole("main").getByText("Gerade keine Bestellungen"),
  ).toBeVisible();
  await expect(againButton(page)).toHaveCount(0);
});

Given("{string} is off the menu", async ({ backend }, name: string) => {
  await backend.changeMenu(name, "gone");
});

Given("{string} is sold out for today", async ({ backend }, name: string) => {
  await backend.changeMenu(name, "sold out");
});

Given(
  "{string} is no longer made in {string}",
  async ({ backend }, name: string, option: string) => {
    await backend.changeMenu(name, "gone", option);
  },
);

Given(
  "{string} costs {string} now",
  async ({ backend }, name: string, price: string) => {
    await backend.changeMenu(name, parseFloat(price.replace(",", ".")));
  },
);
