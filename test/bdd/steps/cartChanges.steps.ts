import { expect, type Locator, type Page } from "@playwright/test";
import type { DataTable } from "playwright-bdd";
import { Given, Then, When } from "./fixtures";
import {
  logIn,
  cartWritten,
  openCart,
  orderCard,
  SCREENS,
  waitForHydration,
} from "../support/storefront";

/** What the shop changed in the cart by itself (#660), as it is read out. */
const changes = (scope: Locator) =>
  scope
    .getByRole("status")
    .filter({ hasText: "Ihr Warenkorb hat sich geändert" });
const readButtons = (scope: Locator) =>
  scope.getByRole("button", { name: "Verstanden", exact: true });
/** Read out once: with the cart, or under the order button after a press. */
async function expectInCheckout(page: Page, text: string) {
  const main = page.getByRole("main");
  await expect(
    main.getByRole("status").or(main.getByRole("alert")).filter({
      hasText: text,
    }),
  ).toHaveCount(1);
}

const isGone = (name: string) => `„${name}“ ist leider nicht mehr verfügbar`;
const isNow = (name: string, quantity: number) =>
  `„${name}“: Die Menge ist jetzt ${quantity}`;

When("{string} sells out", async ({ backend }, name: string) => {
  await backend.setStock(name, 0);
});

When(
  "only {int} {string} is left",
  async ({ backend }, left: number, name: string) => {
    await backend.setStock(name, left);
  },
);

When(
  "only {int} {string} is left, once my order is on its way",
  async ({ page, backend }, left: number, name: string) => {
    await page.route(
      "**/api/checkout/orders",
      async (route) => {
        await backend.setStock(name, left);
        await route.continue();
      },
      { times: 1 },
    );
  },
);

/** Like a tab whose page asks for something else than the cart. */
When("another request of mine reaches the backend first", async ({ page }) => {
  await Promise.all([
    page.request.get("/api/checkout/selection"),
    page.request.get("/api/checkout/orderer"),
  ]);
});

When("I load the page again", async ({ page }) => {
  await page.reload();
  await waitForHydration(page);
});

type Lines = { lines: { id: string; name: string; quantity: number }[] };

When("another tab adds one more {string}", async ({ page }, name: string) => {
  const cart: Lines = await (await page.request.get("/api/cart")).json();
  const line = cart.lines.find((entry) => entry.name === name)!;
  const changed = await page.request.patch(`/api/cart/lines/${line.id}`, {
    headers: { origin: new URL(page.url()).origin },
    data: { quantity: line.quantity + 1 },
  });
  expect(changed.ok()).toBe(true);
});

When("another tab removes everything", async ({ page }) => {
  const cart: Lines = await (await page.request.get("/api/cart")).json();
  for (const { id } of cart.lines) {
    const removed = await page.request.delete(`/api/cart/lines/${id}`, {
      headers: { origin: new URL(page.url()).origin },
    });
    expect(removed.ok()).toBe(true);
  }
});

Then(
  "my cart says that {string} is no longer available",
  async ({ page }, name: string) => {
    await expect(changes(await openCart(page))).toContainText(isGone(name));
  },
);

Then(
  "my cart says that {string} is now {int}",
  async ({ page }, name: string, quantity: number) => {
    const told = changes(await openCart(page));
    await expect(told).toContainText(isNow(name, quantity));
    // once
    await expect(told.getByText(isNow(name, quantity))).toHaveCount(1);
  },
);

Then(
  "my cart says that {string} costs {string}",
  async ({ page }, name: string, price: string) => {
    await expect(changes(await openCart(page))).toContainText(
      `„${name}“ kostet jetzt ${price}`,
    );
  },
);

When("I confirm that I have read it", async ({ page }) => {
  const cart = await openCart(page);
  await cart.getByRole("button", { name: "Verstanden" }).press("Enter");
  // the focus is still in the cart, not at the top of the page
  await expect
    .poll(() =>
      cart.evaluate((sheet) => sheet.contains(document.activeElement)),
    )
    .toBe(true);
});

