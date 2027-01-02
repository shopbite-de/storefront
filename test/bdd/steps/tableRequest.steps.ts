import { expect, request, type Page } from "@playwright/test";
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

export const main = (page: Page) => page.getByRole("main");
export const state = (page: Page) => main(page).getByRole("status");
const sendButton = (page: Page) =>
  main(page).getByRole("button", {
    name: /^(Tisch anfragen|Noch einmal senden)$/,
  });
export const nameField = (page: Page) =>
  main(page).getByLabel("Name", { exact: true });
export const phoneField = (page: Page) =>
  main(page).getByLabel("Telefon", { exact: true });

/** The restaurant's tomorrow, from the day the form offers second. */
async function lookFor(page: Page, people: number, time: string) {
  await choosePeople(page, people);
  await chooseTomorrow(page, time);
  await search(page);
}
const choosePeople = (page: Page, people: number) =>
  main(page)
    .getByRole("radio", { name: String(people), exact: true })
    .click();
async function chooseTomorrow(page: Page, time: string) {
  await main(page)
    .getByLabel("Tag", { exact: true })
    .selectOption({ index: 1 });
  await main(page).getByLabel("Uhrzeit", { exact: true }).selectOption(time);
}
const search = (page: Page) =>
  main(page).getByRole("button", { name: "Freie Tische zeigen" }).click();

async function enterDetails(page: Page) {
  await nameField(page).fill(NAME);
  await phoneField(page).fill(PHONE);
}

/** Counts what moves on the page from here on. */
export const watchShifts = (page: Page) =>
  page.evaluate(() => {
    const seen = { shift: 0 };
    Object.assign(window, { seen });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        seen.shift += (entry as PerformanceEntry & { value: number }).value;
      }
    }).observe({ type: "layout-shift" });
  });

