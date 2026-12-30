import { expect, type Page } from "@playwright/test";
import type { Backend } from "../support/backends";
import {
  escape,
  gotoHydrated,
  SCREENS,
  waitForHydration,
} from "../support/storefront";
import { Given, Then, When } from "./fixtures";

const NAME = "Ada Beispiel";
const PHONE = "030 1234567";
const FORM = "/reservieren";
const STATUS = "/reservierung";

const main = (page: Page) => page.getByRole("main");
const state = (page: Page) => main(page).getByRole("status");
const sendButton = (page: Page) =>
  main(page).getByRole("button", {
    name: /^(Tisch anfragen|Noch einmal senden)$/,
  });
const nameField = (page: Page) =>
  main(page).getByLabel("Name", { exact: true });
const phoneField = (page: Page) =>
  main(page).getByLabel("Telefon", { exact: true });

/** The restaurant's tomorrow, from the day the form offers second. */
async function lookFor(page: Page, people: number, time: string) {
  await main(page)
    .getByRole("radio", { name: String(people), exact: true })
    .click();
  await main(page)
    .getByLabel("Tag", { exact: true })
    .selectOption({ index: 1 });
  await main(page).getByLabel("Uhrzeit", { exact: true }).selectOption(time);
  await main(page).getByRole("button", { name: "Freie Tische zeigen" }).click();
}

async function enterDetails(page: Page) {
  await nameField(page).fill(NAME);
  await phoneField(page).fill(PHONE);
}

/** Counts what moves on the page from here on. */
const watchShifts = (page: Page) =>
  page.evaluate(() => {
    const seen = { shift: 0 };
    Object.assign(window, { seen });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        seen.shift += (entry as PerformanceEntry & { value: number }).value;
      }
    }).observe({ type: "layout-shift" });
  });

async function askForTable(page: Page, people: number, time: string) {
  await page.setViewportSize(SCREENS.phone);
  await page.clock.install();
  await gotoHydrated(page, FORM);
  await lookFor(page, people, time);
  await enterDetails(page);
  await sendButton(page).click();
  await expect(state(page)).toContainText("Angefragt");
  await waitForHydration(page);
  await watchShifts(page);
}

/** Another guest, straight to the storefront's routes. */
async function somebodyTakes(page: Page, people: number, time: string) {
  const day = await page.request
    .post("/api/reservations/options", {
      data: { people, day: await tomorrow(page), time },
    })
    .then((answer) => answer.json());
  const [option] = day.options;
  const answer = await page.request.post("/api/reservations", {
    // each guest is at home at an address of their own
    headers: { "x-forwarded-for": `198.51.100.${++guests}` },
    data: {
      attemptId: `somebody-else-${guests}-${Date.now()}`,
      people,
      startsAt: option.startsAt,
      roomId: option.room.id,
      name: "Jemand",
      phone: "030 7654321",
      note: null,
    },
  });
  expect(answer.ok(), await answer.text()).toBe(true);
}
let guests = 0;

async function tomorrow(page: Page) {
  const { timeZone } = await (
    await page.request.get("/api/shop/config")
  ).json();
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(
    Date.now() + 86_400_000,
  );
}

Given("guests can ask for tables of 2, 4 and 4 online", async ({ backend }) => {
  await backend.offerTables([2, 4, 4]);
});

Given("guests can no longer ask for a table online", async ({ backend }) => {
  await backend.offerTables([]);
});

When("I open the page for a table on a phone", async ({ page }) => {
  await page.setViewportSize(SCREENS.phone);
  // the clock can be wound on from here
  await page.clock.install();
  await gotoHydrated(page, FORM);
});

Then(
  "I read that a table is reserved only once it is confirmed",
  async ({ page }) => {
    await expect(main(page)).toContainText(
      "Ihr Tisch ist erst reserviert, wenn wir ihn bestätigen.",
    );
  },
);

When(
  "I look for a table for {int} tomorrow at {string}",
  ({ page }, people: number, time: string) => lookFor(page, people, time),
);

When("I enter my name and number", ({ page }) => enterDetails(page));

When("I send the request", ({ page }) => sendButton(page).click());

When("I send my name and number", async ({ page }) => {
  await enterDetails(page);
  await sendButton(page).click();
  await expect(state(page)).toBeVisible();
  await waitForHydration(page);
  await watchShifts(page);
});

Given(
  "I have asked for a table for {int} tomorrow at {string}",
  ({ page }, people: number, time: string) => askForTable(page, people, time),
);

Given(
  "somebody has the table for {int} tomorrow at {string}",
  ({ page }, people: number, time: string) => somebodyTakes(page, people, time),
);

When(
  "somebody takes every table tomorrow at {string}",
  async ({ page }, time: string) => {
    for (const people of [2, 4, 4]) await somebodyTakes(page, people, time);
  },
);

