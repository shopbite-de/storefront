import { readdirSync, readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import {
  cartWritten,
  dishCard,
  gotoHydrated,
  waitForHydration,
} from "../bdd/support/storefront";

/**
 * The messages as the browser gets them (ADR 0002), in a German and an
 * English build (Playwright projects `i18n-de` and `i18n-en`, memory
 * backend with test seams): compiled into the bundle, no request for
 * them, no message compiler, and no page that shows a message key or an
 * unfilled placeholder, neither rendered by the server nor by the browser
 * after hydration.
 */

test.beforeEach(async ({ request }) => {
  const response = await request.post("/api/_test/scenario", { data: {} });
  expect(response.ok(), "a build with SHOPBITE_TEST_SEAMS=1").toBe(true);
});

const WORDS = {
  de: {
    menu: "/speisekarte/",
    pages: [
      "/",
      "/speisekarte/",
      "/bestellung/kasse",
      "/anmelden",
      "/registrierung",
      "/passwort-vergessen",
      "/account/recover/password",
      "/suche?query=pizza",
      "/merkliste",
      "/kontakt",
      "/reservieren",
      "/reservierung",
      "/impressum",
      "/datenschutz",
      "/agb",
      "/zahlung-und-versand",
      "/gibt-es-nicht",
    ],
    accountPages: [
      "/konto",
      "/konto/reservierungen",
      "/konto/reservierung/unbekannt",
    ],
    add: /^In den Warenkorb/,
    cart: (count: number) =>
      count === 1 ? "Warenkorb, 1 Artikel" : `Warenkorb, ${count} Artikel`,
    basket: "Ihre Bestellung",
    toCheckout: "Zur Kasse",
    legal:
      /^Mit der Bestellung akzeptieren Sie unsere AGB und die Datenschutzerklärung\.$/,
    terms: "AGB",
  },
  en: {
    menu: "/Menu/",
    pages: [
      "/",
      "/Menu/",
      "/order/checkout",
      "/login",
      "/register",
      "/forgot-password",
      "/account/recover/password",
      "/search?query=pizza",
      "/favourites",
      "/contact",
      "/book-a-table",
      "/reservation",
      "/imprint",
      "/privacy",
      "/terms",
      "/delivery-and-payment",
      "/does-not-exist",
    ],
    accountPages: [
      "/account",
      "/account/reservations",
      "/account/reservations/unknown",
    ],
    add: /^Add to basket/,
    cart: (count: number) =>
      count === 1 ? "Basket, 1 item" : `Basket, ${count} items`,
    basket: "Your order",
    toCheckout: "Go to checkout",
    legal: /^By placing your order you accept our .+ and the .+\.$/,
    terms: "terms and conditions",
  },
} as const;

/** A message key (`menu.cart.title`) or an unfilled placeholder (`{count}`). */
const RAW =
  /\b(?:common|menu|order|auth|account|contact|reservation|server)\.[a-z][A-Za-z0-9]*(?:\.[a-z][A-Za-z0-9]*)*|\{\s*[a-zA-Z]\w*\s*\}/g;

const raw = (text: string) => [...new Set(text.match(RAW) ?? [])];

/** What a guest reads of the server's HTML: text and attributes, no scripts. */
const htmlText = (html: string) =>
  html
    .replace(/<script\b[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[\s\S]*?<\/style>/gi, "")
    .replace(/<link\b[^>]*>/gi, "");

/** What the browser shows: text, accessible names, alt texts, title, meta. */
const pageText = (page: Page) =>
  page.evaluate(() => {
    const parts = [document.title, document.body.innerText];
    for (const element of document.querySelectorAll("*")) {
      for (const name of ["aria-label", "title", "alt", "placeholder"]) {
        const value = element.getAttribute(name);
        if (value) parts.push(value);
      }
    }
    for (const meta of document.querySelectorAll("meta[content]")) {
      parts.push(meta.getAttribute("content") ?? "");
    }
    return parts.join("\n");
  });

async function localeOf(page: Page) {
  const lang = await page.locator("html").getAttribute("lang");
  expect(["de", "en"]).toContain(lang);
  return WORDS[lang as "de" | "en"];
}

test("no page shows a message key or an unfilled placeholder", async ({
  page,
  request,
}) => {
  await gotoHydrated(page, "/");
  const words = await localeOf(page);
  for (const path of words.pages) {
    const html = await (await request.get(path)).text();
    expect(raw(htmlText(html)), `server HTML of ${path}`).toEqual([]);
    await gotoHydrated(page, path);
    expect(raw(await pageText(page)), `${path} after hydration`).toEqual([]);
  }
});

test("the browser gets no text that only the server writes", async () => {
  const leaves = (tree: object): string[] =>
    Object.values(tree).flatMap((value) =>
      typeof value === "string" ? [value] : leaves(value),
    );
  const built = ".output/public/_nuxt";
  const scripts = readdirSync(built)
    .filter((name) => name.endsWith(".js"))
    .map((name) => readFileSync(`${built}/${name}`, "utf8"))
    .join("\n");
  const textsOf = (code: string, file: string) =>
    leaves(JSON.parse(readFileSync(`i18n/locales/${code}/${file}`, "utf8")));
  const found = (area: string) =>
    ["de", "en"].flatMap((code) => {
      // words that another area has as well may be in the browser
      const elsewhere = readdirSync(`i18n/locales/${code}`)
        .filter((file) => file !== `${area}.json`)
        .flatMap((file) => textsOf(code, file));
      return (
        textsOf(code, `${area}.json`)
          // a sentence without a placeholder stays one string in the build
          .filter((text) => /^[^{|"\\]{20,}$/.test(text))
          .filter((text) => !elsewhere.includes(text))
          .filter((text) => scripts.includes(text))
      );
    });
  expect(found("reservation").length).toBeGreaterThan(10);
  expect(found("server")).toEqual([]);
});

test("no account page about tables shows one either", async ({ page }) => {
  await gotoHydrated(page, "/");
  const words = await localeOf(page);
  const headers = { origin: new URL(page.url()).origin };
  const registered = await page.request.post("/api/account/register", {
    headers,
    data: {
      email: `i18n-${Date.now()}@example.com`,
      password: "a-long-password-1",
      firstName: "Erika",
      lastName: "Muster",
      billingAddress: {
        street: "Musterstraße 1",
        postalCode: "12345",
        city: "Musterstadt",
        phone: "0123456789",
      },
    },
  });
  expect(registered.ok(), await registered.text()).toBe(true);
  for (const path of words.accountPages) {
    await gotoHydrated(page, path);
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await page.waitForLoadState("networkidle");
    expect(raw(await pageText(page)), path).toEqual([]);
  }
});

test("placeholders, plurals and <i18n-t> render in the browser after hydration", async ({
  page,
}) => {
  await gotoHydrated(page, "/");
  const words = await localeOf(page);
  const cartButton = (count: number) =>
    page.getByRole("banner").getByRole("button", { name: words.cart(count) });
  // rendered by the server with a placeholder and the plural's other form
  await expect(cartButton(0)).toBeVisible();

  // the browser renders the menu, the sheet and the counts itself
  await page.goto(words.menu);
  await waitForHydration(page);
  for (const count of [1, 2]) {
    await dishCard(page, "Spaghetti Bolognese").getByRole("link").click();
    const sheet = page.getByRole("dialog", { name: /Spaghetti Bolognese$/ });
    await expect(sheet).toBeVisible();
    await Promise.all([
      cartWritten(page),
      sheet.getByRole("button", { name: words.add }).click(),
    ]);
    await expect(sheet).toBeHidden();
    await expect(cartButton(count)).toBeVisible();
  }
  expect(raw(await pageText(page))).toEqual([]);

  // a page the browser renders on navigation, with <i18n-t> and links
  await cartButton(2).click();
  await page
    .getByRole("dialog", { name: words.basket })
    .getByRole("link", { name: words.toCheckout })
    .click();
  await page.waitForURL(/\/(bestellung\/kasse|order\/checkout)$/);
  const legal = page.getByText(words.legal);
  await expect(legal).toBeVisible();
  await expect(legal.getByRole("link", { name: words.terms })).toBeVisible();
  expect(raw(await pageText(page))).toEqual([]);
});

test("the messages come with the bundle: no request, no message compiler", async ({
  page,
}) => {
  const requests: string[] = [];
  const scripts: Promise<string>[] = [];
  page.on("request", (request) => requests.push(request.url()));
  page.on("response", (response) => {
    if (/\/_nuxt\/.+\.js$/.test(response.url())) scripts.push(response.text());
  });
  await gotoHydrated(page, "/");
  expect(requests.filter((url) => /\/_i18n\/|messages/.test(url))).toEqual([]);
  const code = await Promise.all(scripts);
  expect(code.length).toBeGreaterThan(0);
  // the domains of @intlify/message-compiler's tokenizer and parser
  expect(
    code.filter((source) =>
      /["'`](?:tokenizer|parser|minifier)["'`]/.test(source),
    ),
  ).toEqual([]);
});

/** The restaurant as the footer can tell it, at its 12:xx (test/bdd/seam). */
const daysUntil = (weekday: number) => {
  const days = (weekday - new Date().getDay() + 7) % 7;
  return days < 2 ? days + 7 : days;
};
const firstDays = (count: number) => Array.from({ length: count }, (_, i) => i);
const STATES = {
  open: {},
  paused: { acceptsOrders: false },
  "opens today": { openingHours: { from: "17:30", to: "22:00" } },
  "opens tomorrow": { openingHours: { from: "06:00", to: "11:00" } },
  // Thursday: the longest name in German, among the longest in English
  "opens another day": {
    openingHours: { from: "17:30", to: "22:00" },
    daysOff: firstDays(daysUntil(4)),
  },
  "no opening known": { daysOff: firstDays(61) },
};

test("the footer's store status is as high in every state (#741)", async ({
  page,
}) => {
  const heights: Record<string, number> = {};
  for (const [state, data] of Object.entries(STATES)) {
    const set = await page.request.post("/api/_test/scenario", { data });
    expect(set.ok()).toBe(true);
    await gotoHydrated(page, "/");
    const status = page.getByRole("contentinfo").getByRole("status");
    await page.getByRole("contentinfo").scrollIntoViewIfNeeded();
    await expect(status).toBeVisible();
    for (const width of [320, 360, 390, 1024, 1060]) {
      await page.setViewportSize({ width, height: 664 });
      const { height } = (await status.boundingBox())!;
      heights[`${state}, ${width} px`] = height;
    }
  }
  const [first] = Object.values(heights);
  expect(heights).toEqual(
    Object.fromEntries(Object.keys(heights).map((key) => [key, first])),
  );
});