/** The dishes and what is told of the gone ones, as they stand. */
Then("my cart shows from top to bottom", async ({ page }, table: DataTable) => {
  const cart = await openCart(page);
  await expect(
    cart
      .getByRole("heading", { level: 3 })
      // not what is only read out
      .or(
        cart.locator('p:not([role="status"] p)').filter({ hasText: /^\s*„/ }),
      ),
  ).toHaveText(table.raw().map(([row]) => row!));
});

When(
  "I read the first message of my cart with the keyboard",
  async ({ page }) => {
    await readButtons(await openCart(page))
      .first()
      .press("Enter");
  },
);

When("I press Enter twice", async ({ page }) => {
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
});

Then(
  "the message about {string} has the focus",
  async ({ page }, name: string) => {
    const read = readButtons(await openCart(page)).and(page.locator(":focus"));
    await expect(read).toHaveAccessibleDescription(`${isGone(name)}.`);
  },
);

Then("the name of {string} has the focus", async ({ page }, name: string) => {
  await expect(
    (await openCart(page)).getByRole("heading", { name, exact: true }),
  ).toBeFocused();
});

Then("my cart says nothing about a change", async ({ page }) => {
  await page.waitForLoadState("networkidle");
  const cart = await openCart(page);
  await expect(changes(cart)).toHaveCount(0);
  await expect(readButtons(cart)).toHaveCount(0);
});

Then(
  "the checkout says that {string} is no longer available",
  async ({ page }, name: string) => {
    await expectInCheckout(page, isGone(name));
  },
);

Then(
  "the checkout says that {string} is no longer available for {string}",
  async ({ page }, extra: string, dish: string) => {
    await expectInCheckout(page, isGone(extra));
    await expectInCheckout(page, `„${dish}“ bleibt`);
  },
);

Then(
  "the checkout says that {string} is now {int}",
  async ({ page }, name: string, quantity: number) => {
    await expectInCheckout(page, isNow(name, quantity));
  },
);

Then("I am told that my cart has changed", async ({ page }) => {
  await expect(
    orderCard(page)
      .getByRole("alert")
      .filter({ hasText: "Ihre Bestellung wurde noch nicht aufgegeben" })
      .filter({ hasText: "Bitte prüfen Sie Ihren Warenkorb" }),
  ).toBeVisible({ timeout: 15_000 });
});

declare global {
  interface Window {
    shiftSincePress?: number;
    shiftObserver?: PerformanceObserver;
  }
}

type ButtonPlace = "top" | "bottom";

const orderButton = (page: Page) =>
  orderCard(page).getByRole("button", {
    name: "Zahlungspflichtig bestellen",
    exact: true,
  });

/**
 * What a shift counts depends on how much of the page below is on the
 * screen: the most with the button right below the header.
 */
const scrollTo = (button: Locator, place: ButtonPlace) =>
  button.evaluate((element, place) => {
    const { top, bottom } = element.getBoundingClientRect();
    const header = document.querySelector("header")!.getBoundingClientRect();
    window.scrollBy({
      top: place === "top" ? top - header.bottom - 8 : bottom - innerHeight + 8,
      behavior: "instant",
    });
  }, place);

