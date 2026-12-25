import { expect, type Page } from "@playwright/test";
import { Then, When } from "./fixtures";
import {
  cartLoadsAgain,
  dishCard,
  gotoHydrated,
  orderCard,
} from "../support/storefront";

/** Holds the requests of a kind until `release`; counts them. */
async function hold(page: Page, url: string, method: string) {
  let sent = 0;
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(url, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    sent++;
    await released;
    await route.continue();
  });
  return { sent: () => sent, release };
}

/** The time a second request would need to start. */
const wouldBeSent = (page: Page) => page.waitForTimeout(500);

const addButton = (page: Page, name: string) =>
  dishCard(page, name).getByRole("button");

When(
  "I add a {string} with the keyboard, pressing Enter again and again",
  async ({ page }, name: string) => {
    const add = addButton(page, name);
    const write = await hold(page, "**/api/cart/lines", "POST");
    await add.focus();
    await page.keyboard.press("Enter");
    await expect.poll(write.sent).toBe(1);
    await expect(add).toBeDisabled();
    // the focus is where it was, not at the top of the page
    await expect(add).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    await wouldBeSent(page);
    write.release();
    await expect(add).toBeEnabled();
    expect(write.sent()).toBe(1);
  },
);

Then(
  "the button to add a {string} has the focus",
  async ({ page }, name: string) => {
    await expect(addButton(page, name)).toBeFocused();
  },
);

const logins = new WeakMap<object, () => number>();

When(
  "I log in with the keyboard, pressing Enter again and again",
  async ({ page, world }) => {
    await gotoHydrated(page, "/anmelden");
    const form = page.getByRole("main");
    const password = form.getByRole("textbox", {
      name: "Passwort",
      exact: true,
    });
    const login = await hold(page, "**/api/account/login", "POST");
    logins.set(world, login.sent);
    await form
      .getByRole("textbox", { name: "E-Mail", exact: true })
      .fill(world.email);
    await password.fill(world.password);
    await password.press("Enter");
    await expect.poll(login.sent).toBe(1);
    // the form's own way, then the button's
    await password.press("Enter");
    const button = form.getByRole("button", { name: "Anmelden", exact: true });
    await expect(button).toBeDisabled();
    await button.focus();
    await page.keyboard.press("Enter");
    await button.click({ force: true });
    await wouldBeSent(page);
    const answered = page.waitForResponse((r) =>
      r.url().includes("/api/account/login"),
    );
    login.release();
    await answered;
  },
);

Then("the login was sent once", async ({ world }) => {
  expect(logins.get(world)?.() ?? 0).toBe(1);
});

When("I try to load my cart again with the keyboard", async ({ page }) => {
  await cartLoadsAgain(page);
  const retry = page.getByRole("button", { name: "Erneut versuchen" });
  await retry.focus();
  await page.keyboard.press("Enter");
  await expect(retry).toHaveCount(0);
});

Then("the heading of the checkout has the focus", async ({ page }) => {
  await expect(
    page.getByRole("heading", { level: 1, name: "Kasse" }),
  ).toBeFocused();
});

When("I add each suggested dish with the keyboard", async ({ page }) => {
  const add = orderCard(page)
    .getByRole("region", { name: "Dazu passt" })
    .getByRole("button");
  await expect(add).toHaveCount(2);
  await add.first().focus();
  await page.keyboard.press("Enter");
  await expect(add).toHaveCount(1);
  // the next one has the focus: the same key adds it
  await expect(add).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(add).toHaveCount(0);
});

When(
  "I remove {string} from my order with the keyboard",
  async ({ page }, name: string) => {
    const remove = orderCard(page).getByRole("button", {
      name: `${name} entfernen`,
    });
    await remove.focus();
    await page.keyboard.press("Enter");
    await expect(remove).toHaveCount(0);
  },
);

const voucherField = (page: Page) =>
  orderCard(page).getByRole("textbox", { name: "Gutscheincode" });

When(
  "I enter the voucher {string}, pressing Enter again and again",
  async ({ page }, code: string) => {
    const write = await hold(page, "**/api/cart/vouchers", "POST");
    await voucherField(page).fill(code);
    await voucherField(page).press("Enter");
    await expect.poll(write.sent).toBe(1);
    await page.keyboard.press("Enter");
    await wouldBeSent(page);
    write.release();
    await expect(orderCard(page).getByRole("alert")).toContainText(
      "Gutscheincode ist ungültig",
    );
    expect(write.sent()).toBe(1);
  },
);

Then("the voucher field has the focus", async ({ page }) => {
  await expect(voucherField(page)).toBeFocused();
});

const wishlistRemovals = (page: Page) =>
  page
    .getByRole("main")
    .getByRole("button", { name: / von der Merkliste entfernen$/ });

When(
  "I remove the first dish from my wishlist with the keyboard",
  async ({ page }) => {
    if (!page.url().endsWith("/merkliste")) {
      await gotoHydrated(page, "/merkliste");
    }
    const removals = wishlistRemovals(page);
    await expect(removals.first()).toBeVisible();
    const count = await removals.count();
    await removals.first().focus();
    await page.keyboard.press("Enter");
    await expect(removals).toHaveCount(count - 1);
  },
);

Then(
  "the button to remove the next dish from my wishlist has the focus",
  async ({ page }) => {
    await expect(wishlistRemovals(page).first()).toBeFocused();
  },
);

/** Not on the document itself: Tab would start again at the top. */
Then("the focus is still on the page", async ({ page }) => {
  await expect
    .poll(() =>
      page.evaluate(
        () => !!document.activeElement?.closest("main, [role=dialog]"),
      ),
    )
    .toBe(true);
});
