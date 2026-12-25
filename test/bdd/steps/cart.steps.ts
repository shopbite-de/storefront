import { expect } from "@playwright/test";
import { Then, When } from "./fixtures";
import {
  cartButton,
  cartLine,
  cartLoadsAgain,
  definitionOf,
  expectCartNotLoaded,
  failCartLoads,
  hydrated,
  openCart,
  waitForHydration,
} from "../support/storefront";

Then(
  "my cart holds {int} {string}",
  async ({ page }, quantity: number, label: string) => {
    const cart = await openCart(page);
    await expect(cart.getByRole("heading", { level: 3 })).toHaveText([label]);
    await expect(cartLine(cart, label).getByRole("status")).toHaveText(
      String(quantity),
    );
  },
);

Then("my cart total is {string}", async ({ page }, total: string) => {
  const cart = await openCart(page);
  await expect(await definitionOf(cart, "Gesamt")).toHaveText(total);
});

When("I add one more {string} in my cart", async ({ page }, label: string) => {
  const cart = await openCart(page);
  await Promise.all([
    page.waitForResponse(
      (r) =>
        /\/api\/cart\/lines\//.test(r.url()) &&
        r.request().method() === "PATCH",
    ),
    cartLine(cart, label)
      .getByRole("button", { name: `${label}, eine mehr` })
      .click(),
  ]);
});

When("I remove {string} from my cart", async ({ page }, label: string) => {
  const cart = await openCart(page);
  await Promise.all([
    page.waitForResponse(
      (r) =>
        /\/api\/cart\/lines\//.test(r.url()) &&
        r.request().method() === "DELETE",
    ),
    cartLine(cart, label)
      .getByRole("button", { name: `${label} entfernen` })
      .click(),
  ]);
});

Then("my cart is empty", async ({ page }) => {
  const cart = await openCart(page);
  await expect(
    cart.getByText(/Der Warenkorb ist (noch )?leer\./),
  ).toBeVisible();
  await expect(cart.getByRole("heading", { level: 3 })).toHaveCount(0);
});

When("I load the page again but my cart cannot be loaded", async ({ page }) => {
  await failCartLoads(page);
  await page.reload();
  await waitForHydration(page);
});

When("I load the page again but my cart does not arrive", async ({ page }) => {
  await page.route("**/api/cart", () => {});
  await page.reload();
  await hydrated(page);
});

Then("my cart says that it is loading", async ({ page }) => {
  const cart = await openCart(page);
  await expect(
    cart.getByRole("status").filter({ hasText: "Ihr Warenkorb wird geladen" }),
  ).toBeVisible();
  await expect(cart.getByText(/Warenkorb ist (noch )?leer/)).toHaveCount(0);
});

Then("the cart button names no number of dishes", async ({ page }) => {
  await expect(cartButton(page)).toHaveAccessibleName("Warenkorb");
  await expect(cartButton(page)).not.toContainText(/\d/);
});

Then("my cart says that it could not be loaded", async ({ page }) => {
  await expectCartNotLoaded(await openCart(page));
});

When("I try to load my cart again", async ({ page }) => {
  await cartLoadsAgain(page);
  const retry = page.getByRole("button", { name: "Erneut versuchen" });
  await retry.click();
  await expect(retry).toHaveCount(0);
});
