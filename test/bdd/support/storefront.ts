/**
 * How the steps use the storefront: by roles, labels and the German texts
 * a guest reads, never by CSS classes.
 */
import {
  expect,
  type Locator,
  type Page,
  type Response,
} from "@playwright/test";

/** Opens a path and waits until Nuxt has hydrated it. */
export async function gotoHydrated(page: Page, path: string) {
  await page.goto(path);
  await waitForHydration(page);
}

/** Hydrated, also while a request never ends. */
export async function hydrated(page: Page) {
  await page.waitForFunction(
    () =>
      (
        window as unknown as { useNuxtApp?: () => { isHydrating?: boolean } }
      ).useNuxtApp?.().isHydrating === false,
  );
}

export async function waitForHydration(page: Page) {
  await hydrated(page);
  await page.waitForLoadState("networkidle");
}

const mismatches = new WeakMap<Page, string[]>();

/** From here on, keeps what Vue says about the server's page (see below). */
export function watchHydration(page: Page) {
  const said: string[] = [];
  mismatches.set(page, said);
  page.on("console", (message) => {
    if (/hydration/i.test(message.text())) said.push(message.text());
  });
}

/** What Vue said about the server's page when it took it over. */
export const hydrationMismatches = (page: Page) => mismatches.get(page);

/**
 * So much time goes by for the page: on the device's clock and in what the
 * server's answers say the time is. A changed clock alone is a wrong one, which
 * the storefront puts right (#682). The backend's own clock stays.
 */
export async function letTimePass(page: Page, ms: number) {
  await tellLaterTime(page, ms);
  await page.clock.install({ time: Date.now() + ms });
}

/** Only the answers' part of `letTimePass`, for a clock that is wound on. */
export async function tellLaterTime(page: Page, ms: number) {
  await page.route(/[?&]fresh=1(&|$)|\/api\/orders\/[^/?]+$/, async (route) => {
    const response = await route.fetch();
    const { date, ...headers } = response.headers();
    const now = Date.parse(date ?? "") + ms;
    await route.fulfill({
      response,
      headers: { ...headers, date: new Date(now).toUTCString() },
    });
  });
}

/**
 * The date at the restaurant, `days` from now. The memory backend's is where
 * it is about 12:41, so around Berlin's midnight it has another date.
 */
export async function restaurantDate(page: Page, days = 0): Promise<string> {
  const config = await page.request.get("/api/shop/config");
  const { timeZone } = await config.json();
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(
    Date.now() + days * 86_400_000,
  );
}

/** The answer to a cart write (the first one sets the session cookie). */
export function cartWritten(page: Page): Promise<Response> {
  return page.waitForResponse(
    (response) =>
      /\/api\/cart\/lines/.test(response.url()) &&
      response.request().method() !== "GET",
  );
}

/** Opens a menu section through the menu's own navigation. */
export async function openSection(page: Page, name: string) {
  await openMenu(page);
  await page
    .getByRole("navigation", { name: "Kategorien" })
    .getByRole("link", { name, exact: true })
    .click();
  await expect(
    page.getByRole("heading", { level: 1, name: new RegExp(`^${name}\\b`) }),
  ).toBeVisible();
  await waitForHydration(page);
}

export async function openMenu(page: Page) {
  await gotoHydrated(page, "/");
  await page
    .getByRole("navigation", { name: "Hauptnavigation" })
    .getByRole("link", { name: "Speisekarte", exact: true })
    .click();
  await page.waitForURL(/\/speisekarte\/$/i);
  await waitForHydration(page);
}

/** The bon card of a dish on a menu page. */
export function dishCard(page: Page, name: string): Locator {
  return page.getByRole("article").filter({
    has: page.getByRole("heading", {
      level: 3,
      name: new RegExp(`${escape(name)}$`),
    }),
  });
}

export const escape = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Opens the dish sheet of a dish from the whole menu. */
export async function openDish(page: Page, name: string): Promise<Locator> {
  await openMenu(page);
  const card = dishCard(page, name);
  await card.getByRole("link").click();
  const sheet = page.getByRole("dialog", {
    name: new RegExp(`${escape(name)}$`),
  });
  await expect(sheet).toBeVisible();
  await waitForHydration(page);
  return sheet;
}

export const SCREENS = {
  desktop: { width: 1350, height: 940 },
  // lower than the order card
  laptop: { width: 1280, height: 720 },
  phone: { width: 390, height: 664 },
  "small-phone": { width: 375, height: 553 },
  "narrow-phone": { width: 320, height: 568 },
  "wide-phone": { width: 412, height: 915 },
};

/** Puts the dish of an open sheet into the cart. */
export async function addFromSheet(page: Page, sheet: Locator) {
  await Promise.all([
    cartWritten(page),
    sheet.getByRole("button", { name: /^In den Warenkorb/ }).click(),
  ]);
  await expect(sheet).toBeHidden();
}

/** The header's cart button, with or without a number of dishes. */
export const cartButton = (page: Page) =>
  page.getByRole("banner").getByRole("button", { name: /^Warenkorb(,|$)/ });

