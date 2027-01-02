import { readFile } from "node:fs/promises";
import { expect, type Locator, type Page } from "@playwright/test";
import ICAL from "ical.js";
import { gotoHydrated } from "../support/storefront";
import { Given, Then, When } from "./fixtures";
import { codeOf, main, state, tomorrow } from "./tableRequest.steps";

/** A confirmed table in the guest's calendar (#747). */
const button = (page: Page) =>
  main(page).getByRole("link", { name: "In den Kalender", exact: true });

const sheet = (page: Page) =>
  page.getByRole("dialog", { name: "In den Kalender" });
const fileLink = (page: Page) =>
  sheet(page).getByRole("link", { name: /^Kalenderdatei laden/ });
async function close(page: Page) {
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toHaveCount(0);
}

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
  await expect(state(page)).toContainText("Ihr Tisch ist reserviert");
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
  await expect(state(page)).toContainText("Ihr Tisch ist reserviert");
});
/** Tab until it has the focus. */
async function tabTo(page: Page, target: Locator) {
  const isThere = () => target.evaluate((el) => el === document.activeElement);
  for (let tabs = 0; tabs < 30 && !(await isThere()); tabs++) {
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}
When("I take the table into my calendar", async ({ page }) => {
  await button(page).click();
  await take(page, () => fileLink(page).click());
  await close(page);
});
When(
  "I take the table into my calendar with the keyboard",
  async ({ page }) => {
    await tabTo(page, button(page));
    await page.keyboard.press("Enter");
    await expect(sheet(page)).toBeVisible();
    await tabTo(page, fileLink(page));
    await take(page, () => page.keyboard.press("Enter"));
    await close(page);
  },
);

/** What a calendar on the web was asked for; nothing leaves this machine. */
const opened = new WeakMap<Page, { url: URL; policy?: string }>();
const WAYS = {
  Google: ["Im Google Kalender öffnen", "calendar.google.com"],
  Outlook: ["Outlook, privates Konto", "outlook.live.com"],
  "Outlook at work": [
    "Outlook, Konto von Arbeit oder Schule",
    "outlook.office.com",
  ],
} as const;
When(
  /^I open the calendar of (Google|Outlook|Outlook at work) with my table$/,
  async ({ page }, way: string) => {
    const [name, host] = WAYS[way as keyof typeof WAYS];
    await page.context().route(/\/calendar\/[^?]+\?in=/, async (route) => {
      // the calendar itself is never asked: no route here hears a redirect
      const answer = await route.fetch({ maxRedirects: 0 });
      const { location, ...headers } = answer.headers();
      opened.set(page, {
        url: new URL(location!),
        policy: headers["referrer-policy"],
      });
      const cookies = headers["set-cookie"];
      await route.fulfill({
        contentType: "text/html",
        headers: cookies ? { "set-cookie": cookies } : {},
        body: "<h1>OK</h1>",
      });
    });
    await button(page).click();
    const coming = page.waitForEvent("popup");
    await sheet(page).getByRole("link", { name, exact: true }).click();
    const calendar = await coming;
    await expect(calendar.getByRole("heading")).toHaveText("OK");
    expect(await calendar.evaluate(() => document.referrer)).toBe("");
    await calendar.close();
    expect(opened.get(page)!.url.host).toBe(host);
    await close(page);
  },
);
Then(
  "that calendar has my table for {int} people tomorrow at {string} filled in",
  async ({ page }, people: number, time: string) => {
    const { url } = opened.get(page)!;
    const asked = url.searchParams;
    const starts =
      asked.get("startdt") ??
      asked
        .get("dates")!
        .split("/")[0]!
        .replace(/(\d{4})(\d\d)(\d\dT\d\d)(\d\d)/, "$1-$2-$3:$4:");
    const config = await page.request.get("/api/shop/config");
    const { timeZone } = await config.json();
    const clock = new Intl.DateTimeFormat("sv-SE", {
      dateStyle: "short",
      timeStyle: "short",
      timeZone,
    }).format(new Date(starts));
    expect(clock).toBe(`${await tomorrow(page)} ${time}`);
    expect(asked.get("details") ?? asked.get("body")).toContain(
      `${people} Personen`,
    );
  },
);
/** For the mutant of the check below: a shop that tells it. */
When("the calendar of Google was given the code of my table", ({ page }) => {
  const url = new URL("https://calendar.google.com/calendar/render");
  url.searchParams.set("details", codeOf(page));
  opened.set(page, { url, policy: "no-referrer" });
});
Then("it learns nothing about me or my reservation", ({ page }) => {
  const { url, policy } = opened.get(page)!;
  expect(policy).toBe("no-referrer");
  const told = decodeURIComponent(url.href);
  expect(told).not.toContain(codeOf(page));
  expect(told).not.toContain(new URL(page.url()).host);
  expect(told).not.toMatch(/Ada|1234567|reservierung/);
});
When("I open the ways into my calendar, and go back", async ({ page }) => {
  await button(page).click();
  await expect(sheet(page)).toBeVisible();
  await page.goBack();
});
Then("I am still at my table, and its tile has the focus", async ({ page }) => {
  await expect(sheet(page)).toHaveCount(0);
  await expect(button(page)).toBeFocused();
  expect(new URL(page.url()).hash).toBe(`#${codeOf(page)}`);
});
When("I close the ways into my calendar, and go back", async ({ page }) => {
  await button(page).click();
  await sheet(page).getByRole("button", { name: "Schließen" }).click();
  await expect(sheet(page)).toHaveCount(0);
  await page.goBack();
});
Then("I am no longer at my table", ({ page }) =>
  expect(page).not.toHaveURL(/reservierung/),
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
  await expect(
    main(page).getByText(/alte Termin|Termin im Kalender/),
  ).toHaveCount(0);
});
Then("the page says that my calendar may have the old entry", ({ page }) =>
  expect(
    main(page).getByText(
      "Besuch geändert. Im Kalender steht vielleicht noch der alte Termin",
    ),
  ).toBeVisible(),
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
    await expect(state(page)).toContainText("Ihr Tisch ist reserviert");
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
