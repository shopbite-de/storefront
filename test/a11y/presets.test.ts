import { randomUUID } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import {
  cartButton,
  dishCard,
  gotoHydrated,
  letTimePass,
  openCart,
  register,
  waitForHydration,
} from "../bdd/support/storefront";

/**
 * Accessibility checks of the preset pages (#446): axe (WCAG 2.1 AA) on the
 * pages a guest and a customer see. Serious and critical violations fail;
 * the full report is attached to the test. The preset is runtime config
 * (NUXT_PUBLIC_SHOP_BITE_THEME_PRESET), CI runs the suite once per preset.
 * Runs on the memory backend's demo restaurant (#469), which
 * `restaurant.setup.ts` opens once for all tests: a test changes nothing
 * but its own visitor's cart, account and orders.
 */
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

async function expectNoSeriousViolations(page: Page, name: string) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  await test.info().attach(`axe-${name}.json`, {
    body: JSON.stringify(results.violations, null, 2),
    contentType: "application/json",
  });
  const serious = results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => ({
      rule: v.id,
      impact: v.impact,
      help: v.help,
      targets: v.nodes.slice(0, 5).map((node) => node.target.join(" ")),
    }));
  expect(serious, `${name}: serious axe violations`).toEqual([]);
}

async function menuUrl(page: Page) {
  await gotoHydrated(page, "/");
  const href = await page
    .locator('main a[href*="peisekarte/"]:not([href*="produkt="])')
    .first()
    .getAttribute("href");
  expect(href, "home page links to the menu").toBeTruthy();
  return href!;
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
});

test("home page", async ({ page }) => {
  await gotoHydrated(page, "/");
  await expect(page.locator("html")).toHaveAttribute("data-preset", /.+/);
  await expectNoSeriousViolations(page, "home");
});

/** A free table, each test at a time of its own. */
async function askForTable(page: Page, people: string, time: string) {
  // the limit counts each guest, not the test run
  await page.setExtraHTTPHeaders({
    "x-forwarded-for": `198.51.100.${1 + Math.floor(Math.random() * 250)}`,
  });
  await gotoHydrated(page, "/reservieren");
  await page.getByRole("radio", { name: people, exact: true }).click();
  await page.getByLabel("Tag", { exact: true }).selectOption({ index: 1 });
  await page.getByLabel("Uhrzeit", { exact: true }).selectOption(time);
  await page.getByRole("button", { name: "Freie Tische zeigen" }).click();
}

test("asking for a table", async ({ page }) => {
  await gotoHydrated(page, "/reservieren");
  await expect(page.getByRole("radio", { name: "2" })).toBeChecked();
  await expectNoSeriousViolations(page, "table-wish");
  // later than guests are taken: other times
  await askForTable(page, "2", "21:30");
  await expect(
    page.getByRole("heading", { name: "Freie Zeiten" }),
  ).toBeFocused();
  await expectNoSeriousViolations(page, "table-options");
  await page
    .getByRole("main")
    .getByRole("listitem")
    .getByRole("button")
    .first()
    .click();
  await expect(
    page.getByRole("heading", { name: "Ihre Angaben" }),
  ).toBeFocused();
  await page.getByRole("button", { name: "Tisch anfragen" }).click();
  await expect(page.getByLabel("Name", { exact: true })).toBeFocused();
  await expectNoSeriousViolations(page, "table-details-errors");
});

