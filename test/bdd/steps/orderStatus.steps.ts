import { expect, type Page, type Request } from "@playwright/test";
import { Then, When } from "./fixtures";
import {
  addFromSheet,
  escape,
  openDish,
  SCREENS,
  waitForHydration,
} from "../support/storefront";

/** What the steps count on the page that is kept open. */
type Watched = { asked: () => number; since: number };
const watched = new WeakMap<Page, Watched>();

const isStateRead = (request: Request) =>
  request.method() === "GET" && /\/api\/orders\/[^/]+$/.test(request.url());

const askedSince = (page: Page) => {
  const { asked, since } = watched.get(page)!;
  return asked() - since;
};
/** Counts from here on. */
const countAnew = (page: Page) => {
  const entry = watched.get(page)!;
  entry.since = entry.asked();
};

const state = (page: Page) => page.getByRole("main").getByRole("status");

/** Below everything that could move it. */
const homeLink = (page: Page) =>
  page.getByRole("link", { name: "Zur Startseite", exact: true });

/** From the confirmation: opens it again, or the order's own page. */
async function openPage(page: Page, kind: string) {
  const path = new URL(page.url()).pathname;
  await page.goto(kind === "order" ? path.replace(/\/erfolg\/?$/, "") : path);
  await expect(state(page)).toContainText("Erhalten");
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: kind === "order" ? /^\d+$/ : /^Vielen Dank für Ihre Bestellung$/,
    }),
  ).toBeVisible();
}

/** A phone; the order arrives long after the page has been painted. */
async function onSlowPhone(page: Page) {
  await page.setViewportSize(SCREENS.phone);
  await page.route("**/api/orders/*", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    await route.continue();
  });
}

When(
  "I open the cancelled order's confirmation on a phone with a slow connection",
  async ({ page }) => {
    await onSlowPhone(page);
    await page.reload();
    await expect(state(page)).toContainText("Storniert");
    await page.waitForTimeout(500);
  },
);

When(
  /^I open the (confirmation|order) page on a phone with a slow connection$/,
  async ({ page }, kind: string) => {
    await onSlowPhone(page);
    await openPage(page, kind);
    await page.waitForTimeout(500);
  },
);

When(/^I keep the (confirmation|order) page open$/, async ({ page }, kind) => {
  let asked = 0;
  page.on("request", (request) => {
    if (isStateRead(request)) asked++;
  });
  watched.set(page, { asked: () => asked, since: 0 });
  // the page's clock can be wound on from here
  await page.clock.install();
  await openPage(page, kind!);
  await waitForHydration(page);
  // a guest may have the focus anywhere: it must stay there
  await homeLink(page).focus();
  await page.evaluate(() => {
    const seen = { told: 0, shift: 0 };
    Object.assign(window, { seen });
    const region = document.querySelector('main [role="status"]')!;
    new MutationObserver(() => seen.told++).observe(region, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        seen.shift += (entry as PerformanceEntry & { value: number }).value;
      }
    }).observe({ type: "layout-shift" });
  });
  countAnew(page);
});

/** Winds the page's clock on, 5 s at a time, answers in between. */
async function wind(page: Page, seconds: number) {
  for (let passed = 0; passed < seconds; passed += 5) {
    await page.clock.runFor(5_000);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(50);
  }
}

When("half a minute passes", ({ page }) => wind(page, 30));
When("a minute passes", ({ page }) => wind(page, 60));
When("two minutes pass", ({ page }) => wind(page, 120));

When(
  "the restaurant takes my order into the kitchen",
  async ({ backend, world }) => {
    await backend.setOrderStatus(world.email, "in_progress");
  },
);
When("the restaurant completes my order", async ({ backend, world }) => {
  await backend.setOrderStatus(world.email, "completed");
});
When("the restaurant cancels my order", async ({ backend, world }) => {
  await backend.setOrderStatus(world.email, "cancelled");
});

Then("my order is {string}", async ({ page }, title: string) => {
  await expect(state(page)).toHaveCount(1);
  await expect(state(page)).toHaveText(new RegExp(`^\\s*${escape(title)}`));
  await expect(state(page)).toBeVisible();
});

Then("the page tells me my wished time", async ({ page, world }) => {
  await expect(
    page
      .getByRole("region", { name: "Stand Ihrer Bestellung" })
      .getByText(`Wunschlieferzeit: ${world.wishedTime} Uhr`),
  ).toBeVisible();
});

Then("the page tells me my wished pickup time", async ({ page, world }) => {
  await expect(
    page
      .getByRole("region", { name: "Stand Ihrer Bestellung" })
      .getByText(`Wunschabholzeit: ${world.wishedTime} Uhr`),
  ).toBeVisible();
});

Then("I am asked to call the restaurant", async ({ page }) => {
  await expect(state(page)).toContainText("Bitte rufen Sie uns an.");
});

Then("the page no longer thanks me", async ({ page }) => {
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Ihre Bestellung ist storniert",
      exact: true,
    }),
  ).toBeVisible();
});

Then("I was told so once, and nothing moved", async ({ page }) => {
  // the title and the text change in one go, for one announcement
  const seen = await page.evaluate(() => {
    const { seen } = window as unknown as {
      seen: { told: number; shift: number };
    };
    const now = { ...seen };
    seen.told = 0;
    return now;
  });
  expect(seen).toEqual({ told: 1, shift: 0 });
  await expect(homeLink(page)).toBeFocused();
});

Then("the page asks no more", async ({ page }) => {
  countAnew(page);
  await wind(page, 120);
  expect(askedSince(page), "requests").toBe(0);
});