/** The cart as the header's cart sheet shows it. */
export async function openCart(page: Page): Promise<Locator> {
  const sheet = page.getByRole("dialog", { name: "Ihre Bestellung" });
  if (await sheet.isVisible()) return sheet;
  await cartButton(page).click();
  await expect(sheet).toBeVisible();
  return sheet;
}

/** The quantity stepper of a cart line, by the line's label. */
export function cartLine(cart: Locator, label: string): Locator {
  return cart.getByRole("group", { name: `Menge ${label}`, exact: true });
}

/**
 * The definition of a term in a description list (`<dt>`/`<dd>`, roles
 * term and definition), e.g. "Gesamt": terms and definitions pair up in
 * document order.
 */
export async function definitionOf(
  scope: Locator,
  term: string,
): Promise<Locator> {
  const terms = scope.getByRole("term");
  await expect(
    terms.filter({ hasText: new RegExp(`^\\s*${escape(term)}\\s*$`) }),
  ).toHaveCount(1);
  const index = (await terms.allTextContents()).findIndex(
    (text) => text.trim() === term,
  );
  return scope.getByRole("definition").nth(index);
}

/** The order card of the checkout. */
export const orderCard = (page: Page) =>
  page.getByRole("region", { name: "Ihre Bestellung" });

/** Between two elements there may be no space, in an amount it does not break. */
export const reads = (text: string) =>
  new RegExp(escape(text).replaceAll(" ", "\\s*"));

/** The delivery costs of a cart or the checkout's order card. */
export async function expectDeliveryCosts(scope: Locator, costs: string) {
  await expect(await definitionOf(scope, "Lieferung")).toHaveText(reads(costs));
}

/** Logs in on the login page. */
export async function logIn(page: Page, email: string, password: string) {
  await gotoHydrated(page, "/anmelden");
  const form = page.getByRole("main");
  await form.getByRole("textbox", { name: "E-Mail", exact: true }).fill(email);
  await form
    .getByRole("textbox", { name: "Passwort", exact: true })
    .fill(password);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/account/login")),
    form.getByRole("button", { name: "Anmelden", exact: true }).click(),
  ]);
}

/** Fills the registration form (page /registrierung) and sends it. */
export async function register(
  page: Page,
  { email, password }: { email: string; password: string },
) {
  await gotoHydrated(page, "/registrierung");
  const form = page.getByRole("main");
  for (const [label, value] of [
    ["Vorname", "Erika"],
    ["Nachname", "Muster"],
    ["E-Mail", email],
    ["Passwort", password],
    ["Passwort wiederholen", password],
    ["Straße und Hausnummer", "Musterstraße 1"],
    ["PLZ", "12345"],
    ["Ort", "Musterstadt"],
    ["Telefon", "0123456789"],
  ] as const) {
    await form.getByRole("textbox", { name: label, exact: true }).fill(value);
  }
  await form
    .getByRole("checkbox", { name: /Datenschutzerklärung gelesen/ })
    .check();
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes("/api/account/register") &&
        r.request().method() === "POST",
    ),
    form.getByRole("button", { name: "Angaben speichern" }).click(),
  ]);
}

/** Every load of the cart fails until `cartLoadsAgain`. */
export const failCartLoads = (page: Page) =>
  page.route("**/api/cart", (route) => route.abort());

export const cartLoadsAgain = (page: Page) => page.unroute("**/api/cart");

/** What the cart sheet and the checkout say instead of "empty". */
export async function expectCartNotLoaded(scope: Locator) {
  await expect(
    scope
      .getByRole("alert")
      .filter({ hasText: "Ihr Warenkorb konnte nicht geladen werden." }),
  ).toBeVisible();
  await expect(scope.getByText(/Warenkorb ist noch leer/)).toHaveCount(0);
}

/** Holds the requests of a kind until `release`; counts them. */
export async function hold(page: Page, url: string, method: string) {
  let sent = 0;
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(url, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    sent++;
    await released;
    await route.continue();
  });
  return { sent: () => sent, release };
}

declare global {
  interface Window {
    shiftSincePress?: number;
    shiftObserver?: PerformanceObserver;
  }
}

export type ButtonPlace = "top" | "bottom" | "header";

/**
 * What a shift counts depends on how much of the page below is on the
 * screen: the most with the button right below the header, or partly under
 * it ("header").
 */
export const scrollTo = (button: Locator, place: ButtonPlace) =>
  button.evaluate((element, place) => {
    const { top, bottom } = element.getBoundingClientRect();
    const header = document.querySelector("header")!.getBoundingClientRect();
    const by = {
      top: top - header.bottom - 8,
      header: top - header.bottom + 20,
      bottom: bottom - innerHeight + 8,
    };
    window.scrollBy({ top: by[place], behavior: "instant" });
  }, place);

/** Adds up what moves on the page from here on. */
export const measureShift = (page: Page) =>
  page.evaluate(() => {
    window.shiftSincePress = 0;
    window.shiftObserver?.disconnect();
    window.shiftObserver = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        window.shiftSincePress! += (
          entry as PerformanceEntry & { value: number }
        ).value;
      }
    });
    window.shiftObserver.observe({ type: "layout-shift" });
  });