/** The code of the newest request. */
const codes = new WeakMap<Page, string>();
export const codeOf = (page: Page) => codes.get(page)!;
async function askForTable(page: Page, people: number, time: string) {
  await page.setViewportSize(SCREENS.phone);
  await page.clock.install();
  await gotoHydrated(page, FORM);
  await lookFor(page, people, time);
  await enterDetails(page);
  await sendButton(page).click();
  await expect(state(page)).toContainText("Angefragt");
  codes.set(page, new URL(page.url()).hash.slice(1));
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

export async function tomorrow(page: Page) {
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
  await expect(page).toHaveURL(/\/reservierung\/?#(~[\w-]{16}|[\w-]{20,})$/);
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
    main(page).getByText(/^\s*Wir antworten bis .*\d\d:\d\d\sUhr\.\s*$/),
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
  // a later step takes the route away: not while the abort is still to come
  const lost = page.waitForEvent("requestfailed", (request) =>
    request.url().endsWith("/api/reservations"),
  );
  await sendButton(page).dblclick();
  await lost;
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

/**
 * Moves in the browser's history and waits until the page has followed: it
 * does so a frame later (Nuxt lets the browser paint first). Until then it
 * still shows the step before, and would drop a search begun in between. No
 * guest is as fast as that (#735).
 */
async function travel(page: Page, move: () => Promise<unknown>) {
  const following = await page.evaluateHandle(() => {
    const { $router } = (
      window as unknown as {
        useNuxtApp: () => {
          $router: { afterEach: (done: () => void) => () => void };
        };
      }
    ).useNuxtApp();
    const followed = new Promise<void>((resolve) => {
      const stop = $router.afterEach(() => {
        stop();
        resolve();
      });
    });
    return { followed };
  });
  await move();
  await following.evaluate(({ followed }) => followed);
}

When("I go back in the browser", async ({ page }) => {
  // for the same reason a step has its entry in the history only once it is
  // painted: before that, "back" would leave the form (#735)
  await page.waitForFunction(() => history.state?.tableStep === "details");
  await travel(page, () => page.goBack());
});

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

export async function withdraw(page: Page) {
  await main(page)
    .getByRole("button", {
      name: /^(Anfrage zurückziehen|Reservierung stornieren)$/,
    })
    .click();
  await page.getByRole("button", { name: "Ja, absagen" }).click();
}

When("I withdraw my request", ({ page }) => withdraw(page));
When("I cancel my reservation", ({ page }) => withdraw(page));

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
export const told = new WeakMap<Page, string[]>();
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
    await noteStatistics(page);
    const code = codes.get(page)!;
    const seen = told.get(page)!;
    expect(code).toMatch(/^[\w-]{43}$/);
    // the statistics did report the page
    expect(seen.some((text) => text.includes("setCustomUrl"))).toBe(true);
    expect(seen.join("\n")).toContain(STATUS);
    expect(seen.filter((text) => text.includes(code))).toEqual([]);
  },
);

/** Every answer of the shop takes a second; how far things moved. */
export async function onSlowPhone(page: Page) {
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

When(
  "I look for a table tomorrow at {string}",
  async ({ page }, time: string) => {
    await chooseTomorrow(page, time);
    await search(page);
  },
);
When("I choose tomorrow at {string}", ({ page }, time: string) =>
  chooseTomorrow(page, time),
);
When("I look for a table", ({ page }) => search(page));
When("I choose {int} people", ({ page }, people: number) =>
  choosePeople(page, people),
);
When("I go forward in the browser", ({ page }) =>
  travel(page, () => page.goForward()),
);

When(
  "I go to the people with the Tab key and choose 4 with the arrow keys",
  async ({ page }) => {
    const two = main(page).getByRole("radio", { name: "2", exact: true });
    const isThere = () => two.evaluate((el) => el === document.activeElement);
    for (let tabs = 0; tabs < 30 && !(await isThere()); tabs++) {
      await page.keyboard.press("Tab");
    }
    await expect(two).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect(
      main(page).getByRole("radio", { name: "4", exact: true }),
    ).toBeChecked();
  },
);

/** What the request is for, above name and number. */
const summary = (page: Page) =>
  main(page).locator("form p").filter({ hasText: "Person" }).first();
Then("the request is for {string}", async ({ page }, people: string) => {
  await expect(nameField(page)).toBeVisible();
  await expect(summary(page)).toContainText(people);
});
Then(
  "I choose people, day and time again, for {int}",
  async ({ page }, people: number) => {
    await expect(
      main(page).getByRole("radio", { name: String(people), exact: true }),
    ).toBeChecked();
    await expect(nameField(page)).toHaveCount(0);
  },
);
Then(
  "the restaurant has a request for {int} people",
  async ({ backend }, people: number) => {
    expect((await requestsOf(backend)).map((sent) => sent.people)).toEqual([
      people,
    ]);
  },
);

Given("the restaurant is open until after midnight", async ({ backend }) => {
  await backend.change({ hours: "into-the-night" });
});

/** "In der Nacht auf Samstag, 2. Januar": the day after tomorrow. */
async function nightWords(page: Page) {
  const day = new Date(`${await tomorrow(page)}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 1);
  const name = new Intl.DateTimeFormat("de-DE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(day);
  return `In der Nacht auf ${name}`;
}
Then("the form names the night to the day after tomorrow", async ({ page }) => {
  const words = await nightWords(page);
  await expect(
    main(page)
      .locator('[aria-live="polite"]')
      .getByText(words, { exact: true }),
  ).toBeVisible();
  // and in the list, where the time is chosen
  await expect(main(page).locator("optgroup")).toHaveAttribute("label", words);
});
Then(
  "the request names the night to the day after tomorrow",
  async ({ page }) => {
    await expect(summary(page)).toContainText(
      `${await nightWords(page)}, 00:30 Uhr`,
    );
  },
);
Then("the page names the night to the day after tomorrow", async ({ page }) => {
  await expect(main(page)).toContainText(await nightWords(page));
});
Then("so does the question whether to cancel", async ({ page }) => {
  await main(page)
    .getByRole("button", { name: "Anfrage zurückziehen" })
    .click();
  await expect(page.getByRole("alertdialog")).toContainText(
    `${await nightWords(page)}, 00:30 Uhr, 2 Personen.`,
  );
});

Then(
  "I get the times in the order of the clock, each with its table",
  async ({ page }) => {
    await expect(options(page).first()).toBeVisible();
    const texts = await options(page).allInnerTexts();
    expect(texts.length).toBeGreaterThan(1);
    // the service begins at 10:00 at the earliest: before that is the night
    const minutes = texts.map((text) => {
      const [, hours, rest] = /(\d\d):(\d\d)\sUhr/.exec(text)!;
      return ((Number(hours) + 14) % 24) * 60 + Number(rest);
    });
    expect(minutes).toEqual([...minutes].sort((one, other) => one - other));
    for (const text of texts) {
      expect(text).toMatch(/Tisch \d, \S+/);
      if (/^\s*0\d:/.test(text)) expect(text).toContain("In der Nacht auf ");
    }
  },
);

When("I skip to the content with the keyboard", async ({ page }) => {
  const link = page.getByRole("link", { name: "Zum Inhalt springen" });
  await link.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#inhalt")).toBeFocused();
});
When("a link of the page jumps to its content", async ({ page }) => {
  const link = page.url();
  await page.evaluate(() => {
    window.location.hash = "inhalt";
  });
  await expect(page).toHaveURL(link);
});

/** Hero and gallery of the shop's own content, both a `tel:` link. */
async function expectTableButtons(page: Page, target: RegExp) {
  const links = main(page).getByRole("link", { name: "Tisch reservieren" });
  await expect(links).toHaveCount(2);
  for (const link of await links.all()) {
    await expect(link).toHaveAttribute("href", target);
  }
  // the server's page alone: nothing puts a wrong link right later
  const { origin } = new URL(page.url());
  const context = await page
    .context()
    .browser()!
    .newContext({ javaScriptEnabled: false, baseURL: origin });
  const plain = await context.newPage();
  await plain.goto("/");
  const sent = main(plain).getByRole("link", { name: "Tisch reservieren" });
  await expect(sent).toHaveCount(2);
  for (const link of await sent.all()) {
    await expect(link).toHaveAttribute("href", target);
  }
  await context.close();
}
Then(
  "both buttons to reserve a table lead to the form, also without JavaScript",
  ({ page }) => expectTableButtons(page, new RegExp(`^${FORM}/?$`)),
);
Then("both buttons to reserve a table dial", ({ page }) =>
  expectTableButtons(page, /^tel:/),
);

const startOver = (page: Page) =>
  main(page).getByRole("button", { name: "Neu anfangen" }).click();
When("I start over", ({ page }) => startOver(page));
When("the shop answers again and I start over", async ({ page }) => {
  await page.unroute("**/api/reservations");
  await startOver(page);
});
Then("my first request is cancelled at the restaurant", async ({ backend }) => {
  expect((await requestsOf(backend)).map(({ state: now }) => now)).toEqual([
    "cancelled",
  ]);
});

Given("the shop has no telephone number", async ({ backend }) => {
  await backend.setContact({
    address: { street: "Musterweg 1", postalCode: "12345", city: "Musterort" },
    telephone: "",
  });
  // a change of the contact alone leaves no tables
  await backend.offerTables([2, 4, 4]);
});
Then("nobody is asked to call", async ({ page }) => {
  await expect(main(page).getByRole("heading").first()).toBeVisible();
  await expect(main(page)).not.toContainText(/ruf(en|t)?\b|anrufen/i);
  await expect(main(page).locator('a[href^="tel:"]')).toHaveCount(0);
});

Then(
  "both pages for a table say noindex, in the page and in its headers",
  async ({ page }) => {
    for (const path of [FORM, STATUS]) {
      const answer = await page.request.get(path);
      expect(answer.headers()["x-robots-tag"]).toMatch(/^noindex/);
      expect(await answer.text()).toMatch(
        /<meta name="robots" content="noindex[^"]*"/,
      );
    }
  },
);

Given("guests can come in groups of 14", async ({ backend }) => {
  await backend.offerTables([14]);
});
When("I open the page for a table on a narrow phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await gotoHydrated(page, FORM);
});
Then("the button for more people shows its whole word", async ({ page }) => {
  const more = main(page).getByRole("combobox", { name: "Personen" });
  const { arrow, room, word } = await more.evaluate((select) => {
    const style = getComputedStyle(select);
    const pen = document.createElement("canvas").getContext("2d")!;
    pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const { selectedOptions } = select as HTMLSelectElement;
    return {
      arrow: style.appearance,
      room:
        select.clientWidth -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight),
      word: pen.measureText(selectedOptions[0]!.text.trim()).width,
    };
  });
  // the browser's own arrow would take room that cannot be measured
  expect(arrow).toBe("none");
  expect(word).toBeLessThanOrEqual(room);
});
Then("some of them are after midnight", async ({ page }) => {
  await expect(
    options(page)
      .filter({ hasText: await nightWords(page) })
      .first(),
  ).toBeVisible();
});

Then(
  "my first request is still confirmed at the restaurant",
  async ({ backend }) => {
    expect((await requestsOf(backend)).map(({ state: now }) => now)).toEqual([
      "confirmed",
    ]);
  },
);

/** What the tab keeps of the guest, on any page. */
const keptInTab = (page: Page) =>
  page.evaluate(() => JSON.stringify({ ...sessionStorage }));
Then("the tab still knows my number", async ({ page }) => {
  expect(await keptInTab(page)).toContain(PHONE);
});
When("I open the imprint, and half an hour passes", async ({ page }) => {
  await gotoHydrated(page, "/impressum");
  await page.waitForLoadState("networkidle");
  expect(await keptInTab(page)).toContain(PHONE);
  await page.clock.runFor(5_000);
  await page.clock.fastForward(31 * 60_000);
});
Then("the tab no longer knows my number", async ({ page }) => {
  await expect(async () => {
    expect(await keptInTab(page)).not.toContain(PHONE);
  }).toPass({ timeout: 5_000 });
});

const DAY_MS = 86_400_000;
/** As the ShopBite plugin 1.20.0 answers for hours after midnight. */
Given("the restaurant offers the night before instead", async ({ page }) => {
  const before = (moment: string) =>
    new Date(Date.parse(moment) - DAY_MS).toISOString();
  await page.route("**/api/reservations/options", async (route) => {
    const response = await route.fetch();
    const answer = await response.json();
    const [free] = answer.options;
    await route.fulfill({
      response,
      json: {
        ...answer,
        wished: "free",
        options: [
          {
            ...free,
            day: before(`${free.day}T00:00:00Z`).slice(0, 10),
            startsAt: before(free.startsAt),
            endsAt: before(free.endsAt),
          },
        ],
      },
    });
  });
});
Then("I am shown the night before, and can still decide", async ({ page }) => {
  const day = new Date(`${await tomorrow(page)}T00:00:00Z`);
  const name = new Intl.DateTimeFormat("de-DE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(day);
  await expect(options(page)).toHaveCount(1);
  await expect(options(page)).toContainText(`In der Nacht auf ${name}`);
  await expect(nameField(page)).toHaveCount(0);
});

const held: (() => void)[] = [];
When("I look for a table, and the answer takes its time", async ({ page }) => {
  await page.route("**/api/reservations/options", async (route) => {
    await new Promise<void>((resolve) => held.push(resolve));
    await route.continue();
  });
  await search(page);
});
Then("people, day and time are locked until it is there", async ({ page }) => {
  const fields = [
    main(page).getByRole("radio", { name: "3", exact: true }),
    main(page).getByLabel("Tag", { exact: true }),
    main(page).getByLabel("Uhrzeit", { exact: true }),
  ];
  for (const field of fields) await expect(field).toBeDisabled();
  // the button that waits keeps the focus
  await expect(
    main(page).getByRole("button", { name: "Freie Tische zeigen" }),
  ).toBeFocused();
  held.splice(0).forEach((release) => release());
  await expect(nameField(page)).toBeVisible();
  // the step gets its entry in the history a moment after it is shown
  await page.waitForFunction(() => history.state?.tableStep === "details");
  await page.goBack();
  for (const field of fields) await expect(field).toBeEnabled();
});

When("nothing is free", async ({ page }) => {
  await page.route("**/api/reservations/options", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: {
        ...(await response.json()),
        wished: "taken",
        options: [],
        reason: "nothing_free",
      },
    });
  });
});
Then("I read the heading {string}", ({ page }, name: string) =>
  expect(main(page).getByRole("heading", { name, exact: true })).toBeVisible(),
);

/** The same phone as in the acceptance: what is seen without scrolling. */
const PHONE_SCREEN = { width: 390, height: 844 };
/** The tab is gone, and a session's cookies; what is meant to last stays. */
async function comeBack(page: Page, path: string, screen = PHONE_SCREEN) {
  // no page of the app: a closed one writes down where it was scrolled to
  await page.goto("/robots.txt");
  await page.evaluate(() => sessionStorage.clear());
  const context = page.context();
  const lasting = (await context.cookies()).filter(
    ({ expires }) => expires > 0,
  );
  await context.clearCookies();
  await context.addCookies(lasting);
  await page.setViewportSize(screen);
  await gotoHydrated(page, path);
}
When("I close the browser and come back to the start page", ({ page }) =>
  comeBack(page, "/"),
);
When("I close the browser and come back to the page for a table", ({ page }) =>
  comeBack(page, FORM),
);
const PAGES = {
  "start page": "/",
  "page for a table": FORM,
  "page of my table": STATUS,
};
When(
  /^I come back to the (start page|page for a table|page of my table) on a slow phone$/,
  async ({ page }, name: string) => {
    await page.route("**/api/**", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      await route.continue().catch(() => {});
    });
    await comeBack(page, PAGES[name as keyof typeof PAGES]);
    await page.waitForTimeout(1_500);
  },
);

const keptTables = (page: Page) =>
  page.getByRole("region", { name: "Ihre Reservierungen auf diesem Gerät" });
/** "Samstag, 2. Januar", the restaurant's tomorrow. */
export async function tomorrowWords(page: Page) {
  return new Intl.DateTimeFormat("de-DE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(`${await tomorrow(page)}T00:00:00Z`));
}
Then(
  "the shop shows {string} for tomorrow at {string}",
  async ({ page }, title: string, time: string) => {
    const link = keptTables(page).getByRole("link");
    await expect(link).toHaveCount(1);
    await expect(link).toContainText(
      new RegExp(
        `^\\s*${escape(title)}\\s*${escape(await tomorrowWords(page))}, ${time}\\sUhr`,
      ),
    );
  },
);
Then("the shop tells me {string}", async ({ page }, word: string) => {
  await expect(keptTables(page)).toContainText(word);
  await expect(keptTables(page)).not.toContainText("Ihr Tisch");
  await expect(keptTables(page).getByRole("link")).toHaveCount(0);
});
/** Ended ones that the next page would still have; it is not opened. */
const untold = async (page: Page) =>
  (await (await page.request.get("/")).text()).match(
    /"(declined|cancelled|over)"/g,
  ) ?? [];
When("I have had a moment to read it", ({ page }) =>
  expect.poll(() => untold(page)).toEqual([]),
);
Then("the shop shows no table of mine", async ({ page }) => {
  await expect(page.getByRole("heading").first()).toBeVisible();
  await expect(keptTables(page)).toHaveCount(0);
  // neither has the next page
  expect(await (await page.request.get("/")).text()).not.toContain(
    "kept-reservations",
  );
});
Then("this device keeps nothing of it", async ({ page }) => {
  expect(await tableCookies(page)).toEqual([]);
});
const tableCookies = async (page: Page) =>
  (await page.context().cookies())
    .map(({ name }) => name)
    .filter((name) => name.includes("shopbite-table-"));

When("I open my table from there", ({ page }) =>
  keptTables(page).getByRole("link").click(),
);
Then("the address holds no code, but I can copy the link", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await main(page).getByRole("button", { name: "Link kopieren" }).click();
  await expect(
    main(page).getByRole("button", { name: "Link kopiert" }),
  ).toBeVisible();
  const link = `${new URL(STATUS, page.url())}#${codes.get(page)}`;
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);
  expect(page.url()).not.toContain(codes.get(page));
});
Then("the address is no link of a table", async ({ page }) => {
  await expect(page).toHaveURL(/\/reservierung\/?$/);
});
Then("I see {string} without scrolling", async ({ page }, name: string) => {
  await expect(state(page)).toBeVisible();
  const button = main(page).getByRole("button", { name, exact: true });
  await expect(button).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  const { y, height } = (await button.boundingBox())!;
  expect(y + height).toBeLessThanOrEqual(PHONE_SCREEN.height);
  // a button with an edge, but not the filled one of a main action
  const { border, fill } = await button.evaluate((element) => {
    const { borderTopColor, backgroundColor } = getComputedStyle(element);
    return { border: borderTopColor, fill: backgroundColor };
  });
  const NONE = "rgba(0, 0, 0, 0)";
  expect(border).not.toBe(NONE);
  expect(fill).toBe(
    await main(page)
      .getByRole("button", { name: /^Link kopier(en|t)$/ })
      .evaluate((element) => getComputedStyle(element).backgroundColor),
  );
});
When(
  "I press {string} and think better of it",
  async ({ page }, name: string) => {
    await main(page).getByRole("button", { name, exact: true }).click();
    // Enter alone cancels nothing
    await expect(
      page.getByRole("button", { name: "Nein, behalten" }),
    ).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
  },
);
Then(
  "I can choose between my tables at {string} and {string}",
  async ({ page }, first: string, second: string) => {
    const links = keptTables(page).getByRole("link");
    await expect(links).toHaveCount(2);
    await expect(links.nth(0)).toContainText(first);
    await expect(links.nth(1)).toContainText(second);
  },
);
When("I choose the one at {string}", ({ page }, time: string) =>
  keptTables(page).getByRole("link", { name: time }).click(),
);
async function hide(page: Page) {
  await main(page)
    .getByRole("button", { name: "Auf diesem Gerät nicht mehr anzeigen" })
    .click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Nicht mehr anzeigen" })
    .click();
}
When("I take the table off this device", ({ page }) => hide(page));

const others = new WeakMap<Page, Page>();
When("I open the link on another device", async ({ page }) => {
  const context = await page.context().browser()!.newContext();
  const other = await context.newPage();
  others.set(page, other);
  await gotoHydrated(other, page.url());
});
Then("the other device shows my table, and keeps none", async ({ page }) => {
  const other = others.get(page)!;
  await expect(state(other)).toContainText("Angefragt");
  await expect(
    main(other).getByRole("button", { name: /auf diesem Gerät/i }),
  ).toHaveCount(0);
  expect(await tableCookies(other)).toEqual([]);
  await other.context().close();
});

const ABOUT_TABLES = "**/api/reservations/**";
When("the shop no longer answers about tables", ({ page }) =>
  page.route(ABOUT_TABLES, (route) => route.abort()),
);
When(
  "the shop answers about tables again, and I try again",
  async ({ page }) => {
    await page.unroute(ABOUT_TABLES);
    await main(page).getByRole("button", { name: "Erneut versuchen" }).click();
  },
);

Then("nothing was asked or kept about a table", async ({ page }) => {
  await page.waitForLoadState("networkidle");
  const seen = told.get(page)!;
  expect(seen.some((text) => text.includes("/api/"))).toBe(true);
  expect(seen.filter((text) => text.includes("/api/reservations"))).toEqual([]);
  expect(await tableCookies(page)).toEqual([]);
  expect(await page.content()).not.toContain("kept-reservations");
  await expect(keptTables(page)).toHaveCount(0);
});
Then("the page and what a script can read hold no code", async ({ page }) => {
  await expect(keptTables(page)).toBeVisible();
  const readable = await page.evaluate(() =>
    [
      document.cookie,
      JSON.stringify({ ...localStorage }),
      JSON.stringify({ ...sessionStorage }),
    ].join(),
  );
  expect(readable).not.toContain("shopbite-table-");
  // a code has 43 characters
  const html = await (await page.request.get("/")).text();
  expect(html).toContain("kept-reservations");
  for (const text of [readable, await keptTables(page).innerHTML()]) {
    expect(text).not.toMatch(/(?<![\w-])[\w-]{43}(?![\w-])/);
  }
  const [cookie] = (await page.context().cookies()).filter(({ name }) =>
    name.includes("shopbite-table-"),
  );
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax" });
});
When("I go to my table with the keyboard", async ({ page }) => {
  const link = keptTables(page).getByRole("link");
  const isThere = () => link.evaluate((el) => el === document.activeElement);
  for (let tabs = 0; tabs < 30 && !(await isThere()); tabs++) {
    await page.keyboard.press("Tab");
  }
  await expect(link).toBeFocused();
  await page.keyboard.press("Enter");
});

/** Within the app, as every link of the shop does. */
const goOn = (page: Page, path: string, loadsFor = 0) =>
  page.evaluate(
    ([to, ms]) => {
      type Router = {
        push(to: string): Promise<unknown>;
        beforeResolve(guard: () => Promise<void>): () => void;
      };
      const { $router } = (
        window as unknown as { useNuxtApp(): { $router: Router } }
      ).useNuxtApp();
      // the script of the page takes its time
      const loaded = $router.beforeResolve(async () => {
        loaded();
        await new Promise((resolve) => setTimeout(resolve, ms));
      });
      void $router.push(to);
    },
    [path, loadsFor] as const,
  );
const late = (page: Page, pattern: string, ms: number) =>
  page.route(pattern, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    await route.continue().catch(() => {});
  });
