import { expect } from "@playwright/test";
import { gotoHydrated } from "../support/storefront";
import { Given, Then, When } from "./fixtures";

Given("the restaurant is open", async ({ backend }) => {
  await backend.change({ hours: "open", acceptsOrders: true });
});

Given("the restaurant has closed for today", async ({ backend }) => {
  await backend.change({ hours: "closed-for-today" });
});

Given("the restaurant has paused ordering", async ({ backend }) => {
  await backend.change({ acceptsOrders: false });
});

When("the restaurant pauses ordering", async ({ backend }) => {
  await backend.change({ acceptsOrders: false });
});

When("I open the start page", async ({ page }) => {
  await gotoHydrated(page, "/");
});

Then("the header says that the restaurant is open", async ({ page }) => {
  await expect(page.getByRole("banner").getByRole("status")).toHaveText(
    /^\s*Geöffnet bis \d\d:\d\d\s*$/,
  );
});

Then("the header says that online ordering is paused", async ({ page }) => {
  await expect(page.getByRole("banner").getByRole("status")).toHaveText(
    /Online-Bestellpause, geöffnet bis \d\d:\d\d/,
    // the checkout asks every 10 s
    { timeout: 15_000 },
  );
});

Then("the start page says that online ordering is paused", async ({ page }) => {
  await expect(
    page.getByRole("main").getByRole("status").filter({ hasText: "geöffnet" }),
  ).toHaveText(/Online-Bestellung gerade pausiert, geöffnet bis \d\d:\d\d/);
});
