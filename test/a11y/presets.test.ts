import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { expectLabelInside } from "../support/labelFits";

/**
 * Accessibility checks of the preset pages (#446): axe (WCAG 2.1 AA) on
 * home, menu, product sheet, cart and checkout. Serious and critical
 * violations fail; the full report is attached to the test. The preset is
 * chosen at build time (NUXT_SHOPBITE_PRESET), CI runs one build per preset.
 * Reads the menu of the configured backend, never registers or orders.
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

/** Waits until Nuxt has hydrated, so clicks reach their handlers. */
async function gotoHydrated(page: Page, url: string) {
  await page.goto(url);
  await page.waitForFunction(
    () =>
      (
        window as unknown as { useNuxtApp?: () => { isHydrating?: boolean } }
      ).useNuxtApp?.().isHydrating === false,
  );
  await page.waitForLoadState("networkidle");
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

test("menu page", async ({ page }) => {
  await gotoHydrated(page, await menuUrl(page));
  await expect(page.locator("main h1")).toBeVisible();
  await expectNoSeriousViolations(page, "menu");
});

test("product sheet", async ({ page }) => {
  const menu = await menuUrl(page);
  await gotoHydrated(page, menu);
  const productHref = await page
    .locator('main a[href*="produkt="]')
    .first()
    .getAttribute("href");
  expect(productHref, "menu lists a product").toBeTruthy();
  // open it on the menu page, which lists every dish (the product's own
  // category may be empty on the demo backend)
  const number = new URL(productHref!, "http://shop").searchParams.get(
    "produkt",
  );
  await gotoHydrated(page, `${menu}?produkt=${number}`);
  await expect(page.getByRole("dialog")).toBeVisible();
  await expectNoSeriousViolations(page, "product-sheet");
});

/** Puts the menu's first dish into the cart. */
async function fillCart(page: Page) {
  await gotoHydrated(page, await menuUrl(page));
  const add = page
    .locator('[data-testid="menu-add"]:not([aria-haspopup])')
    .first();
  // cards hydrate when they come close to the viewport
  await add.scrollIntoViewIfNeeded();
  const cart = page.getByRole("button", { name: /^Warenkorb, / }).first();
  await expect(async () => {
    await add.click();
    await expect(cart).not.toHaveAccessibleName("Warenkorb, 0 Artikel", {
      timeout: 3000,
    });
  }).toPass({ timeout: 20000 });
  return cart;
}

test("cart and checkout", async ({ page }) => {
  const cart = await fillCart(page);
  await cart.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expectNoSeriousViolations(page, "cart");

  await gotoHydrated(page, "/bestellung/kasse");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Kasse");
  await expect(page.getByText("Ihr Warenkorb ist noch leer.")).toBeHidden();
  await expectNoSeriousViolations(page, "checkout");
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

/**
 * The checkout of a guest while delivery areas are in effect, whatever the
 * backend has: the page loads configuration, orderer and cart live.
 */
async function mockDeliveryAreas(
  page: Page,
  minimum: object | null,
  { refused = true } = {},
) {
  const area = {
    id: "town",
    name: "Stadtgebiet",
    minimumOrderValue: eur(90000),
    deliveryFee: eur(250),
  };
  const amend = (url: RegExp, change: (json: object) => object) =>
    page.route(url, async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const response = await route.fetch();
      await route.fulfill({ response, json: change(await response.json()) });
    });
  await amend(/\/api\/shop\/config/, (config) => ({
    ...config,
    deliveryAreas: [area],
  }));
  await amend(/\/api\/checkout\/orderer$/, () => ({
    orderer: {
      customer: {
        id: "c-1",
        guest: true,
        email: "max@example.com",
        firstName: "Max",
        lastName: "Muster",
      },
      billingAddress: address,
      deliveryAddress: address,
    },
  }));
  await page.route(/\/api\/checkout\/delivery-area$/, (route) =>
    route.fulfill({ json: { area: minimum && area } }),
  );
  await amend(/\/api\/cart$/, (cart) => ({
    ...cart,
    deliveredTo: {
      customerId: "c-1",
      postalCode: address.postalCode,
      city: address.city,
    },
    messages: !refused
      ? []
      : [
          {
            code: minimum ? "minimum_order_value" : "delivery_area_outside",
            severity: "error",
            text: "",
            subjectId: null,
            delivery: { postalCode: "12345", city: "Musterstadt", minimum },
          },
        ],
  }));
}

test("checkout of an order that cannot be delivered", async ({ page }) => {
  await fillCart(page);
  for (const [name, minimum, text] of [
    ["outside", null, /Wir liefern leider nicht nach 12345 Musterstadt/],
    [
      "minimum",
      { areaName: "Stadtgebiet", value: eur(90000), missing: eur(89000) },
      /Es fehlen noch/,
    ],
  ] as const) {
    await mockDeliveryAreas(page, minimum);
    await gotoHydrated(page, "/bestellung/kasse");
    const details = page.getByRole("region", { name: /Ihre Angaben/ });
    await expect(details.getByText(text)).toBeVisible();
    await expect(
      page.getByRole("status").filter({ hasText: text }),
    ).toBeVisible();
    await expectNoSeriousViolations(page, `delivery-area-${name}`);
    await expectLabelInside(
      page,
      page.getByRole("button", { name: /nicht möglich|Mindestbestellwert/ }),
    );
    await page.unrouteAll({ behavior: "wait" });
  }
});

test("the answer about a served address moves nothing", async ({ page }) => {
  await fillCart(page);
  await mockDeliveryAreas(page, {}, { refused: false });
  let answer = () => {};
  const answered = new Promise<void>((resolve) => (answer = resolve));
  await page.route(/\/api\/checkout\/delivery-area$/, async (route) => {
    await answered;
    await route.fallback();
  });
  // no wait for a quiet network: the area is still open
  await page.goto("/bestellung/kasse");
  const details = page.getByRole("region", { name: /Ihre Angaben/ });
  await expect(details.getByText("Liefergebiet wird geprüft")).toBeVisible();
  const before = (await details.boundingBox())?.height;
  answer();
  await expect(details.getByText(/Liefergebiet Stadtgebiet/)).toBeVisible();
  expect((await details.boundingBox())?.height).toBe(before);
  // the test must not end while a mocked request is running
  await page.unrouteAll({ behavior: "wait" });
});

async function mockOrder(page: Page) {
  await page.route(`**/api/orders/${ORDER_ID}`, (route) =>
    route.fulfill({ json: sampleOrder }),
  );
}

test("order confirmation", async ({ page }) => {
  await mockOrder(page);
  await gotoHydrated(page, `/bestellung/${ORDER_ID}/erfolg`);
  await expect(page.getByText("Ihre Bestellnummer ist 10042")).toBeVisible();
  await expectNoSeriousViolations(page, "order-confirmation");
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
  await expectNoSeriousViolations(page, "search");

  // the contact page exists only with the contact form feature
  const contact = await page.goto("/kontakt");
  if (contact?.ok()) {
    await gotoHydrated(page, "/kontakt");
    await page.getByRole("button", { name: "Nachricht senden" }).click();
    await expect(
      page.getByText("Bitte geben Sie einen Betreff an."),
    ).toBeVisible();
    await expectNoSeriousViolations(page, "contact");
  }

  await gotoHydrated(page, "/merkliste");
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
