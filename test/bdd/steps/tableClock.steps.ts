/** The days of the form for a table on a device with a wrong clock (#727). */
import { expect, type Page } from "@playwright/test";
import {
  hold,
  hydrated,
  letTimePass,
  waitForHydration,
} from "../support/storefront";
import { Given, Then, When } from "./fixtures";

const FORM = "/reservieren";
const DAY_MS = 86_400_000;
const picker = (page: Page) =>
  page.getByRole("main").getByLabel("Tag", { exact: true });
const inBerlin = (ms: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(ms);

const releases = new WeakMap<Page, () => void>();

Given("the shop's live answers take their time", async ({ page }) => {
  const { release } = await hold(page, "**/api/**fresh=1", "GET");
  releases.set(page, release);
});

When("I open the form for a table", async ({ page }) => {
  // every selection and list a guest sees, from the server's page on
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.assign(window, { seenDays: seen });
    const look = () => {
      const days = document.querySelector<HTMLSelectElement>("main select");
      if (days?.options.length) {
        const list = [...days.options].map(({ text }) => text.trim());
        const now = `${days.value}: ${list.join(", ")}`;
        if (now !== seen.at(-1)) seen.push(now);
      }
      requestAnimationFrame(look);
    };
    look();
  });
  await page.goto(FORM);
  await hydrated(page);
});

When("the shop's live answers arrive", async ({ page }) => {
  // the wrong moment had time to be seen
  await page.waitForTimeout(500);
  releases.get(page)!();
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(200);
});

Then("today is selected", async ({ page }) => {
  await expect(picker(page)).toHaveValue(inBerlin(Date.now()));
  await expect(picker(page).locator("option").first()).toHaveText(/Heute, /);
});

Then("the days never changed", async ({ page }) => {
  const seen = await page.evaluate(
    () => (window as unknown as { seenDays: string[] }).seenDays,
  );
  expect(seen).toHaveLength(1);
});

When("I choose the day after tomorrow", async ({ page }) => {
  await page.waitForTimeout(500);
  await picker(page).selectOption({ index: 2 });
});

Then("the day after tomorrow is still selected", async ({ page }) => {
  await expect(picker(page)).toHaveValue(inBerlin(Date.now() + 2 * DAY_MS));
});

When(
  "I leave the form for the start page, and a day passes",
  async ({ page }) => {
    await page
      .getByRole("banner")
      .getByRole("link", { name: "ShopBite Demo" })
      .first()
      .click();
    await expect(picker(page)).toHaveCount(0);
    await letTimePass(page, DAY_MS);
  },
);

When("I go to the form again", async ({ page }) => {
  await page.getByRole("main").locator(`a[href^="${FORM}"]`).first().click();
  await waitForHydration(page);
});

Then("the day selected is the new day", async ({ page }) => {
  await expect(picker(page)).toHaveValue(inBerlin(Date.now() + DAY_MS));
});