test("a reservation, its cancellation and an unknown link", async ({
  page,
}) => {
  await askForTable(page, "2", "19:00");
  // the wished time or, when another test has it, one near it
  const other = page
    .getByRole("main")
    .getByRole("listitem")
    .getByRole("button");
  await expect(
    other.first().or(page.getByLabel("Name", { exact: true })),
  ).toBeVisible();
  if (await other.count()) await other.first().click();
  await page.getByLabel("Name", { exact: true }).fill("Ada Beispiel");
  await page.getByLabel("Telefon", { exact: true }).fill("030 1234567");
  await page.getByRole("button", { name: "Tisch anfragen" }).click();
  await expect(page.getByRole("main").getByRole("status")).toContainText(
    "Anfrage ist da",
  );
  await expectNoSeriousViolations(page, "reservation");
  // found again without its link
  const kept = page.getByRole("region", {
    name: "Ihre Reservierungen auf diesem Gerät",
  });
  for (const path of ["/", "/reservieren"]) {
    await gotoHydrated(page, path);
    await expect(kept).toContainText("Ihre Tischanfrage");
    await expectNoSeriousViolations(page, `kept-reservation-${path}`);
  }
  await kept.getByRole("link").click();
  await expect(page.getByRole("main").getByRole("status")).toContainText(
    "Anfrage ist da",
  );
  await page
    .getByRole("button", { name: "Auf diesem Gerät nicht mehr anzeigen" })
    .click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await expectNoSeriousViolations(page, "reservation-forget");
  await page.getByRole("button", { name: "Abbrechen" }).click();
  await page.getByRole("button", { name: "Anfrage zurückziehen" }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await expectNoSeriousViolations(page, "reservation-cancel");
  await page.getByRole("button", { name: "Ja, absagen" }).click();
  await expect(page.getByRole("main").getByRole("status")).toContainText(
    "Storniert",
  );
  await expectNoSeriousViolations(page, "reservation-cancelled");
  await page.goto("about:blank");
  await gotoHydrated(page, `/reservierung#${"x".repeat(43)}`);
  await expect(
    page.getByRole("heading", { name: "Nicht gefunden" }),
  ).toBeVisible();
  await expectNoSeriousViolations(page, "reservation-unknown");
});

/** The restaurant's answers, which nobody gives here; the last one counts. */
async function answerTables(page: Page) {
  let answer: object | number = {};
  const startsAt = new Date(Date.now() + 2 * 86_400_000).toISOString();
  await page.route("**/api/reservations/status", (route) =>
    typeof answer === "number"
      ? route.fulfill({
          status: answer,
          json: { data: { code: "not_found" } },
        })
      : route.fulfill({
          json: {
            timeZone: "Europe/Berlin",
            day: startsAt.slice(0, 10),
            startsAt,
            endsAt: new Date(Date.parse(startsAt) + 7_200_000).toISOString(),
            people: 2,
            tables: [{ name: "4", room: "Terrasse" }],
            answerBy: null,
            canCancel: true,
            ...answer,
          },
        }),
  );
  return async (next: object | number) => {
    answer = next;
    await page.goto("about:blank");
    await gotoHydrated(page, `/reservierung#${"x".repeat(43)}`);
  };
}
const ENTRY = "/api/reservations/calendar/v1.a.b.c";
const TICKETS = {
  requested: [{ state: "requested", messages: true }, "Anfrage ist da"],
  expired: [{ state: "expired", messages: true }, "Nicht bestätigt"],
  confirmed: [
    { state: "confirmed", messages: true, file: ENTRY },
    "Ihr Tisch ist reserviert",
  ],
  moved: [
    { state: "confirmed", messages: true, file: ENTRY, taken: "other" },
    "Ihr Tisch ist reserviert",
  ],
  declined: [{ state: "declined", canCancel: false }, "Abgelehnt"],
  cancelled: [
    { state: "cancelled", canCancel: false, taken: "same" },
    "Storniert",
  ],
  over: [{ state: "over", canCancel: false }, "Vorbei"],
} as const;
const answerOf = ({
  messages,
  file,
  taken,
  ...rest
}: {
  messages?: boolean;
  file?: string;
  taken?: string;
  state: string;
  canCancel?: boolean;
}) => ({
  ...rest,
  ...(messages && { messages: { key: "k", calendar: true } }),
  calendar: { file: file ?? null, taken: taken ?? null },
});

test("the ticket of a table, in every state", async ({ page }) => {
  test.slow();
  const open = await answerTables(page);
  // what stands below the head band, below the tiles, and the last of these
  const call = page.getByRole("main").getByRole("link", { name: /^Anrufen/ });
  const cancel = page.getByRole("button", { name: /stornieren|zurückziehen/ });
  const places = new Map<string, Map<string, string[]>>();
  const note = (what: string, at: number, state: string) => {
    const seen = places.get(what) ?? new Map<string, string[]>();
    const y = String(Math.round(at));
    places.set(what, seen.set(y, [...(seen.get(y) ?? []), state]));
  };
  for (const [state, [given, title]] of Object.entries(TICKETS)) {
    await open(answerOf(given));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
    await expectNoSeriousViolations(page, `ticket-${state}`);
    await page.evaluate(() => document.fonts.ready);
    for (const [width, text] of [
      [320, "100%"],
      [360, "100%"],
      [412, "100%"],
      [1280, "100%"],
      [320, "200%"],
      [1280, "200%"],
    ] as const) {
      const size = `${width} px, text ${text}`;
      await page.setViewportSize({ width, height: 900 });
      const isWide = await page.evaluate((fontSize) => {
        const root = document.documentElement;
        root.style.fontSize = fontSize;
        return document.querySelector("main")!.scrollWidth > root.clientWidth;
      }, text);
      expect(isWide, `${state}, ${size}: scrolls sideways`).toBe(false);
      const tiles = page.locator("main .border-dashed").locator("a, button");
      for (const tile of await tiles.all()) {
        const { width: wide, height } = (await tile.boundingBox())!;
        expect(Math.min(wide, height), size).toBeGreaterThanOrEqual(44);
        // no word is cut
        const isCut = await tile.evaluate(
          (el) => el.scrollWidth > el.clientWidth,
        );
        expect(isCut, `${state}, ${size}: a tile's word is cut`).toBe(false);
      }
      // the ticket cuts what is wider than it
      const cut = await page.locator("main section").evaluate((ticket) => {
        const { right } = ticket.getBoundingClientRect();
        const range = document.createRange();
        return [...ticket.querySelectorAll("p, h1")]
          .filter((el) => !el.closest(".sr-only"))
          .filter((el) => {
            range.selectNodeContents(el);
            return range.getBoundingClientRect().right > right - 1;
          })
          .map((el) => el.textContent);
      });
      expect(cut, `${state}, ${size}: cut`).toEqual([]);
      // very large text on a very small screen: a word more takes a line more
      if (width === 320 && text === "200%") continue;
      const box = (await call.boundingBox())!;
      note(`${size}: the telephone`, box.y, state);
      if (await cancel.count()) {
        note(`${size}: to cancel`, (await cancel.boundingBox())!.y, state);
      }
    }
  }
  for (const [what, ys] of places) {
    expect([...ys], `${what} moves`).toHaveLength(1);
  }
});

test("the ways into the calendar", async ({ page }) => {
  const open = await answerTables(page);
  await open(answerOf(TICKETS.confirmed[0]));
  const tile = page
    .getByRole("main")
    .getByRole("link", { name: "In den Kalender" });
  const sheet = page.getByRole("dialog", { name: "In den Kalender" });
  await tile.click();
  await expect(sheet).toBeVisible();
  for (const link of await sheet.getByRole("link").all()) {
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await expectNoSeriousViolations(page, "calendar-ways");
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(tile).toBeFocused();
});

test("menu page", async ({ page }) => {
  await gotoHydrated(page, await menuUrl(page));
  await expect(page.locator("main h1")).toBeVisible();
  await expectNoSeriousViolations(page, "menu");
});

/** Opens the sheet of a dish with a choice of variant and extras. */
async function openPizza(page: Page) {
  await gotoHydrated(page, await menuUrl(page));
  await dishCard(page, "Pizza Margherita").getByRole("link").click();
  const sheet = page.getByRole("dialog", { name: /Pizza Margherita$/ });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("radio").first()).toBeVisible();
  await waitForHydration(page);
  return sheet;
}

test("product sheet", async ({ page }) => {
  await openPizza(page);
  await expectNoSeriousViolations(page, "product-sheet");
});

/** Puts a dish without choices into the cart, from its card on the menu. */
async function addDish(page: Page) {
  await gotoHydrated(page, await menuUrl(page));
  const add = dishCard(page, "Spaghetti Bolognese").getByTestId("menu-add");
  // cards hydrate when they come close to the viewport; one that has not
  // yet drops the click: press again
  await add.scrollIntoViewIfNeeded();
  await expect(async () => {
    await add.click();
    await expect(cartButton(page)).toHaveAccessibleName(/^Warenkorb, [1-9]/, {
      timeout: 3000,
    });
  }).toPass({ timeout: 20_000 });
}

test("cart and checkout", async ({ page }) => {
  await addDish(page);
  const cart = await openCart(page);
  await expect(cart.getByRole("group", { name: /^Menge / })).toHaveCount(1);
  await expectNoSeriousViolations(page, "cart");

  await gotoHydrated(page, "/bestellung/kasse");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Kasse");
  await expect(page.getByText("Ihr Warenkorb ist noch leer.")).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Angaben speichern", exact: true }),
  ).toBeVisible();
  await expectNoSeriousViolations(page, "checkout");
});