const NEXT = { menu: "/Speisekarte/Pizza/", wishlist: "/merkliste" };
When(
  /^I open my table and go on to the (menu|wishlist) before the shop has answered$/,
  async ({ page }, name: string) => {
    await late(page, "**/api/reservations/status", 800);
    for (const data of ["resolve-path", "listing/", "menu/sections/"]) {
      await late(page, `**/api/${data}**`, 1_500);
    }
    await keptTables(page).getByRole("link").click();
    await page.waitForURL(`**${STATUS}**`);
    const answered = page.waitForResponse("**/api/reservations/status");
    // the menu waits for its data, the wishlist only for its script
    await goOn(
      page,
      NEXT[name as keyof typeof NEXT],
      name === "wishlist" ? 1_500 : 0,
    );
    await answered;
    await page.waitForTimeout(3_000);
  },
);
Then(
  /^I am on the (menu|wishlist), and its address holds no code$/,
  async ({ page }, name: string) => {
    const { pathname, hash } = new URL(page.url());
    expect(pathname + hash).toBe(NEXT[name as keyof typeof NEXT]);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      name === "menu" ? /Pizza/ : /Merkliste/,
    );
  },
);

When("a minute passes and I go on to the contact page", async ({ page }) => {
  await page.clock.fastForward(61_000);
  await goOn(page, "/kontakt");
  await page.waitForURL("**/kontakt");
});
Then("the shop shows no table, but keeps it", async ({ page }) => {
  await expect(page.getByRole("heading").first()).toBeVisible();
  await expect(keptTables(page)).toHaveCount(0);
  expect(await tableCookies(page)).toHaveLength(1);
});

