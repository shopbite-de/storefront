import { expect, test, type Page } from "@playwright/test";
import {
  cartWritten,
  dishCard,
  gotoHydrated,
  hold,
  letTimePass,
  measureShift,
  scrollTo,
  waitForHydration,
} from "../bdd/support/storefront";
import { expectLabelInside } from "../support/labelFits";
import { germanLeftovers } from "./germanLeftovers";

/**
 * The main flows of an English shop (ADR 0002): a build with
 * NUXT_SHOPBITE_LOCALE=en and the test seams, on the memory backend
 * (`pnpm test:i18n:en`, CI job `english`). It asserts English texts and
 * paths and that no page a guest reads has German left (the menu's own
 * data aside, which is the restaurant's).
 */

test.beforeEach(async ({ request }) => {
  // a fresh demo restaurant, open now (test/bdd/seam)
  const response = await request.post("/api/_test/scenario", { data: {} });
  expect(response.ok(), "a build with SHOPBITE_TEST_SEAMS=1").toBe(true);
});

async function expectEnglish(page: Page) {
  await waitForHydration(page);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  expect(await germanLeftovers(page), page.url()).toEqual([]);
}

const email = () =>
  `guest-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;

test("a guest orders a dish for pickup", async ({ page }) => {
  await gotoHydrated(page, "/");
  await expectEnglish(page);

  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Menu", exact: true })
    .click();
  await page.waitForURL(/\/Menu\/$/);
  await expectEnglish(page);

  await dishCard(page, "Spaghetti Bolognese").getByRole("link").click();
  const sheet = page.getByRole("dialog", { name: /Spaghetti Bolognese$/ });
  await expect(sheet).toBeVisible();
  await expectEnglish(page);
  await Promise.all([
    cartWritten(page),
    sheet.getByRole("button", { name: /^Add to basket/ }).click(),
  ]);
  await expect(sheet).toBeHidden();

  await page
    .getByRole("banner")
    .getByRole("button", { name: "Basket, 1 item" })
    .click();
  const basket = page.getByRole("dialog", { name: "Your order" });
  await expect(basket).toBeVisible();
  await expectEnglish(page);
  await basket.getByRole("link", { name: "Go to checkout" }).click();

  await page.waitForURL(/\/order\/checkout$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Checkout" }),
  ).toBeVisible();
  await expectEnglish(page);

  const pickup = page
    .getByRole("radiogroup", { name: "Shipping methods" })
    .getByRole("radio", { name: "Pickup" });
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/checkout/selection")),
    pickup.check(),
  ]);
  await expect(
    page
      .getByRole("region", { name: /When\?/ })
      .getByRole("textbox", { name: "Requested pickup time" }),
  ).toBeVisible();

  const details = page.getByRole("region", { name: /Your details/ });
  const guest = email();
  for (const [label, value] of [
    ["First name", "Sam"],
    ["Last name", "Sample"],
    ["Email", guest],
    ["Street and house number", "1 Sample Street"],
    ["Postcode", "12345"],
    ["Town or city", "Sampletown"],
    ["Phone", "0123456789"],
  ] as const) {
    await details
      .getByRole("textbox", { name: label, exact: true })
      .fill(value);
  }
  await details.getByRole("checkbox", { name: /privacy policy/ }).check();
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes("/api/checkout/guest") &&
        r.request().method() === "POST",
    ),
    details.getByRole("button", { name: "Save details" }).click(),
  ]);
  await expect(details.getByText(guest)).toBeVisible();
  await expectEnglish(page);

  // a code the restaurant does not know: the shop's words, not the
  // backend's text (the memory backend's is in its own language)
  await page.getByRole("textbox", { name: "Voucher code" }).fill("NOPE10");
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/cart/vouchers") &&
        r.request().method() === "POST",
    ),
    page.getByRole("button", { name: "Redeem", exact: true }).click(),
  ]);
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "This voucher code is invalid or has expired." }),
  ).toBeVisible();
  await expectEnglish(page);

  await page
    .getByRole("button", { name: "Order with obligation to pay", exact: true })
    .click();
  await page.waitForURL(/\/order\/[^/]+\/success$/, { timeout: 15_000 });
  const heading = (name: string) =>
    page.getByRole("heading", { level: 1, name, exact: true });
  await expect(heading("Thank you for your order")).toBeVisible();
  await expect(
    page.getByRole("main").getByText("Requested time"),
  ).toBeVisible();
  await expectEnglish(page);

  // the state of the order (#647), as the restaurant sets it
  const { orders } = await (await page.request.get("/api/_test/orders")).json();
  const { number } = orders.find(
    (order: { email: string }) => order.email === guest,
  );
  const state = page.getByRole("main").getByRole("status");
  await expect(state).toContainText("Received");
  await expect(
    page.getByText(/^\s*Requested pickup time: \d\d:\d\d\s*$/),
  ).toBeVisible();
  for (const [status, title] of [
    ["in_progress", "In the kitchen"],
    ["completed", "Done"],
    ["cancelled", "Cancelled"],
  ]) {
    const changed = await page.request.patch("/api/_test/orders", {
      data: { number, status },
    });
    expect(changed.ok()).toBe(true);
    await page.reload();
    await expect(state).toContainText(title!);
    await expectEnglish(page);
  }
  await expect(heading("Your order is cancelled")).toBeVisible();
});

test("a customer registers, uses the account and logs in again", async ({
  page,
}) => {
  await gotoHydrated(page, "/register");
  await expect(
    page.getByRole("heading", { level: 1, name: "Register" }),
  ).toBeVisible();
  await expectEnglish(page);

  const form = page.getByRole("main");
  const customer = email();
  const password = "a-long-password-1";
  for (const [label, value] of [
    ["First name", "Alex"],
    ["Last name", "Sample"],
    ["Email", customer],
    ["Password", password],
    ["Repeat password", password],
    ["Street and house number", "1 Sample Street"],
    ["Postcode", "12345"],
    ["Town or city", "Sampletown"],
    ["Phone", "0123456789"],
  ] as const) {
    await form.getByRole("textbox", { name: label, exact: true }).fill(value);
  }
  await form.getByRole("checkbox", { name: /privacy policy/ }).check();
  await form.getByRole("button", { name: "Save details" }).click();

  await page.waitForURL(/\/account$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Hello Alex",
  );
  await expect(page).toHaveTitle(/^My account/);
  await expectEnglish(page);

  for (const [link, path] of [
    ["Orders", /\/account\/orders$/],
    ["Profile", /\/account\/profile$/],
    ["Addresses", /\/account\/addresses$/],
    ["Overview", /\/account$/],
  ] as const) {
    await page
      .getByRole("navigation", { name: /account/i })
      .getByRole("link", { name: link, exact: true })
      .click();
    await page.waitForURL(path);
    await expectEnglish(page);
  }

  await page
    .getByRole("main")
    .getByRole("button", { name: "Log out", exact: true })
    .click();
  await page.waitForURL(/\/login$/);
  await expectEnglish(page);

  await page
    .getByRole("main")
    .getByRole("textbox", { name: "Email", exact: true })
    .fill(customer);
  await page
    .getByRole("main")
    .getByLabel("Password", { exact: true })
    .fill(password);
  await page
    .getByRole("main")
    .getByRole("button", { name: "Log in", exact: true })
    .click();
  // the login page leads home or to the account, as in German
  await expect(
    page.getByRole("banner").getByRole("link", { name: "My account" }),
  ).toBeVisible();
  await expectEnglish(page);
});

test("the shop's other pages are English at English paths", async ({
  page,
  request,
}) => {
  for (const path of [
    "/search?q=pizza",
    "/favourites",
    "/contact",
    "/forgot-password",
    // without a link first: a link's token is kept for the tab
    "/account/recover/password",
    "/account/recover/password?hash=unknown",
    "/register/confirm?em=a&hash=b",
    "/imprint",
    "/privacy",
    "/terms",
    "/delivery-and-payment",
    "/no-such-page",
  ]) {
    await gotoHydrated(page, path);
    await expectEnglish(page);
  }
  // the German paths are not the English shop's
  for (const path of ["/bestellung/kasse", "/konto", "/merkliste", "/agb"]) {
    expect((await request.get(path)).status(), path).toBe(404);
  }
  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).toContain("Disallow: /favourites");
  expect(robots).not.toContain("/merkliste");
  const llms = await (await request.get("/llms.txt")).text();
  expect(llms).toContain("## Opening hours");
  expect(llms).not.toMatch(/Öffnungszeiten|Bestellen|Kontakt/);
});

/** A guest whose details are saved, with one dish in the basket. */
async function readyToOrder(page: Page) {
  await gotoHydrated(page, "/Menu/");
  await dishCard(page, "Spaghetti Bolognese").getByRole("link").click();
  const sheet = page.getByRole("dialog", { name: /Spaghetti Bolognese$/ });
  await Promise.all([
    cartWritten(page),
    sheet.getByRole("button", { name: /^Add to basket/ }).click(),
  ]);
  const guest = await page.request.post("/api/checkout/guest", {
    headers: { origin: new URL(page.url()).origin },
    data: {
      email: email(),
      firstName: "Sam",
      lastName: "Sample",
      business: false,
      billingAddress: {
        street: "1 Sample Street",
        postalCode: "12345",
        city: "Sampletown",
        country: "DE",
        phone: "0123456789",
      },
    },
  });
  expect(guest.ok()).toBe(true);
}

const pause = async (page: Page) => {
  const paused = await page.request.patch("/api/_test/scenario", {
    data: { acceptsOrders: false },
  });
  expect(paused.ok()).toBe(true);
};
const PAUSED_BUTTON = "Not taking orders right now";

test("the order button's text stays inside the button on phones", async ({
  page,
}) => {
  await readyToOrder(page);
  await pause(page);
  await gotoHydrated(page, "/order/checkout");
  const button = page.getByRole("button", { name: PAUSED_BUTTON });
  await expect(button).toBeVisible();
  await expectLabelInside(page, button);
});

for (const width of [320, 375]) {
  test(`nothing moves when ordering is paused at ${width} px (#734)`, async ({
    page,
  }) => {
    await readyToOrder(page);
    await page.setViewportSize({ width, height: 553 });
    await gotoHydrated(page, "/order/checkout");
    const suggestions = page.getByRole("region", { name: "Goes well with it" });
    await expect(suggestions).toBeVisible();
    const height = async () => (await suggestions.boundingBox())!.height;
    const before = await height();
    const button = page.getByRole("button", {
      name: "Order with obligation to pay",
      exact: true,
    });
    await expect(button).toBeEnabled();
    const asked = await hold(page, "**/api/shop/config?fresh=1", "GET");
    await pause(page);
    await button.scrollIntoViewIfNeeded();
    await scrollTo(button, "header");
    await page.waitForTimeout(600);
    await measureShift(page);
    // the header lies over its upper part
    await button.click({ position: { x: 100, y: 45 } });
    asked.release();

    await expect(suggestions.getByText("Orders paused")).toBeVisible();
    await page.waitForTimeout(500);
    const shift = await page.evaluate(() => window.shiftSincePress);
    expect.soft(shift, "layout shift").toBeLessThanOrEqual(0.08);
    expect.soft(await height(), "the suggestions").toBe(before);
    // the whole sentence is the answer to the press
    await expect(page.getByRole("alert")).toContainText(
      "We are not taking any more orders at the moment.",
    );
    await expect(
      page.getByRole("button", { name: PAUSED_BUTTON }),
    ).toBeVisible();
  });
}