test("cart and checkout, a dish sold out", async ({ page }) => {
  await addDish(page);
  // the restaurant is shared, so nothing sells out here: as if it had (#660)
  await expect(async () => {
    await page.evaluate(() => {
      const key = "shopbite-cart-seen";
      const seen = JSON.parse(localStorage.getItem(key)!);
      seen.changes = [
        {
          code: "dish_unavailable",
          severity: "warning",
          text: "",
          subjectId: "gone",
          subjectName: "Tiramisu",
        },
        {
          code: "quantity_adjusted",
          severity: "warning",
          text: "",
          subjectId: seen.lines[0].id,
          subjectName: "Spaghetti Bolognese",
          quantity: 1,
        },
      ];
      localStorage.setItem(key, JSON.stringify(seen));
    });
  }).toPass();
  await page.reload();
  await waitForHydration(page);
  const told = "„Tiramisu“ ist leider nicht mehr verfügbar";
  const cart = await openCart(page);
  await expect(cart.getByRole("status").first()).toContainText(told);
  await expect(cart.getByRole("button", { name: "Verstanden" })).toHaveCount(2);
  await expectNoSeriousViolations(page, "cart-changed");

  await gotoHydrated(page, "/bestellung/kasse");
  const main = page.getByRole("main");
  await expect(main.getByText(`${told}.`, { exact: true })).toBeVisible();
  await expect(main.getByText(/^\s*Die Menge ist jetzt 1/)).toBeVisible();
  await expectNoSeriousViolations(page, "checkout-changed");
});