Then("the late answer has brought no table back", async ({ page }) => {
  await expect(page.getByRole("heading").first()).toBeVisible();
  expect(await tableCookies(page)).toHaveLength(1);
  await expect(keptTables(page)).toHaveCount(0);
});
When(
  "I take the table off this device while another tab still waits for an answer",
  async ({ page }) => {
    // what the other tab's answer will set when it arrives at last
    const context = page.context();
    const late = (await context.cookies()).filter(({ name }) =>
      name.includes("shopbite-table-"),
    );
    expect(late).toHaveLength(1);
    await hide(page);
    await expect(main(page)).toContainText("Dieses Gerät zeigt Ihren Tisch");
    await context.addCookies(late);
  },
);

When("a tab in the background loads the shop", async ({ page }) => {
  const tab = await page.context().newPage();
  await tab.addInitScript(() => {
    Object.defineProperty(document, "visibilityState", { get: () => "hidden" });
    Object.defineProperty(document, "hidden", { get: () => true });
  });
  await gotoHydrated(tab, "/");
  await tab.waitForTimeout(2_500);
  await tab.close();
});

When("I close the browser and come back to the wishlist", ({ page }) =>
  comeBack(page, "/merkliste"),
);
When("I close the browser and come back to the page of my table", ({ page }) =>
  comeBack(page, STATUS),
);
When("I open the wishlist", ({ page }) => gotoHydrated(page, "/merkliste"));
When("I go on to the page for a table", async ({ page }) => {
  await goOn(page, FORM);
  await page.waitForURL(`**${FORM}`);
});