test("a guest reads that a dish sold out", async ({ page, request }) => {
  await gotoHydrated(page, "/Menu/");
  await dishCard(page, "Spaghetti Bolognese").getByRole("link").click();
  await Promise.all([
    cartWritten(page),
    page
      .getByRole("dialog", { name: /Spaghetti Bolognese$/ })
      .getByRole("button", { name: /^Add to basket/ })
      .click(),
  ]);
  const soldOut = await request.patch("/api/_test/scenario", {
    data: { stock: { "Spaghetti Bolognese": 0 } },
  });
  expect(soldOut.ok()).toBe(true);
  await gotoHydrated(page, "/order/checkout");
  const told = page
    .getByRole("main")
    .getByRole("status")
    .filter({ hasText: "Your basket has changed" });
  await expect(told).toContainText(
    "“Spaghetti Bolognese” is no longer available",
  );
  await expectEnglish(page);
  await page.getByRole("button", { name: "Got it", exact: true }).click();
  await expect(told).toHaveCount(0);
});

test("a guest chooses between lunch and dinner", async ({ page, request }) => {
  // it is about 12:41 (test/bdd/seam)
  const hours = await request.patch("/api/_test/scenario", {
    data: {
      openingHours: [
        { from: "10:00", to: "14:30" },
        { from: "17:30", to: "22:00" },
      ],
    },
  });
  expect(hours.ok()).toBe(true);
  await gotoHydrated(page, "/Menu/");
  await dishCard(page, "Spaghetti Bolognese").getByRole("link").click();
  await Promise.all([
    cartWritten(page),
    page
      .getByRole("dialog", { name: /Spaghetti Bolognese$/ })
      .getByRole("button", { name: /^Add to basket/ })
      .click(),
  ]);
  await gotoHydrated(page, "/order/checkout");
  const when = page.getByRole("region", { name: /When\?/ });
  const periods = when.getByRole("radiogroup", { name: "Period" });
  await expect(
    periods.getByRole("radio", { name: "Lunchtime today until 14:30" }),
  ).toBeChecked();
  await periods
    .getByRole("radio", { name: "This evening 17:30 to 22:00" })
    .click();
  await expect(when.getByRole("textbox")).toHaveValue("17:30");
  await expect(when).toContainText(
    "Delivery at about 17:30, a little later at busy times.",
  );
  await expect(
    page.getByText("Delivery this evening, 17:30", { exact: true }),
  ).toBeVisible();
  await expectEnglish(page);

  // after lunch, for the page
  await letTimePass(page, 3.5 * 3_600_000);
  await expect(when).toContainText(
    "We are closed at the moment. You order now and we deliver after we open, at the time you choose.",
    { timeout: 15_000 },
  );
  await expectEnglish(page);
});