// orders for a later opening of the day (#653); the page's clock is wound on
for (const [name, hoursLater, words] of [
  ["closed until dinner", 3.5, /Wir haben gerade geschlossen/],
  ["lunch is over", 0, /wählen Sie eine neue/],
] as const) {
  test(`checkout, ${name}`, async ({ page }) => {
    await addDish(page);
    const HOUR_MS = 3_600_000;
    if (hoursLater) await letTimePass(page, hoursLater * HOUR_MS);
    await gotoHydrated(page, "/bestellung/kasse");
    const when = page.getByRole("region", { name: /Wann\?/ });
    if (!hoursLater) {
      const openings = when.getByRole("radiogroup", { name: "Zeitraum" });
      await expect(openings.getByRole("radio")).toHaveCount(2);
      await letTimePass(page, 2.5 * HOUR_MS);
      // in the place of the cards (#745)
      await expect(when).toContainText("Jetzt nur noch möglich: Heute Abend", {
        timeout: 15_000,
      });
      await expect(openings).toHaveCount(0);
    }
    await expect(when).toContainText(words, { timeout: 15_000 });
    await expect(when.getByRole("textbox")).toBeEnabled();
    await expectNoSeriousViolations(page, `checkout-${name}`);
  });
}

// orders for another day (#694); the restaurant is shared, so only the page
// hears that it takes them. Its clock read 12:41 when the run began and may
// be past 13:00 by now: ten hours later it is after the last opening (until
// 22:00) and before midnight either way (#722)
for (const [name, hoursLater] of [
  ["another day", 0],
  ["no day chosen", 10],
] as const) {
  test(`checkout, ${name}`, async ({ page }) => {
    await addDish(page);
    if (hoursLater) await letTimePass(page, hoursLater * 3_600_000);
    await page.route(/\/api\/shop\/config\?.*fresh=1/, async (route) => {
      const response = await route.fetch();
      const json = { ...(await response.json()), preorderDays: 7 };
      const { date } = response.headers();
      const at = new Date(Date.parse(date!) + hoursLater * 3_600_000);
      await route.fulfill({
        response,
        json,
        headers: { ...response.headers(), date: at.toUTCString() },
      });
    });
    await gotoHydrated(page, "/bestellung/kasse");
    const day = page.getByRole("combobox", { name: "Tag" });
    if (hoursLater) {
      await expect(day).toHaveValue("");
    } else {
      await day.selectOption({ index: 2 });
      await expect(page.getByRole("radio", { name: /^Abend/ })).toBeVisible();
    }
    await expectNoSeriousViolations(page, `checkout-${name}`);
  });
}