const DAYS = [1, 2, 3, 4, 5];
Given(
  "I have four confirmed tables and then a declined one",
  async ({ page, backend }) => {
    const first = new Date(`${await tomorrow(page)}T00:00:00Z`);
    for (const ahead of DAYS) {
      const day = new Date(first);
      day.setUTCDate(day.getUTCDate() + ahead - 1);
      const headers = { "x-forwarded-for": `198.51.100.${++guests}` };
      const wish = { people: 2, day: day.toISOString().slice(0, 10) };
      const { options: free } = await page.request
        .post("/api/reservations/options", {
          headers,
          data: { ...wish, time: "19:00" },
        })
        .then((answer) => answer.json());
      const answer = await page.request.post("/api/reservations", {
        headers,
        data: {
          attemptId: `one-of-several-${guests}-${Date.now()}`,
          people: 2,
          startsAt: free[0].startsAt,
          roomId: free[0].room.id,
          name: NAME,
          phone: PHONE,
        },
      });
      expect(answer.status()).toBe(200);
      await backend.answerTableRequest(
        ahead < DAYS.length ? "confirmed" : "declined",
      );
    }
  },
);
const SMALL = {
  "phone held sideways": { width: 740, height: 360 },
  // 1280x1024 at 400 %
  "very small screen": { width: 320, height: 256 },
};
When(
  /^I open the list of my tables on a (phone held sideways|very small screen)$/,
  async ({ page }, screen: string) => {
    await page.setViewportSize(SMALL[screen as keyof typeof SMALL]);
    await gotoHydrated(page, STATUS);
    await expect(keptTables(page)).toBeVisible();
  },
);
When("I look at the top of it for a while", ({ page }) =>
  page.waitForTimeout(2_500),
);
Then("the shop has not told me {string} yet", async ({ page }, end: string) => {
  await expect(keptTables(page)).toContainText(end);
  await expect(keptTables(page).getByText(end)).not.toBeInViewport();
  expect(await untold(page)).toHaveLength(1);
});
When("I scroll to {string}", ({ page }, end: string) =>
  keptTables(page).getByText(end).scrollIntoViewIfNeeded(),
);
Then("{string} is no longer among my tables", async ({ page }, end: string) => {
  await expect(keptTables(page).getByRole("link")).toHaveCount(4);
  await expect(keptTables(page)).not.toContainText(end);
});