Then("my table is {string}", async ({ page }, title: string) => {
  await expect(page).toHaveURL(/\/reservierung\/?#[\w-]{20,}$/);
  await expect(state(page)).toHaveText(new RegExp(`^\\s*${escape(title)}`));
});

Then("I start at the top of the page", async ({ page }) => {
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(
    main(page).getByRole("heading", { level: 1, name: "Ihr Tisch" }),
  ).toBeFocused();
});

Then("I read when the restaurant answers", async ({ page }) => {
  await expect(
    main(page).getByText(/^\s*Wir antworten bis .*\d\d:\d\d Uhr\.\s*$/),
  ).toBeVisible();
});

Then(
  "I am told to keep the link, because no mail is sent",
  async ({ page }) => {
    await expect(
      main(page).getByText(
        "Bewahren Sie den Link zu dieser Seite auf. Wir schicken keine E-Mail.",
      ),
    ).toBeVisible();
    await page
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"]);
    await main(page).getByRole("button", { name: "Link kopieren" }).click();
    await expect(
      main(page).getByRole("button", { name: "Link kopiert" }),
    ).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      page.url(),
    );
  },
);

const requestsOf = async (backend: Backend) =>
  (await backend.tableRequests()).filter(({ name }) => name === NAME);

Then(
  "the restaurant has {int} request for a table",
  async ({ backend }, count: number) => {
    expect(await requestsOf(backend)).toHaveLength(count);
  },
);

When(
  "the restaurant answers my request with {string}",
  ({ backend }, answer: string) =>
    backend.answerTableRequest(
      answer as Parameters<Backend["answerTableRequest"]>[0],
    ),
);

When("half a minute passes on the page", async ({ page }) => {
  for (let passed = 0; passed < 30; passed += 5) {
    await page.clock.runFor(5_000);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(50);
  }
});

Then("nothing moved on the page", async ({ page }) => {
  const { shift } = await page.evaluate(
    () => (window as unknown as { seen: { shift: number } }).seen,
  );
  expect(shift).toBeLessThan(0.01);
});

Then("I am told {string}", async ({ page }, text: string) => {
  await expect(main(page).getByText(text)).toBeVisible();
});

const options = (page: Page) =>
  main(page).getByRole("listitem").getByRole("button");

Then(
  "I get at most {int} times to choose from",
  async ({ page }, most: number) => {
    const count = await options(page).count();
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThanOrEqual(most);
  },
);

When("I choose the first time", ({ page }) => options(page).first().click());

Then("my name and number are still there", async ({ page }) => {
  await expect(nameField(page)).toHaveValue(NAME);
  await expect(phoneField(page)).toHaveValue(PHONE);
});

When("I tap twice on send, and the answer is lost", async ({ page }) => {
  // it arrives at the restaurant, but the way back breaks
  await page.route("**/api/reservations", async (route) => {
    await route.fetch();
    await route.abort();
  });
  await sendButton(page).dblclick();
});

Then(
  "I am told that the request may have arrived, and it cannot be changed",
  async ({ page }) => {
    await expect(main(page).getByRole("alert")).toContainText(
      "Wir wissen nicht, ob Ihre Anfrage angekommen ist.",
    );
    await expect(nameField(page)).toBeDisabled();
    await expect(
      main(page).getByRole("button", { name: "Noch einmal senden" }),
    ).toBeVisible();
  },
);

When("I load the page of my request again", async ({ page }) => {
  await page.unroute("**/api/reservations");
  await page.reload();
});

When("I go back in the browser", ({ page }) => page.goBack());

Then("I choose people, day and time again", async ({ page }) => {
  await expect(main(page).getByRole("radio", { name: "2" })).toBeChecked();
  await expect(main(page).getByLabel("Uhrzeit", { exact: true })).toHaveValue(
    "19:00",
  );
});

Then(
  "I can choose 1 to {int} people, and read whom to call for more",
  async ({ page }, largest: number) => {
    await expect(main(page).getByRole("radio")).toHaveCount(largest);
    await expect(
      main(page).getByText(
        `Für mehr als ${largest} Personen rufen Sie uns bitte an.`,
      ),
    ).toBeVisible();
    await expect(callLink(page)).toBeVisible();
  },
);

const callLink = (page: Page) =>
  main(page).getByRole("link", { name: /^\s*Anrufen: / });

Then("I am asked to call instead", async ({ page }) => {
  await expect(
    main(page).getByRole("heading", { name: "Bitte rufen Sie uns an" }),
  ).toBeVisible();
  await expect(callLink(page)).toBeVisible();
});

async function withdraw(page: Page) {
  await main(page)
    .getByRole("button", { name: "Anfrage zurückziehen" })
    .click();
  await page.getByRole("button", { name: "Ja, absagen" }).click();
}

When("I withdraw my request", ({ page }) => withdraw(page));