test("a guest orders before the only opening of the day", async ({
  page,
  request,
}) => {
  const hours = await request.patch("/api/_test/scenario", {
    data: { openingHours: { from: "17:30", to: "22:00" } },
  });
  expect(hours.ok()).toBe(true);
  // here the pickup's sentence about the minutes is a line longer
  await page.setViewportSize({ width: 320, height: 568 });
  await gotoHydrated(page, "/Menu/");
  await dishCard(page, "Spaghetti Bolognese").getByRole("link").click();
  await Promise.all([
    cartWritten(page),
    page
      .getByRole("dialog", { name: /Spaghetti Bolognese$/ })
      .getByRole("button", { name: /^Add to basket/ })
      .click(),
  ]);
  await gotoHydrated(page, "/order/checkout");
  const when = page.getByRole("region", { name: /When\?/ });
  const line = when.getByText(/busy times/).filter({ visible: true });
  const height = async () => (await when.boundingBox())!.height;
  await expect(line).toHaveText(
    "Delivery at about 17:30, a little later at busy times.",
  );
  const before = await height();
  await page.getByRole("radio", { name: /^Pickup/ }).click();
  await expect(line).toHaveText(
    "Ready for pickup at about 17:30, a little later at busy times.",
  );
  expect(await height()).toBe(before);
  await expectEnglish(page);

  // after the opening, for the page
  await letTimePass(page, 6 * 3_600_000);
  await expect(line).toHaveText(
    "Ready for pickup in about 15 minutes, a little longer at busy times.",
    { timeout: 15_000 },
  );
  expect(await height()).toBe(before);
});