When(
  "I take the table off this device while another tab still waits for its cancel",
  async ({ page, world }) => {
    const context = page.context();
    await page.waitForURL(/#~/);
    tableAddresses.set(world, page.url());
    const [, kept] = page.url().split("#~");
    // the other tab, with the cookies of now
    const tab = await request.newContext({
      baseURL: new URL(page.url()).origin,
      storageState: await context.storageState(),
    });
    const { code } = await tab
      .post("/api/reservations/status", { data: { kept } })
      .then((answer) => answer.json());
    const answer = await tab.post("/api/reservations/cancel", {
      data: { code },
    });
    expect((await answer.json()).state).toBe("cancelled");
    // what its answer sets when it arrives at last
    const late = (await tab.storageState()).cookies.filter(({ name }) =>
      /shopbite-(table|told)/.test(name),
    );
    await tab.dispose();
    await hide(page);
    await expect(main(page)).toContainText("Dieses Gerät zeigt Ihren Tisch");
    await context.addCookies(late);
    expect(await tableCookies(page)).toHaveLength(1);
  },
);
/** The page of a table, as the browser's history has it. */
const tableAddresses = new WeakMap<object, string>();
When("I open the address my table had", async ({ page, world }) => {
  await page.goto("about:blank");
  await gotoHydrated(page, tableAddresses.get(world)!);
});

When(
  "I close the browser and come back to the page of my table on a phone held sideways",
  ({ page }) => comeBack(page, STATUS, SMALL["phone held sideways"]),
);
const endOnPage = (page: Page, end: string) =>
  main(page).getByText(end, { exact: true }).locator("visible=true");
Then(
  "the page of my table has not told me {string} yet",
  async ({ page }, end: string) => {
    await expect(endOnPage(page, end)).not.toBeInViewport({ ratio: 1 });
    expect(await untold(page)).toHaveLength(1);
  },
);
When("I scroll to {string} on the page", ({ page }, end: string) =>
  endOnPage(page, end).evaluate((word) =>
    word.scrollIntoView({ block: "center", behavior: "instant" }),
  ),
);
