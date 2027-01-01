import { expect, type Page } from "@playwright/test";
import { Given, Then, When } from "./fixtures";
import { escape } from "../support/storefront";
import { when } from "./laterToday.steps";

/** Orders for another day (#694). */

const daySelect = (page: Page) =>
  when(page).getByRole("combobox", { name: "Tag" });

/** The day in so many days on the restaurant's calendar, and in words. */
async function dayIn(page: Page, days: number) {
  const { timeZone } = await (
    await page.request.get("/api/shop/config")
  ).json();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone }).format();
  const day = new Date(Date.parse(today) + days * 86_400_000);
  return {
    date: day.toISOString().slice(0, 10),
    words: new Intl.DateTimeFormat("de-DE", {
      weekday: "long",
      day: "numeric",
      month: "long",
      timeZone: "UTC",
    }).format(day),
  };
}

Given(
  "the restaurant takes orders up to {int} days ahead",
  async ({ backend }, preorderDays: number) => {
    await backend.change({ preorderDays });
  },
);

When("the restaurant takes orders for today only", async ({ backend }) => {
  await backend.change({ preorderDays: 0 });
});

When(
  "the restaurant takes orders up to {int} day(s) ahead by now",
  async ({ backend }, preorderDays: number) => {
    await backend.change({ preorderDays });
  },
);

When("I wait for the checkout to notice", async ({ page }) => {
  // it asks every 10 s
  await expect(daySelect(page)).toHaveCount(0, { timeout: 15_000 });
});

Then(
  "I am asked for a time of today instead of the other day",
  async ({ page }) => {
    await expect(when(page).getByRole("alert")).toContainText(
      "Bestellungen für einen anderen Tag sind nicht mehr möglich. Bitte wählen Sie eine Zeit für heute.",
    );
    await expect(when(page).getByRole("textbox")).toHaveValue("");
    await expect(
      page.getByRole("button", { name: "Bitte eine Zeit wählen" }),
    ).toBeDisabled();
  },
);

Then("I read that my order is for today", async ({ page }) => {
  await expect(when(page)).toContainText("Sie bestellen für heute.");
  await expect(page.locator("#kasse-gewaehlte-zeit")).toContainText(
    /Lieferung heute .+, \d\d:\d\d Uhr/,
  );
});

Then("the restaurant has my order for today", async ({ page }) => {
  const id = new URL(page.url()).pathname.split("/").at(-2);
  const order = await (await page.request.get(`/api/orders/${id}`)).json();
  expect(order.wishedTime.date).toBe((await dayIn(page, 0)).date);
});

Then("I am told that the day is too far ahead", async ({ page }) => {
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Ihre Bestellung wurde noch nicht aufgegeben." })
      .filter({
        hasText: "Für diesen Tag nehmen wir noch keine Bestellungen an.",
      }),
  ).toBeVisible();
});

Then("I am asked for another day than the one I chose", async ({ page }) => {
  await expect(when(page).getByRole("alert")).toContainText(
    "Der gewählte Tag ist nicht mehr möglich. Bitte wählen Sie einen anderen.",
  );
  await expect(daySelect(page)).toHaveValue("");
});

Given("the restaurant has a day off today", async ({ backend }) => {
  await backend.change({ daysOff: [0] });
});

Given(
  "the restaurant has a day off in {int} day(s)",
  async ({ backend }, days: number) => {
    await backend.change({ daysOff: [days] });
  },
);

When(
  "the restaurant enters a day off in {int} day(s)",
  async ({ backend }, days: number) => {
    await backend.change({ daysOff: [days] });
  },
);

When(
  "I choose the day in {int} day(s) with the keyboard",
  async ({ page }, days: number) => {
    await chooseDay(page, (await dayIn(page, days)).words);
  },
);

When("I choose today with the keyboard", async ({ page }) => {
  await chooseDay(page, "Heute");
});

async function chooseDay(page: Page, words: string) {
  const select = daySelect(page);
  await expect(select).toBeEnabled();
  const top = await when(page).evaluate((section) => {
    const next = section.nextElementSibling ?? section.parentElement!;
    return next.getBoundingClientRect().top + window.scrollY;
  });
  await page.evaluate((before) => {
    (window as unknown as { dayTop: number }).dayTop = before;
    const time = document.querySelector("#delivery-time");
    if (time) {
      (window as unknown as { timeTop: number }).timeTop =
        time.getBoundingClientRect().top + window.scrollY;
    }
  }, top);
  await select.focus();
  const chosen = () =>
    select.evaluate(
      (element) =>
        (element as HTMLSelectElement).selectedOptions[0]?.textContent ?? "",
    );
  const count = await select.getByRole("option").count();
  const key = words === "Heute" ? "ArrowUp" : "ArrowDown";
  for (let step = 0; step < count; step++) {
    if ((await chosen()).includes(words)) break;
    const before = await select.inputValue();
    await page.keyboard.press(key);
    await expect(select).not.toHaveValue(before);
  }
  expect(await chosen()).toContain(words);
  await expect(select).toBeFocused();
}