Then("the page has asked at most every 15 seconds", async ({ page }) => {
  // 120 s, and often enough to show a change within half a minute
  expect(askedSince(page), "requests").toBeLessThanOrEqual(8);
  expect(askedSince(page), "requests").toBeGreaterThanOrEqual(6);
});

/** Headless browsers never hide a page: the page is told it is hidden. */
const setVisibility = (page: Page, visibility: "hidden" | "visible") =>
  page.evaluate((value) => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => value,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  }, visibility);

When("I look at another tab", async ({ page }) => {
  await setVisibility(page, "hidden");
  countAnew(page);
});

When("I come back to the page", async ({ page }) => {
  countAnew(page);
  await setVisibility(page, "visible");
});

Then("the page has not asked meanwhile", async ({ page }) => {
  expect(askedSince(page), "requests").toBe(0);
});

When("the state of my order cannot be read", async ({ page }) => {
  await page.route("**/api/orders/*", (route) => route.abort());
  countAnew(page);
});

When("the state of my order can be read again", async ({ page }) => {
  await page.unroute("**/api/orders/*");
});

Then("the page has asked less often", async ({ page }) => {
  // within 120 s: the usual pace would be eight
  expect(askedSince(page), "requests").toBeGreaterThanOrEqual(2);
  expect(askedSince(page), "requests").toBeLessThanOrEqual(3);
});

const otherTabs = new WeakMap<Page, Page>();

When(
  "I add a {string} to the cart in another tab",
  async ({ page }, name: string) => {
    const other = await page.context().newPage();
    otherTabs.set(page, other);
    await addFromSheet(other, await openDish(other, name));
  },
);

Then(
  "the cart in the other tab holds {int} dish",
  async ({ page }, count: number) => {
    const other = otherTabs.get(page)!;
    await other.reload();
    await waitForHydration(other);
    await expect(
      other.getByRole("banner").getByRole("button", {
        name: new RegExp(`^Warenkorb, ${count} `),
      }),
    ).toBeVisible();
  },
);

Then("my order is still one order", async ({ backend, world }) => {
  expect(await backend.ordersBy(world.email)).toHaveLength(1);
});

When("my session ends", async ({ page }) => {
  await page.context().clearCookies();
  countAnew(page);
});

Then("the page has asked once since then", async ({ page }) => {
  expect(askedSince(page), "requests").toBe(1);
});

/** The order's own page, from its confirmation. */
const orderPageOf = (page: Page) =>
  new URL(page.url()).pathname.replace(/\/erfolg\/?$/, "");

const orderPages = new WeakMap<Page, string>();

When(
  "I do not visit the shop for more than a day",
  async ({ page, backend }) => {
    orderPages.set(page, orderPageOf(page));
    // no tab is open that asks for the order meanwhile
    await page.goto("about:blank");
    // longer than any backend remembers a visitor
    await backend.letDaysPass(31);
  },
);

When("I open the page of my order", async ({ page }) => {
  await page.goto(orderPages.get(page)!);
});

/** The page says that it could not load the order, and shows nothing of it. */
async function expectClosed(page: Page, path: string, email: string) {
  await page.goto(path);
  const main = page.getByRole("main");
  await expect(
    main.getByText("Die Bestellung konnte nicht geladen werden."),
  ).toBeVisible();
  await expect(main).not.toContainText(email);
  const answer = await page.request.get(path.replace(/.*\//, "/api/orders/"));
  expect(answer.status()).toBe(404);
}

Then(
  "another browser cannot open the page of my order",
  async ({ page, browser, world, baseURL }) => {
    const context = await browser.newContext({ baseURL });
    try {
      const path = orderPageOf(page);
      await expectClosed(await context.newPage(), path, world.email);
    } finally {
      await context.close();
    }
  },
);

When("I log out as a guest", async ({ page }) => {
  // only the phone's menu offers it to a guest
  await page.setViewportSize(SCREENS.phone);
  await waitForHydration(page);
  await page
    .getByRole("banner")
    .getByRole("button", { name: "Menü öffnen", exact: true })
    .click();
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/account/logout")),
    page
      .getByRole("dialog")
      .getByRole("button", { name: "Abmelden", exact: true })
      .click(),
  ]);
});

const HIDE = "Auf diesem Gerät nicht mehr anzeigen";
const HIDDEN = "Ihre Bestellung wird auf diesem Gerät nicht mehr angezeigt.";

Then("the page does not offer to hide my order", async ({ page }) => {
  // the page has loaded: the order is there
  await expect(
    page.getByRole("region", { name: "Ihre Bestellung", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: HIDE })).toHaveCount(0);
});

When("I hide my order on this device with the keyboard", async ({ page }) => {
  orderPages.set(page, orderPageOf(page));
  await waitForHydration(page);
  await page.getByRole("button", { name: HIDE, exact: true }).focus();
  await page.keyboard.press("Enter");
});

Then(
  "I am told that my order is no longer shown here",
  async ({ page, world }) => {
    const told = page.getByRole("main").getByRole("status");
    await expect(told).toContainText(HIDDEN);
    // read out, and the keyboard goes on from here
    await expect(told).toBeFocused();
    await expect(page.getByRole("main")).not.toContainText(world.email);
    await expect(
      page.getByRole("region", { name: "Stand Ihrer Bestellung" }),
    ).toHaveCount(0);
  },
);

Then("I can no longer open the page of my order", async ({ page, world }) => {
  await expectClosed(page, orderPageOf(page), world.email);
});