/** Registers an account of this test's own, which opens the overview. */
async function becomeCustomer(page: Page) {
  await register(page, {
    email: `a11y-${randomUUID()}@example.com`,
    password: "a-long-password-1",
  });
  await page.waitForURL(/\/konto$/);
}

test("account pages", async ({ page }) => {
  await becomeCustomer(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Hallo Erika",
  );
  await expect(
    page.getByRole("heading", { name: "Liefer- und Rechnungsadresse" }),
  ).toBeVisible();
  await waitForHydration(page);
  await expectNoSeriousViolations(page, "account-overview");

  await gotoHydrated(page, "/konto/bestellungen");
  await expect(page.getByText("Sie haben noch nichts bestellt.")).toBeVisible();
  await expectNoSeriousViolations(page, "account-orders-empty");

  await addDish(page);
  await gotoHydrated(page, "/bestellung/kasse");
  await page
    .getByRole("button", { name: "Zahlungspflichtig bestellen", exact: true })
    .click();
  await page.waitForURL(/\/bestellung\/[^/]+\/erfolg$/);
  await gotoHydrated(page, "/konto/bestellungen");
  const order = page.getByRole("main").getByRole("link", {
    name: /^Bestellung /,
  });
  await expect(order).toHaveCount(1);
  await expectNoSeriousViolations(page, "account-orders");

  // ordered again (#674): the cart says what became of it
  await page.getByRole("button", { name: /^Noch einmal bestellen/ }).click();
  const sheet = page.getByRole("dialog", { name: "Ihre Bestellung" });
  await expect(
    sheet.getByRole("region", { name: "Noch einmal bestellt" }),
  ).toContainText("1 Gericht aus Bestellung");
  await expect(sheet.getByRole("group", { name: /^Menge / })).toBeVisible();
  await expectNoSeriousViolations(page, "account-order-again");
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();

  await order.click();
  await page.waitForURL(/\/konto\/bestellung\/[^/]+$/);
  await expect(
    page.getByRole("main").getByText("Spaghetti Bolognese"),
  ).toBeVisible();
  await waitForHydration(page);
  await expectNoSeriousViolations(page, "account-order");
});

test("tables in the account", async ({ page }) => {
  await becomeCustomer(page);
  await gotoHydrated(page, "/konto/reservierungen");
  await expect(page.getByText("noch kein Tisch")).toBeVisible();
  await expectNoSeriousViolations(page, "account-tables-empty");
  await askForTable(page, "2", "19:00");
  const other = page
    .getByRole("main")
    .getByRole("listitem")
    .getByRole("button");
  const name = page.getByLabel("Name", { exact: true });
  await expect(other.first().or(name)).toBeVisible();
  if (await other.count()) await other.first().click();
  await expect(name).toHaveValue("Erika Muster");
  await expectNoSeriousViolations(page, "table-details-from-account");
  await page.getByRole("button", { name: "Tisch anfragen" }).click();
  await expect(page.getByRole("main").getByRole("status")).toContainText(
    "Anfrage ist da",
  );
  await gotoHydrated(page, "/konto");
  await expectNoSeriousViolations(page, "account-overview-tables");
  await gotoHydrated(page, "/konto/reservierungen");
  const row = page.getByRole("main").getByRole("link", { name: /2 Personen/ });
  await expectNoSeriousViolations(page, "account-tables");
  await row.click();
  await expect(page.getByRole("main").getByRole("status")).toContainText(
    "Anfrage ist da",
  );
  await expectNoSeriousViolations(page, "account-table");
  await page.getByRole("button", { name: "Anfrage zurückziehen" }).click();
  await page.getByRole("button", { name: "Ja, absagen" }).click();
  await expect(page.getByRole("main").getByRole("status")).toContainText(
    "Storniert",
  );
  await expectNoSeriousViolations(page, "account-table-cancelled");
});

