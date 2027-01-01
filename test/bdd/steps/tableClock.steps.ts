/** The days of the form for a table on a device with a wrong clock (#727). */
import { expect, type Page } from "@playwright/test";
import {
  hold,
  hydrated,
  letTimePass,
  restaurantDate,
  waitForHydration,
} from "../support/storefront";
import { Given, Then, When } from "./fixtures";

const FORM = "/reservieren";
const DAY_MS = 86_400_000;
const picker = (page: Page) =>
  page.getByRole("main").getByLabel("Tag", { exact: true });
const timePicker = (page: Page) =>
  page.getByRole("main").getByLabel("Uhrzeit", { exact: true });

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
  await expect(picker(page)).toHaveValue(await restaurantDate(page));
  await expect(picker(page).locator("option").first()).toHaveText(/Heute, /);
});

Then("the days never changed", async ({ page }) => {
  const seen = await page.evaluate(async () => {
    // they are looked at once per frame: a change right before this is seen
    // after the next one
    for (let frame = 0; frame < 2; frame++) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    return (window as unknown as { seenDays: string[] }).seenDays;
  });
  expect(seen).toHaveLength(1);
});

When("I choose the day after tomorrow", async ({ page }) => {
  await page.waitForTimeout(500);
  await picker(page).selectOption({ index: 2 });
});

Then("the day after tomorrow is still selected", async ({ page }) => {
  await expect(picker(page)).toHaveValue(await restaurantDate(page, 2));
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
  await expect(picker(page)).toHaveValue(await restaurantDate(page, 1));
});

/** Tomorrow is preselected; the guest takes it, with its first time. */
When("I choose the first time of tomorrow", async ({ page }) => {
  await expect(picker(page)).toHaveValue(await restaurantDate(page, 1));
  await timePicker(page).selectOption({ index: 0 });
});

/** The server renders the page with hours it has kept. */
Given(
  "only the shop's live answers, which take their time, say that it is still open",
  async ({ page }) => {
    const { release } = await hold(page, "**/api/**fresh=1", "GET");
    let arrive = () => {};
    const arrived = new Promise<void>((resolve) => (arrive = resolve));
    await page.route(/\/api\/shop\/opening-hours\?fresh=1/, async (route) => {
      const response = await route.fetch();
      const hours = await response.json();
      for (const { interval } of hours.intervals) {
        interval.closes = { minutes: 22 * 60 };
      }
      await arrived;
      await route.fulfill({ response, json: hours });
    });
    releases.set(page, () => {
      release();
      arrive();
    });
  },
);

Then("today can be chosen now", ({ page }) =>
  expect(picker(page).locator("option").first()).toBeEnabled(),
);

Then("tomorrow is still selected, with its first time", async ({ page }) => {
  await expect(picker(page)).toHaveValue(await restaurantDate(page, 1));
  expect(
    await timePicker(page).evaluate(
      (times: HTMLSelectElement) => times.selectedIndex,
    ),
  ).toBe(0);
});

When("I look at another tab for a moment", ({ page }) =>
  page.evaluate(async () => {
    for (const state of ["hidden", "visible"]) {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: state,
      });
      document.dispatchEvent(new Event("visibilitychange"));
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }),
);

When("I look for a table and go back before the answers", async ({ page }) => {
  await page
    .getByRole("main")
    .getByRole("button", { name: "Freie Tische zeigen" })
    .click();
  await expect(picker(page)).toHaveCount(0);
  // the step has its entry in the history
  await page.waitForFunction(() => history.state?.tableStep !== undefined);
  await page.goBack();
  await expect(picker(page)).toBeVisible();
});

Given("no live answer of the shop arrives", ({ page }) =>
  page.route("**/api/**fresh=1", (route) => route.abort()),
);

/** The device's clock goes on, `performance.now()` stands still. */
When("my device sleeps for {int} {word}", async ({ page }, amount, unit) => {
  const ms = amount * (unit.startsWith("hour") ? 3_600_000 : 60_000);
  await page.evaluate(async (slept) => {
    const now = Date.now.bind(Date);
    for (const state of ["hidden", "visible"]) {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: state,
      });
      if (state === "visible") Date.now = () => now() + slept;
      document.dispatchEvent(new Event("visibilitychange"));
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }, ms);
});

/** The day stays as preselected; the shop offers two other times of it. */
When("I look for a table, and only other times are free", async ({ page }) => {
  await page.route("**/api/reservations/options", async (route) => {
    const response = await route.fetch();
    const answer = await response.json();
    const [option] = answer.options;
    const later = new Date(Date.parse(option.startsAt) + 1_800_000);
    await route.fulfill({
      response,
      json: {
        ...answer,
        wished: "full",
        options: [option, { ...option, startsAt: later.toISOString() }],
      },
    });
  });
  await page
    .getByRole("main")
    .getByRole("button", { name: "Freie Tische zeigen" })
    .click();
  await expect(freeTimes(page)).toHaveCount(2);
});

const freeTimes = (page: Page) =>
  page.getByRole("main").getByRole("listitem").getByRole("button");
Then("I can choose from the free times again", ({ page }) =>
  expect(freeTimes(page)).toHaveCount(2),
);
