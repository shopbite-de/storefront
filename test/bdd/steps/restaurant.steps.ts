import { expect } from "@playwright/test";
import { gotoHydrated, watchHydration } from "../support/storefront";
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

/** From the first page on; the clock goes on from there. */
Given(
  "the clock of my device is {int} {word} {word}",
  async ({ page }, amount: number, unit: string, way: string) => {
    const unitMs = { minute: 60_000, hour: 3_600_000, day: 86_400_000 }[
      unit.replace(/s$/, "")
    ];
    expect(unitMs).toBeDefined();
    const ms = amount * unitMs!;
    expect(["slow", "fast"]).toContain(way);
    watchHydration(page);
    await page.clock.install({
      time: Date.now() + (way === "slow" ? -ms : ms),
    });
  },
);

When("I open the start page", async ({ page }) => {
  await gotoHydrated(page, "/");
});

/** The footer comes to life only when it is seen; its status shows that. */
Then(
  /^the footer shows the year (at the restaurant|on my device)$/,
  async ({ page }, place: string) => {
    const footer = page.getByRole("contentinfo");
    await footer.scrollIntoViewIfNeeded();
    await expect(footer.getByRole("status")).toBeVisible();
    const year =
      place === "on my device"
        ? await page.evaluate(() => new Date().getFullYear())
        : new Intl.DateTimeFormat("en", {
            year: "numeric",
            timeZone: "Europe/Berlin",
          }).format();
    await expect(footer).toContainText(`© ${year} `);
  },
);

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