test("account profile and delete dialog", async ({ page }) => {
  await becomeCustomer(page);
  await gotoHydrated(page, "/konto/profil");
  const main = page.getByRole("main");
  await expect(
    main.getByRole("textbox", { name: "Vorname", exact: true }),
  ).toHaveValue("Erika");
  await expectNoSeriousViolations(page, "account-profile");

  // both forms with their errors, and the field a new e-mail asks for
  await main.getByRole("textbox", { name: "Vorname", exact: true }).fill("");
  await main
    .getByRole("textbox", { name: "E-Mail", exact: true })
    .fill("someone-else@example.com");
  await main.getByRole("button", { name: "Speichern", exact: true }).click();
  await main
    .getByRole("button", { name: "Passwort ändern", exact: true })
    .click();
  await expect(
    main.getByRole("textbox", { name: "Vorname", exact: true }),
  ).toHaveAttribute("aria-invalid", "true");
  await expect(
    main.getByRole("textbox", { name: "Aktuelles Passwort" }),
  ).toHaveAttribute("aria-invalid", "true");
  await expectNoSeriousViolations(page, "account-profile-errors");

  await main.getByRole("button", { name: "Konto löschen" }).click();
  await expect(
    page.getByRole("alertdialog", { name: "Kundenkonto löschen?" }),
  ).toBeVisible();
  await expectNoSeriousViolations(page, "account-delete-dialog");
});

test("account addresses, address sheet and delete dialog", async ({ page }) => {
  await becomeCustomer(page);
  await gotoHydrated(page, "/konto/adressen");
  await page.getByRole("button", { name: "Neue Adresse" }).click();
  const sheet = page.getByRole("dialog", { name: "Neue Adresse" });
  await expect(sheet).toBeVisible();
  await expectNoSeriousViolations(page, "account-address-sheet");

  const save = sheet.getByRole("button", { name: "Adresse speichern" });
  await save.click();
  await expect(sheet.locator('[aria-invalid="true"]')).not.toHaveCount(0);
  await expectNoSeriousViolations(page, "account-address-sheet-errors");

  for (const [label, value] of [
    ["Vorname", "Erika"],
    ["Nachname", "Muster"],
    ["Straße und Hausnummer", "Beispielweg 2"],
    ["PLZ", "12345"],
    ["Ort", "Musterstadt"],
    ["Telefon", "0123456789"],
  ] as const) {
    await sheet.getByRole("textbox", { name: label, exact: true }).fill(value);
  }
  await save.click();
  await expect(page.getByText("Die Adresse ist angelegt.")).toBeVisible();
  await expect(sheet).toBeHidden();
  // one address in use, one that can be deleted
  const remove = page.getByRole("button", { name: /^Löschen/ });
  await expect(remove).toHaveCount(1);
  await expectNoSeriousViolations(page, "account-addresses");

  await remove.click();
  await expect(
    page.getByRole("alertdialog", { name: "Adresse löschen?" }),
  ).toBeVisible();
  await expectNoSeriousViolations(page, "account-address-delete-dialog");
});

/** An order as the BFF answers it (domain `Order`), so no real order is placed. */
const ORDER_ID = "0123456789abcdef0123456789abcdef";
const eur = (amountMinor: number) => ({ amountMinor, currency: "EUR" });
const address = {
  id: "a-1",
  salutation: null,
  firstName: "Max",
  lastName: "Muster",
  company: null,
  department: null,
  street: "Musterstraße 1",
  additionalLine: null,
  postalCode: "12345",
  city: "Musterstadt",
  country: "DE",
  phone: "0123456789",
};
const sampleOrder = {
  id: ORDER_ID,
  number: "10042",
  placedAt: "2026-10-08T17:30:00.000Z",
  status: "open",
  paymentStatus: "failed",
  fulfillment: "delivery",
  wishedTime: { date: "2026-10-08", time: { minutes: 19 * 60 + 15 } },
  shippingMethod: { id: "delivery", name: "Lieferung" },
  paymentMethod: { id: "cash", name: "Bar" },
  lines: [
    {
      id: "li-1",
      configuration: {
        dishId: "d-1",
        variantId: null,
        extraIds: [],
        removedIngredientIds: [],
      },
      dishNumber: "LF-4",
      name: "Pizza Margherita",
      extras: [],
      removedIngredients: [],
      quantity: 2,
      unitPrice: eur(850),
      totalPrice: eur(1700),
    },
  ],
  discounts: [],
  subtotal: eur(1700),
  shippingCosts: eur(100),
  total: eur(2150),
  taxes: [{ rate: 7, amount: eur(141) }],
  taxIncluded: true,
  billingAddress: address,
  deliveryAddress: address,
  email: "max@example.com",
  note: null,
};