test("a restaurant that opens within the hour names no minutes", async ({
  page,
  request,
}) => {
  const hours = await request.patch("/api/_test/scenario", {
    data: {
      openingHours: [
        { from: "13:00", to: "14:30" },
        { from: "17:30", to: "22:00" },
      ],
    },
  });
  expect(hours.ok()).toBe(true);
  await page.setViewportSize({ width: 320, height: 568 });
  const named = page
    .getByText(/(in|takes) (about|approx\.) \d+ minutes|approx\. \d+ min/)
    .filter({ visible: true });
  await gotoHydrated(page, "/");
  await expect(
    page
      .getByRole("main")
      .getByText("With you at your chosen time")
      .filter({ visible: true }),
  ).toHaveCount(1);
  await expect(named).toHaveCount(0);
  await expectEnglish(page);

  await gotoHydrated(page, "/Menu/");
  await dishCard(page, "Spaghetti Bolognese").getByRole("link").click();
  await Promise.all([
    cartWritten(page),
    page
      .getByRole("dialog", { name: /Spaghetti Bolognese$/ })
      .getByRole("button", { name: /^Add to basket/ })
      .click(),
  ]);
  await gotoHydrated(page, "/order/checkout");
  const when = page.getByRole("region", { name: /When\?/ });
  const line = when.getByText(/busy times/).filter({ visible: true });
  const height = async () => (await when.boundingBox())!.height;
  await expect(line).toHaveText(/^Delivery at about 13:\d\d, a little later/);
  const before = await height();
  await page.getByRole("radio", { name: /^Pickup/ }).click();
  await expect(line).toHaveText(
    /^Ready for pickup at about 13:\d\d, a little later/,
  );
  await expect(named).toHaveCount(0);
  expect(await height()).toBe(before);
  // a typed time before the opening stays, with the reason (#708)
  await when.getByRole("textbox").fill("12:55");
  await expect(when).toContainText(
    /Too early\. From 13:\d\d at the earliest\./,
  );
  await expect(when.getByRole("textbox")).toHaveValue("12:55");
  await expect(line).toHaveCount(0);
  expect(await height()).toBe(before);
  await expectEnglish(page);
});