Then("nothing stands between the day and the time", async ({ page }) => {
  await expect(when(page).getByRole("textbox")).toBeVisible();
  const gap = await page.evaluate(() => {
    const day = document.querySelector("#delivery-day-hint")!;
    const time = document.querySelector('label[for="delivery-time"]')!;
    return (
      time.getBoundingClientRect().top - day.getBoundingClientRect().bottom
    );
  });
  // the usual distance of two fields
  expect(gap, "pixels between them").toBeGreaterThan(0);
  expect(gap, "pixels between them").toBeLessThanOrEqual(24);
});

Then("I am asked for a day, and none is chosen", async ({ page }) => {
  await expect(when(page)).toContainText("Bitte wählen Sie einen anderen Tag.");
  await expect(daySelect(page)).toHaveValue("");
});

Then("the order button asks for a day", async ({ page }) => {
  await expect(
    page.getByRole("button", { name: "Bitte einen Tag wählen" }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Zahlungspflichtig bestellen" }),
  ).toHaveCount(0);
});

Then("my order is for today, with a time filled in", async ({ page }) => {
  await expect(when(page).getByRole("textbox")).toHaveValue(/^\d\d:\d\d$/);
  await expect(daySelect(page).locator("option:checked")).toHaveText("Heute");
});

Then(
  "I read above the order button the day in {int} day(s) and {string}",
  async ({ page }, days: number, time: string) => {
    const { words } = await dayIn(page, days);
    await expect(page.locator("#kasse-gewaehlte-zeit")).toContainText(
      `am ${words}, ${time} Uhr`,
    );
  },
);

Then(
  "the restaurant has my order for {string} in {int} day(s)",
  async ({ page }, time: string, days: number) => {
    const id = new URL(page.url()).pathname.split("/").at(-2);
    const order = await (await page.request.get(`/api/orders/${id}`)).json();
    const [hours, minutes] = time.split(":").map(Number);
    expect(order.wishedTime).toMatchObject({
      date: (await dayIn(page, days)).date,
      time: { minutes: hours! * 60 + minutes! },
    });
  },
);

Then(
  "the page tells me the day in {int} day(s) and {string}",
  async ({ page }, days: number, time: string) => {
    const { words } = await dayIn(page, days);
    await expect(
      page.getByRole("region", { name: "Stand Ihrer Bestellung" }),
    ).toContainText(
      new RegExp(`Wunsch(liefer|abhol)zeit: ${escape(words)}, ${time} Uhr`),
    );
  },
);

Then(
  "the list has my order as received, for the day in {int} day(s) and {string}",
  async ({ page }, days: number, time: string) => {
    const { words } = await dayIn(page, days);
    await expect(
      page.getByRole("main").getByRole("link", { name: /^Bestellung / }),
    ).toContainText(`Erhalten · Wunschlieferzeit: ${words}, ${time} Uhr`);
  },
);

Then(
  "I am told that the restaurant is closed on that day",
  async ({ page }) => {
    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: "Ihre Bestellung wurde noch nicht aufgegeben." })
        .filter({ hasText: "An diesem Tag haben wir geschlossen." }),
    ).toBeVisible();
  },
);

const offeredDays = (page: Page) =>
  daySelect(page).locator("option:not([disabled])");

Then(
  "the day in {int} day(s) is no longer offered",
  async ({ page }, days: number) => {
    const { words } = await dayIn(page, days);
    await expect(offeredDays(page)).not.toHaveCount(0);
    await expect(offeredDays(page).filter({ hasText: words })).toHaveCount(0);
    await expect(daySelect(page)).toHaveValue("");
  },
);

Then(
  "the checkout offers today and the day in {int} day(s)",
  async ({ page }, days: number) => {
    const { words } = await dayIn(page, days);
    await expect(offeredDays(page)).toHaveText(["Heute", words]);
  },
);

Then("the checkout offers no other day", async ({ page }) => {
  await expect(
    when(page).getByRole("textbox", { name: "Wunschlieferzeit" }),
  ).toBeEnabled();
  await expect(daySelect(page)).toHaveCount(0);
});

Then("the choice of the day moved nothing", async ({ page }) => {
  const moved = await when(page).evaluate((section) => {
    const next = section.nextElementSibling ?? section.parentElement!;
    const { dayTop } = window as unknown as { dayTop: number };
    return next.getBoundingClientRect().top + window.scrollY - dayTop;
  });
  expect(Math.abs(moved), "pixels the page moved by").toBeLessThanOrEqual(1);
});

Then(
  "neither the choice of the day nor the time field moved",
  async ({ page }) => {
    const moved = await when(page).evaluate((section) => {
      const next = section.nextElementSibling ?? section.parentElement!;
      const { dayTop, timeTop } = window as unknown as {
        dayTop: number;
        timeTop: number;
      };
      const time = document.querySelector("#delivery-time")!;
      return [
        next.getBoundingClientRect().top + window.scrollY - dayTop,
        time.getBoundingClientRect().top + window.scrollY - timeTop,
      ];
    });
    for (const by of moved) {
      expect(Math.abs(by), `pixels moved: ${moved}`).toBeLessThanOrEqual(1);
    }
  },
);