async function mockOrder(page: Page, values: Record<string, unknown> = {}) {
  await page.route(`**/api/orders/${ORDER_ID}`, (route) =>
    route.fulfill({ json: { ...sampleOrder, ...values } }),
  );
}

test("order confirmation", async ({ page }) => {
  await mockOrder(page);
  await gotoHydrated(page, `/bestellung/${ORDER_ID}/erfolg`);
  await expect(page.getByText("Ihre Bestellnummer ist 10042")).toBeVisible();
  await expectNoSeriousViolations(page, "order-confirmation");
});

// the state of the order on its pages (#647)
for (const [status, title] of [
  ["open", "Erhalten"],
  ["in_progress", "In der Küche"],
  ["completed", "Fertig"],
  ["cancelled", "Storniert"],
] as const) {
  test(`order pages, ${status}`, async ({ page }) => {
    await mockOrder(page, { status });
    for (const path of ["", "/erfolg"]) {
      await gotoHydrated(page, `/bestellung/${ORDER_ID}${path}`);
      await expect(page.getByRole("main").getByRole("status")).toContainText(
        title,
      );
      await expectNoSeriousViolations(
        page,
        `order-${status}${path.replace("/", "-")}`,
      );
    }
  });
}

// a guest the shop has forgotten hides the order (#700)
test("order page of a guest, hidden", async ({ page }) => {
  await mockOrder(page, { isKeptInBrowser: true });
  await page.route("**/api/account/logout", (route) =>
    route.fulfill({ status: 204 }),
  );
  await gotoHydrated(page, `/bestellung/${ORDER_ID}`);
  const hide = page.getByRole("button", {
    name: "Auf diesem Gerät nicht mehr anzeigen",
  });
  await expect(hide).toBeVisible();
  await expectNoSeriousViolations(page, "order-kept");
  await hide.click();
  await expect(page.getByRole("main").getByRole("status")).toBeFocused();
  await expectNoSeriousViolations(page, "order-hidden");
});

test("payment failure", async ({ page }) => {
  await mockOrder(page);
  await gotoHydrated(page, `/bestellung/${ORDER_ID}/fehler`);
  await expect(page.getByRole("radiogroup")).toBeVisible();
  await expectNoSeriousViolations(page, "payment-failure");
});

test("login, registration and password pages", async ({ page }) => {
  await gotoHydrated(page, "/anmelden");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(
    page.getByText("Bitte geben Sie eine gültige E-Mail"),
  ).toBeVisible();
  await expectNoSeriousViolations(page, "login");

  await gotoHydrated(page, "/registrierung");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Registrieren",
  );
  await expectNoSeriousViolations(page, "registration");

  await gotoHydrated(page, "/passwort-vergessen");
  await page.getByRole("button", { name: "Link senden" }).click();
  await expect(
    page.getByText("Bitte geben Sie eine gültige E-Mail"),
  ).toBeVisible();
  await expectNoSeriousViolations(page, "password-forgotten");

  await gotoHydrated(page, "/account/recover/password?hash=test");
  await page.getByRole("button", { name: "Passwort speichern" }).click();
  await expect(
    page.getByText("Das Passwort braucht mindestens 8 Zeichen.").first(),
  ).toBeVisible();
  await expectNoSeriousViolations(page, "password-reset");

  // a reset page without its link's secret explains and links a new mail
  // (the tab forgets the token the visit above kept)
  await page.evaluate(() => sessionStorage.clear());
  await gotoHydrated(page, "/account/recover/password");
  await expect(
    page.getByText("Der Link ist unvollständig oder abgelaufen."),
  ).toBeVisible();
  await expectNoSeriousViolations(page, "password-reset-without-link");
});

