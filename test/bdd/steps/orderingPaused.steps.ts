import { expect, type Page } from "@playwright/test";
import { Then, When } from "./fixtures";
import {
  type ButtonPlace,
  hold,
  measureShift,
  openMenu,
  orderCard,
  scrollTo,
  waitForHydration,
} from "../support/storefront";

// Ordering stops while a guest is in the checkout (#734).

const orderButton = (page: Page) =>
  orderCard(page).getByRole("button", {
    name: "Zahlungspflichtig bestellen",
    exact: true,
  });
const suggestions = (page: Page) =>
  orderCard(page).getByRole("region", { name: "Dazu passt" });
const addButton = (page: Page, name: string) =>
  suggestions(page).getByRole("button", { name: `${name} in den Warenkorb` });

/** The checkout asks every 10 s: until the press it gets no answer. */
When(
  "the restaurant pauses ordering as I place the order at the {word} of the screen",
  async ({ page, backend }, place: ButtonPlace) => {
    const button = orderButton(page);
    await expect(button).toBeEnabled();
    const asked = await hold(page, "**/api/shop/config?fresh=1", "GET");
    await backend.change({ acceptsOrders: false });
    await button.scrollIntoViewIfNeeded();
    await scrollTo(button, place);
    await page.waitForTimeout(600);
    await measureShift(page);
    // its lower part: the header may lie over the upper one
    await button.click({ position: { x: 100, y: 45 } });
    await expect.poll(asked.sent).toBeGreaterThan(0);
    asked.release();
  },
);

When(
  "the restaurant pauses ordering while I read the suggestions",
  async ({ page, backend }) => {
    const title = suggestions(page).getByRole("heading");
    await title.scrollIntoViewIfNeeded();
    await scrollTo(title, "top");
    await page.waitForTimeout(600);
    await measureShift(page);
    await backend.change({ acceptsOrders: false });
    // the checkout asks every 10 s
    await page.waitForResponse(
      async (response) =>
        response.url().includes("/api/shop/config?fresh=1") &&
        (await response.json()).acceptsOrders === false,
      { timeout: 15_000 },
    );
  },
);

When(
  "the restaurant pauses ordering before I go on from the menu to the checkout",
  async ({ page, backend }) => {
    await openMenu(page);
    await backend.change({ acceptsOrders: false });
    await page
      .getByRole("complementary", { name: "Ihre Bestellung" })
      .getByRole("link", { name: "Zur Kasse" })
      .click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Kasse" }),
    ).toBeVisible();
    await waitForHydration(page);
  },
);

/** Below the limit of 0.1, with room for a shop's own texts and fonts. */
Then("the page has hardly moved", async ({ page }) => {
  await page.waitForTimeout(500);
  const shift = await page.evaluate(() => window.shiftSincePress);
  expect(shift, "layout shift").toBeLessThanOrEqual(0.08);
});

When("the restaurant takes orders again", async ({ backend }) => {
  await backend.change({ acceptsOrders: true });
});

Then("the checkout suggests {string}", async ({ page }, name: string) => {
  // the checkout asks every 10 s whether the restaurant takes orders
  await expect(addButton(page, name)).toBeEnabled({ timeout: 15_000 });
  await expect(suggestions(page)).not.toContainText("Bestellpause");
});

Then("the checkout suggests nothing", async ({ page }) => {
  await expect(orderCard(page)).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(suggestions(page)).toHaveCount(0);
});

Then(
  "the checkout says that {string} cannot be added for now",
  async ({ page }, name: string) => {
    const button = addButton(page, name);
    await expect(button).toBeDisabled({ timeout: 15_000 });
    await expect(button).toHaveAccessibleDescription("Bestellpause");
    await expect(suggestions(page).getByText("Bestellpause")).toBeVisible();
    // a click all the same changes nothing
    await button.click({ force: true });
    await page.waitForLoadState("networkidle");
    await expect(button).toBeVisible();
  },
);

When("I add the suggestion {string}", ({ page }, name: string) =>
  addButton(page, name).click(),
);

Then("{string} is in my order", async ({ page }, name: string) => {
  await expect(
    orderCard(page).getByRole("group", { name: `Menge ${name}`, exact: true }),
  ).toBeVisible();
});