When("I withdraw my request, and the answer is lost", async ({ page }) => {
  await page.route("**/api/reservations/cancel", async (route) => {
    await route.abort();
  });
  await withdraw(page);
});

Then(
  "I am told that the cancellation may not have arrived",
  async ({ page }) => {
    await expect(page.getByRole("alertdialog").getByRole("alert")).toHaveText(
      /Wir wissen nicht, ob die Absage angekommen ist/,
    );
    await page.unroute("**/api/reservations/cancel");
  },
);

When("I confirm the cancellation again", ({ page }) =>
  page.getByRole("button", { name: "Ja, absagen" }).click(),
);

Then("I can ask for another table", async ({ page }) => {
  await main(page).getByRole("link", { name: "Neuen Tisch anfragen" }).click();
  await expect(
    main(page).getByRole("button", { name: "Freie Tische zeigen" }),
  ).toBeVisible();
});

When(
  "I open the link in a second tab and withdraw the request there",
  async ({ page }) => {
    const other = await page.context().newPage();
    await gotoHydrated(other, page.url());
    await withdraw(other);
    await expect(state(other)).toContainText("Storniert");
  },
);

When("I open the link of a table that does not exist", async ({ page }) => {
  await gotoHydrated(page, `${STATUS}#${"x".repeat(43)}`);
});
When("I open the link of a table without its code", async ({ page }) => {
  // the same page in the same tab: only the fragment changes
  await page.evaluate(() => {
    window.location.hash = "";
  });
});
Then("I read {string} and can call", async ({ page }, title: string) => {
  await expect(main(page).getByRole("heading", { name: title })).toBeVisible();
  await expect(callLink(page)).toBeVisible();
});

/** Everything that leaves the page or is written down by it. */
const told = new WeakMap<Page, string[]>();
const links = new WeakMap<Page, string>();
Given("what the page tells anybody is watched", async ({ page }) => {
  const seen: string[] = [];
  told.set(page, seen);
  page.on("request", async (request) => {
    seen.push(request.url());
    seen.push(...Object.values(await request.allHeaders().catch(() => ({}))));
    // its own two routes get it in the body, and nobody else
    if (!/\/api\/reservations\/(status|cancel)$/.test(request.url())) {
      seen.push(request.postData() ?? "");
    }
  });
  page.on("console", (message) => seen.push(message.text()));
});
When("I open the start page from there", async ({ page }) => {
  links.set(page, page.url());
  await page.getByRole("banner").getByRole("link").first().click();
  await expect(page).toHaveURL(/:\d+\/$/);
  await noteStatistics(page);
});
/** What waits for Matomo; its address leads nowhere (playwright.config). */
const noteStatistics = async (page: Page) => {
  const queue = await page.evaluate(() =>
    JSON.stringify((window as unknown as { _paq?: unknown })._paq ?? []),
  );
  told.get(page)!.push(queue);
};
When("I open the link of my table again", async ({ page }) => {
  await page.goto("about:blank");
  await gotoHydrated(page, links.get(page)!);
  await noteStatistics(page);
});
Then(
  "its code stood in no address, referrer, statistics or message",
  async ({ page }) => {
    const code = new URL(page.url()).hash.slice(1);
    const seen = told.get(page)!;
    expect(code).toMatch(/^[\w-]{43}$/);
    // the statistics did report the page
    expect(seen.some((text) => text.includes("setCustomUrl"))).toBe(true);
    expect(seen.join("\n")).toContain(STATUS);
    expect(seen.filter((text) => text.includes(code))).toEqual([]);
  },
);

/** Every answer of the shop takes a second; how far things moved. */
async function onSlowPhone(page: Page) {
  await page.setViewportSize(SCREENS.phone);
  await page.route("**/api/**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    await route.continue();
  });
}
When("I open the page for a table on a slow phone", async ({ page }) => {
  await onSlowPhone(page);
  await gotoHydrated(page, FORM);
  await page.waitForTimeout(500);
});
When("I open the page of my request on a slow phone", async ({ page }) => {
  await askForTable(page, 2, "19:00");
  await onSlowPhone(page);
  await page.reload();
  await expect(state(page)).toContainText("Angefragt");
  await page.waitForTimeout(500);
});

const invitation = (page: Page) =>
  main(page).getByRole("link", { name: "Tisch anfragen", exact: true });
When("I open the contact page", ({ page }) => gotoHydrated(page, "/kontakt"));
Then(
  "I can ask for a table online, and the telephone stays",
  async ({ page }) => {
    await expect(invitation(page)).toHaveAttribute(
      "href",
      new RegExp(`^${FORM}/?$`),
    );
    await expect(main(page).locator('a[href^="tel:"]').first()).toBeVisible();
  },
);
Then("nothing offers a table online", async ({ page }) => {
  await expect(invitation(page)).toHaveCount(0);
  await expect(page.locator(`a[href^="${FORM}"]`)).toHaveCount(0);
});