test("search, contact, wishlist, content and error pages", async ({ page }) => {
  await gotoHydrated(page, "/suche?q=pizza");
  await expect(page.getByRole("search")).toBeVisible();
  await expect(dishCard(page, "Pizza Margherita")).toBeVisible();
  await expectNoSeriousViolations(page, "search");

  // needs the contact form feature, which playwright.config.ts switches on
  await gotoHydrated(page, "/kontakt");
  await page.getByRole("button", { name: "Nachricht senden" }).click();
  await expect(
    page.getByText("Bitte geben Sie einen Betreff an."),
  ).toBeVisible();
  await expectNoSeriousViolations(page, "contact");

  await gotoHydrated(page, "/merkliste");
  await expect(page.getByText("Ihre Merkliste ist leer.")).toBeVisible();
  await expectNoSeriousViolations(page, "wishlist-empty");

  const sheet = await openPizza(page);
  const heart = sheet.getByRole("button", { name: "Pizza Margherita merken" });
  await heart.click();
  await expect(heart).toHaveAttribute("aria-pressed", "true");
  await gotoHydrated(page, "/merkliste");
  await expect(
    page
      .getByRole("main")
      .getByRole("listitem", { name: /^Pizza Margherita\b/ }),
  ).toBeVisible();
  await expectNoSeriousViolations(page, "wishlist");

  await gotoHydrated(page, "/impressum");
  await expectNoSeriousViolations(page, "content-page");

  const missing = await page.goto("/diese-seite-gibt-es-nicht");
  expect(missing?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Diese Seite gibt es nicht",
  );
  await expectNoSeriousViolations(page, "not-found");
});

test("messages to this device, in every state", async ({ page }) => {
  // the browser's and the worker's part (#748), which has its own scenarios
  await page.addInitScript(() => {
    const is = (name: string) => localStorage.getItem("is") === name;
    Object.defineProperty(Notification, "permission", {
      get: () => (is("off") ? "default" : is("blocked") ? "denied" : "granted"),
    });
    Notification.requestPermission = async () => Notification.permission;
    ServiceWorker.prototype.postMessage = (_: unknown, ports: unknown) =>
      (ports as MessagePort[])[0]!.postMessage(
        is("failed")
          ? { isOn: false, until: 0, problem: "failed" }
          : { isOn: true, until: 1 },
      );
    if (is("iphone") || is("unsupported")) {
      Reflect.deleteProperty(window, "PushManager");
    }
    if (is("iphone")) {
      Object.defineProperty(navigator, "userAgent", { value: "iPhone" });
    }
  });
  const open = await answerTables(page);
  const tile = page
    .getByRole("main")
    .getByRole("button", { name: /^Erinnern lassen/ });
  const sheet = page.getByRole("dialog", { name: "Erinnern lassen" });
  const button = sheet.getByRole("switch", {
    name: "Benachrichtigen Sie mich",
  });
  const words = {
    off: "Auf diesem Gerät:",
    on: "Auf diesem Gerät:",
    failed: "Das hat nicht geklappt.",
    blocked: "für diese Seite gesperrt",
    iphone: "Zum Home-Bildschirm",
    unsupported: "Dieser Browser kann",
  };
  await gotoHydrated(page, "/kontakt");
  for (const state of ["requested", "confirmed"] as const) {
    for (const [is, text] of Object.entries(words)) {
      await page.evaluate((name) => localStorage.setItem("is", name), is);
      await open(answerOf(TICKETS[state][0]));
      await expect(tile).toHaveAccessibleName(
        is === "on" ? "Erinnern lassen: an" : "Erinnern lassen",
      );
      await expectNoSeriousViolations(page, `messages-tile-${state}-${is}`);
      await tile.click();
      if (is === "failed") await button.click();
      await expect(
        sheet.getByText(text).filter({ visible: true }),
      ).toBeVisible();
      const isSwitch = ["off", "on", "failed"].includes(is);
      await expect(button).toHaveCount(isSwitch ? 1 : 0);
      if (isSwitch) {
        await expect(button).toHaveAttribute(
          "aria-checked",
          String(is === "on"),
        );
        const { height } = (await button.boundingBox())!;
        expect(height).toBeGreaterThanOrEqual(44);
      }
      await expectNoSeriousViolations(page, `messages-${state}-${is}`);
    }
  }
});
