import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import ICAL from "ical.js";
import { gotoHydrated } from "../support/storefront";
import { Given, Then, When } from "./fixtures";
import { codeOf, main, state, tomorrow } from "./tableRequest.steps";

/** A confirmed table in the guest's calendar (#747). */
const button = (page: Page) =>
  main(page).getByRole("link", { name: "In den Kalender", exact: true });

/** The files the guest has got, the newest last. */
const files = new WeakMap<
  Page,
  { text: string; name: string; url: string }[]
>();

async function take(page: Page, press: () => Promise<void>) {
  // each file has the second it was made in
  if (files.has(page)) await page.waitForTimeout(1_000);
  const coming = page.waitForEvent("download");
  await press();
  const file = await coming;
  files.set(page, [
    ...(files.get(page) ?? []),
    {
      text: await readFile(await file.path(), "utf8"),
      name: file.suggestedFilename(),
      url: file.url(),
    },
  ]);
}
const taken = (page: Page) => files.get(page)!.at(-1)!;
function read(text: string) {
  const event = new ICAL.Component(ICAL.parse(text)).getFirstSubcomponent(
    "vevent",
  )!;
  return { event: new ICAL.Event(event), component: event };
}

Given("the shop offers no entries for the calendar", ({ backend }) =>
  backend.answerTableRequest("uncalendared"),
);
/** For the mutant. */
Given("the file of my table had its code", ({ page }) =>
  page.route("**/api/reservations/calendar/*", async (route) => {
    const response = await route.fetch();
    const text = await response.text();
    await route.fulfill({
      response,
      body: text.replace("STATUS:", `COMMENT:${codeOf(page)}\r\nSTATUS:`),
    });
  }),
);
When("I open my confirmed table again", async ({ page }) => {
  await page.reload();
  await expect(state(page)).toContainText("Bestätigt");
});
When("I come back later with the link of my table", async ({ page }) => {
  await page.goto("about:blank");
  await gotoHydrated(page, `/reservierung#${codeOf(page)}`);
});
When("I open my confirmed table in the account", async ({ page }) => {
  const { reservations } = await (
    await page.request.get("/api/account/reservations")
  ).json();
  await gotoHydrated(page, `/konto/reservierung/${reservations[0].id}`);
  await expect(state(page)).toContainText("Bestätigt");
});
When("I take the table into my calendar", ({ page }) =>
  take(page, () => button(page).click()),
);
When("I take the table into my calendar with the keyboard", ({ page }) =>
  take(page, async () => {
    const isThere = () =>
      button(page).evaluate((el) => el === document.activeElement);
    for (let tabs = 0; tabs < 30 && !(await isThere()); tabs++) {
      await page.keyboard.press("Tab");
    }
    await page.keyboard.press("Enter");
  }),
);

When("a quarter of a minute passes on the page", async ({ page }) => {
  for (let passed = 0; passed < 15; passed++) {
    await page.clock.runFor(1_000);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(50);
  }
});

Then("no entry for the calendar is offered", async ({ page }) => {
  await expect(state(page)).not.toBeEmpty();
  await expect(button(page)).toHaveCount(0);
});
Then("the page says nothing about what my calendar has", async ({ page }) => {
  await expect(state(page)).not.toBeEmpty();
  // not the whole page: the room for these words has them, unseen
  await expect(state(page)).not.toContainText("Kalender");
});
Then("the page says that my calendar may have the old entry", ({ page }) =>
  expect(state(page)).toContainText(
    "Besuch geändert. Im Kalender steht vielleicht noch der alte Termin",
  ),
);
Then(
  "the entry is for {int} people tomorrow at {string} with {int} reminders",
  async ({ page }, people: number, time: string, reminders: number) => {
    const { event, component } = read(taken(page).text);
    // the scenarios' restaurant is where it is midday now
    const config = await page.request.get("/api/shop/config");
    const { timeZone } = await config.json();
    const clock = new Intl.DateTimeFormat("sv-SE", {
      dateStyle: "short",
      timeStyle: "short",
      timeZone,
    }).format(event.startDate.toUnixTime() * 1_000);
    expect(clock).toBe(`${await tomorrow(page)} ${time}`);
    expect(event.description).toContain(`${people} Personen`);
    expect(component.getAllSubcomponents("valarm")).toHaveLength(reminders);
    expect(taken(page).name).toBe("tisch.ics");
  },
);
Then("it leads nobody to my reservation", async ({ page }) => {
  const { text, name, url } = taken(page);
  const code = codeOf(page);
  expect(code).toMatch(/^[\w-]{43}$/);
  const cookies = await page.context().cookies();
  const entry = cookies.find(({ name: its }) => its.includes("-entry-"))!;
  for (const given of [text, name, url, entry.name, entry.value]) {
    expect(given).not.toContain(code);
  }
  expect(text).not.toMatch(/https?:/);
  expect(text).not.toMatch(/Ada|1234567/);
});
Then(
  "the page stays as it is, with the focus on the button",
  async ({ page }) => {
    await expect(button(page)).toBeFocused();
    await expect(state(page)).toContainText("Bestätigt");
    expect(new URL(page.url()).hash).toBe(`#${codeOf(page)}`);
  },
);
Then("it is the same entry as before, and newer", ({ page }) => {
  const [before, now] = files
    .get(page)!
    .slice(-2)
    .map(({ text }) => read(text).event);
  expect(now!.uid).toBe(before!.uid);
  expect(now!.sequence).toBeGreaterThan(before!.sequence);
});