/** Presses, with every answer about the cart late, and measures from there. */
async function pressSlowly(page: Page, button: Locator, place?: ButtonPlace) {
  await button.scrollIntoViewIfNeeded();
  if (place) await scrollTo(button, place);
  await expect(button).toBeEnabled();
  await page.waitForTimeout(600);
  await page.evaluate(() => {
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
  // slower than the half second in which a shift counts as the guest's own
  await page.route("**/api/cart**", async (route) => {
    await page.waitForTimeout(900);
    await route.continue();
  });
  await button.click();
}

When("I place the order on a slow connection", async ({ page }) => {
  await pressSlowly(page, orderButton(page));
});

When(
  "I place the order at the {word} of the screen on a slow connection",
  async ({ page }, place: ButtonPlace) => {
    await pressSlowly(page, orderButton(page), place);
  },
);

/** The whole message, without scrolling and with nothing over it. */
Then("I see the answer to my order below the button", async ({ page }) => {
  const answer = orderCard(page).getByRole("alert");
  await expect(answer).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => isInSight(answer)).toBe(true);
  const button = await orderButton(page).boundingBox();
  const message = await answer.boundingBox();
  expect(message!.y).toBeGreaterThan(button!.y + button!.height);
});

When("I go on with the keyboard to the footer", async ({ page }) => {
  const focused = page.getByRole("contentinfo").locator(":focus");
  for (let tabs = 0; tabs < 100 && !(await focused.count()); tabs++) {
    await page.keyboard.press("Tab");
  }
  await expect(focused).toHaveCount(1);
});

Then("nothing covers the link with the focus", async ({ page }) => {
  await expect.poll(() => isInSight(page.locator("a:focus"))).toBe(true);
});

// for the mutant of the step above
When("a notice covers the page", async ({ page }) => {
  await page.evaluate(() => {
    const notice = document.createElement("div");
    notice.style.cssText = "position: fixed; inset: 0; z-index: 99";
    document.body.append(notice);
  });
});

When("I scroll back to the top of the page", async ({ page }) => {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
});

When(
  "I press for one more {string} on a slow connection",
  async ({ page }, name: string) => {
    await Promise.all([
      cartWritten(page),
      pressSlowly(
        page,
        orderCard(page).getByRole("button", { name: `${name}, eine mehr` }),
      ),
    ]);
  },
);

When("I open my cart on a phone", async ({ page }) => {
  await page.setViewportSize(SCREENS.phone);
  await openCart(page);
  await page.waitForLoadState("networkidle");
});

When(
  "I press for one more {string} in the open cart on a slow connection",
  async ({ page }, name: string) => {
    const cart = page.getByRole("dialog", { name: "Ihre Bestellung" });
    await Promise.all([
      cartWritten(page),
      pressSlowly(
        page,
        cart.getByRole("button", { name: `${name}, eine mehr` }),
      ),
    ]);
  },
);

/** Whether nothing lies over it, and it is on the screen as a whole. */
const isInSight = (element: Locator) =>
  element.evaluate((shown) => {
    const { left, right, top, bottom } = shown.getBoundingClientRect();
    return [top + 4, (top + bottom) / 2, bottom - 4].every((y) =>
      [left + 8, (left + right) / 2, right - 8].every((x) =>
        shown.contains(document.elementFromPoint(x, y)),
      ),
    );
  });

Then(
  "I see at its place that {string} is no longer available",
  async ({ page }, name: string) => {
    const cart = page
      .getByRole("dialog", { name: "Ihre Bestellung" })
      .or(orderCard(page));
    const text = cart
      .getByRole("paragraph")
      .filter({ hasText: new RegExp(`^\\s*${isGone(name)}\\.\\s*$`) });
    await expect(text).toBeVisible({ timeout: 5_000 });
    // no scrolling before
    await expect.poll(() => isInSight(text)).toBe(true);
    await expect.poll(() => isInSight(readButtons(cart))).toBe(true);
  },
);

Then("I can confirm it there", async ({ page }) => {
  const read = readButtons(page.locator("body"));
  await read.click();
  await expect(read).toHaveCount(0);
});

Given(
  "the extra {string} costs nothing",
  async ({ backend }, extra: string) => {
    await backend.makeFree(extra);
  },
);

When(
  "I add a {string} on another device and log in there",
  async ({ page, browser, baseURL, world }, name: string) => {
    const cart: Lines = await (await page.request.get("/api/cart")).json();
    const dishId = cart.lines.find((line) => line.name === name)!.id;
    const context = await browser.newContext({ baseURL });
    try {
      const added = await context.request.post("/api/cart/lines", {
        headers: { origin: new URL(page.url()).origin },
        data: { dishId, quantity: 1 },
      });
      expect(added.ok()).toBe(true);
      await logIn(await context.newPage(), world.email, world.password);
    } finally {
      await context.close();
    }
  },
);

/** At the button: above the screen the browser would scroll along. */
When("a notice pushes the order button down", async ({ page }) => {
  await orderButton(page).evaluate((button) => {
    const notice = document.createElement("div");
    notice.style.height = "300px";
    button.before(notice);
  });
});

Then("the page did not jump since the press", async ({ page }) => {
  await page.waitForTimeout(500);
  const shift = await page.evaluate(() => window.shiftSincePress);
  expect(shift, "layout shift").toBeLessThanOrEqual(0.1);
});