test("a guest orders for another day", async ({ page, request }) => {
  const asked = await request.patch("/api/_test/scenario", {
    data: { preorderDays: 3, daysOff: [0] },
  });
  expect(asked.ok()).toBe(true);
  await gotoHydrated(page, "/Menu/");
  await dishCard(page, "Spaghetti Bolognese").getByRole("link").click();
  await Promise.all([
    cartWritten(page),
    page
      .getByRole("dialog", { name: /Spaghetti Bolognese$/ })
      .getByRole("button", { name: /^Add to basket/ })
      .click(),
  ]);
  await gotoHydrated(page, "/order/checkout");
  const when = page.getByRole("region", { name: /When\?/ });
  await expect(when).toContainText(
    "We are not taking any more orders for today. Please choose another day.",
  );
  await expectEnglish(page);
  const day = when.getByRole("combobox", { name: "Day" });
  await day.selectOption({ index: 1 });
  await expect(day.locator("option:checked")).toHaveText(
    /^Tomorrow, [A-Z][a-z]+day/,
  );
  await expect(page.locator("#kasse-gewaehlte-zeit")).toHaveText(
    /^Delivery on [A-Z][a-z]+day.*, \d\d:\d\d$/,
  );
  await expectEnglish(page);
});

test("a customer orders an earlier order again", async ({ page, request }) => {
  await gotoHydrated(page, "/register");
  const form = page.getByRole("main");
  for (const [label, value] of [
    ["First name", "Alex"],
    ["Last name", "Sample"],
    ["Email", email()],
    ["Password", "a-long-password-1"],
    ["Repeat password", "a-long-password-1"],
    ["Street and house number", "1 Sample Street"],
    ["Postcode", "12345"],
    ["Town or city", "Sampletown"],
    ["Phone", "0123456789"],
  ] as const) {
    await form.getByRole("textbox", { name: label, exact: true }).fill(value);
  }
  await form.getByRole("checkbox", { name: /privacy policy/ }).check();
  await form.getByRole("button", { name: "Save details" }).click();
  await page.waitForURL(/\/account$/);

  await gotoHydrated(page, "/Menu/");
  for (const name of ["Spaghetti Bolognese", "Tiramisu"]) {
    await dishCard(page, name).getByRole("link").click();
    const sheet = page.getByRole("dialog", { name: new RegExp(`${name}$`) });
    await Promise.all([
      cartWritten(page),
      sheet.getByRole("button", { name: /^Add to basket/ }).click(),
    ]);
    await expect(sheet).toBeHidden();
  }
  await gotoHydrated(page, "/order/checkout");
  await page
    .getByRole("button", { name: "Order with obligation to pay", exact: true })
    .click();
  await page.waitForURL(/\/order\/[^/]+\/success$/, { timeout: 15_000 });

  const changed = await request.patch("/api/_test/scenario", {
    data: {
      menu: [
        { name: "Tiramisu", to: "sold out" },
        { name: "Spaghetti Bolognese", to: 9.5 },
      ],
    },
  });
  expect(changed.ok()).toBe(true);
  await gotoHydrated(page, "/account/orders");
  await expectEnglish(page);
  await form.getByRole("button", { name: /^Order again/ }).click();
  const outcome = page
    .getByRole("dialog")
    .getByRole("region", { name: "Ordered again" });
  await expect(outcome).toContainText("1 dish from order");
  await expect(outcome).toContainText("This is sold out right now.");
  await expect(outcome).toContainText(/€9\.50 instead of €9\.00/);
  await expectEnglish(page);
});
