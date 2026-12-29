import { expect, type Page } from "@playwright/test";
import { ORDER_LIMIT_MS } from "../../../app/utils/bffWrite";
import type { Backend } from "../support/backends";
import { Given, Then, When, type World } from "./fixtures";
import {
  definitionOf,
  escape,
  expectCartNotLoaded,
  expectDeliveryCosts,
  failCartLoads,
  gotoHydrated,
  orderCard,
  reads,
  waitForHydration,
  SCREENS,
} from "../support/storefront";

const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h! * 60 + m!;
};
const hhmm = (total: number) =>
  `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;

/** The restaurant's clock now ("HH:MM" in its time zone). */
async function restaurantNow(page: Page): Promise<number> {
  const config = await (
    await page.request.get("/api/shop/config?fresh=1")
  ).json();
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: config.timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date());
  return minutes(parts);
}

const timeField = (page: Page) =>
  page
    .getByRole("region", { name: /Wann\?/ })
    .getByRole("textbox", { name: /^Wunsch(liefer|abhol)zeit$/ });

/** "Frühestmöglich ab 12:57 (heute), erlaubt: 10:00 – 22:00" */
async function timeWindow(page: Page) {
  const hint = page
    .getByRole("region", { name: /Wann\?/ })
    .getByText(/^Frühestmöglich ab/);
  await expect(hint).toBeVisible();
  const text = (await hint.textContent())!;
  const [, earliest, , until] =
    /ab (\d\d:\d\d).*?(erlaubt: \d\d:\d\d – (\d\d:\d\d))?$/.exec(text)!;
  return {
    earliest: minutes(earliest!),
    until: until ? minutes(until) : undefined,
  };
}

When("I go to the checkout", async ({ page }) => {
  await gotoHydrated(page, "/bestellung/kasse");
  await expect(
    page.getByRole("heading", { level: 1, name: "Kasse" }),
  ).toBeVisible();
});

When("I go to the checkout but my cart cannot be loaded", async ({ page }) => {
  await failCartLoads(page);
  await gotoHydrated(page, "/bestellung/kasse");
});

Then("the checkout says that my cart could not be loaded", async ({ page }) => {
  await expectCartNotLoaded(page.getByRole("main"));
});

Then("there is no order button", async ({ page }) => {
  await expect(orderButton(page)).toHaveCount(0);
});

When(
  "I open the checkout on a {word} with a slow connection",
  async ({ page }, screen: keyof typeof SCREENS) => {
    await page.setViewportSize(SCREENS[screen]);
    const network = await page.context().newCDPSession(page);
    // a slow mobile connection (Lighthouse's)
    await network.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 150,
      downloadThroughput: 200_000,
      uploadThroughput: 90_000,
    });
    await page.goto("/bestellung/kasse/");
    // the last thing that loads, or the message instead of the checkout
    await expect(
      page
        .getByRole("radiogroup", { name: "Zahlungsarten" })
        .getByRole("radio")
        .or(page.getByRole("main").getByText("Ihr Warenkorb ist noch leer"))
        .first(),
    ).toBeVisible({ timeout: 15_000 });
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(500);
    await network.detach();
  },
);

// for the mutants of the steps below
When("I open the checkout but the cart does not arrive", async ({ page }) => {
  await page.route("**/api/cart", () => {});
  await page.goto("/bestellung/kasse/");
});

When("a large notice shows up late", async ({ page }) => {
  await page.evaluate(() => {
    const notice = document.createElement("p");
    notice.style.fontSize = "80px";
    notice.textContent = "Heute bleibt die Küche etwas länger offen";
    document.querySelector("main")!.prepend(notice);
  });
  await page.waitForTimeout(500);
});

When("a notice pushes the page down", async ({ page }) => {
  await page.evaluate(() => {
    const notice = document.createElement("div");
    notice.style.height = "300px";
    document.body.prepend(notice);
  });
  await page.waitForTimeout(500);
});

Then("the page did not jump while it loaded", async ({ page }) => {
  const shift = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let sum = 0;
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            sum += (entry as PerformanceEntry & { value: number }).value;
          }
        }).observe({ type: "layout-shift", buffered: true });
        setTimeout(() => resolve(sum), 200);
      }),
  );
  // the limit of a good cumulative layout shift
  expect(shift, "layout shift").toBeLessThanOrEqual(0.1);
});

Then("I am told that my cart is loading", async ({ page }) => {
  await expect(
    page.getByRole("main").getByText("wir laden Ihren Warenkorb"),
  ).toBeVisible();
});

Then("the restaurant's opening hours come back below", async ({ page }) => {
  const hours = page
    .getByRole("contentinfo")
    .getByRole("heading", { name: "Öffnungszeiten" });
  await expect(hours).toBeVisible({ timeout: 12_000 });
});

/** No later text or picture is larger than what the first paint shows. */
Then("its largest content was there at once", async ({ page }) => {
  const { first, largest } = await page.evaluate(
    () =>
      new Promise<{ first: number; largest: number }>((resolve) => {
        let largest = Infinity;
        new PerformanceObserver((list) => {
          largest = list.getEntries().at(-1)!.startTime;
        }).observe({ type: "largest-contentful-paint", buffered: true });
        const [first] = performance.getEntriesByName("first-contentful-paint");
        setTimeout(() => resolve({ first: first!.startTime, largest }), 200);
      }),
  );
  expect(largest - first, "largest after first paint").toBeLessThan(100);
});

Then("I see the restaurant's opening hours below", async ({ page }) => {
  await expect(
    page
      .getByRole("contentinfo")
      .getByRole("heading", { name: "Öffnungszeiten" }),
  ).toBeVisible();
});

/** "2,50 €" as 2.5. */
const amountOf = (costs: string) => Number(costs.replace(/[^\d]/g, "")) / 100;

Given("a delivery costs {string}", async ({ backend }, costs: string) => {
  await backend.setDeliveryCosts(amountOf(costs));
});

Given("I can pay in two ways", async ({ backend }) => {
  await backend.offerTwoPayments();
});

Given("cash is taken for a pickup only", async ({ backend }) => {
  await backend.takeCashForPickupOnly();
});

Given(
  "a delivery goes to the postal code {string} only",
  async ({ backend }, postalCode: string) => {
    await backend.deliverOnlyTo(postalCode);
  },
);

Given(
  "cash is taken in the postal code {string} only",
  async ({ backend }, postalCode: string) => {
    await backend.takeCashOnlyIn(postalCode);
  },
);

async function chooseMethod(page: Page, method: string) {
  const radio = page
    .getByRole("radiogroup", { name: "Versandarten" })
    .getByRole("radio", { name: method });
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes("/api/checkout/selection") &&
        r.request().method() === "POST",
    ),
    radio.check(),
  ]);
  await expect(radio).toBeChecked();
}

When("I choose {string}", async ({ page }, method: string) => {
  await chooseMethod(page, method);
});

When(
  "I choose {string} but the new cart does not arrive",
  async ({ page }, method: string) => {
    // the browser asks a second time for a load that failed
    let failed = 0;
    await page.route("**/api/cart", async (route) => {
      await route.abort();
      failed++;
    });
    await chooseMethod(page, method);
    await expect.poll(() => failed).toBe(2);
    await page.unroute("**/api/cart");
  },
);

When(
  "I choose {string} but the new payment methods do not arrive",
  async ({ page }, method: string) => {
    const failed = page.waitForEvent("requestfailed", (request) =>
      request.url().includes("/api/checkout/payment-methods"),
    );
    await page.route("**/api/checkout/payment-methods", (route) =>
      route.abort(),
    );
    await chooseMethod(page, method);
    await failed;
  },
);

const SELECTION = "**/api/checkout/selection";

const methodRadio = (page: Page, method: string) =>
  page
    .getByRole("radiogroup", { name: "Versandarten" })
    .getByRole("radio", { name: method });

When(
  "I choose {string} but it is not saved",
  async ({ page }, method: string) => {
    await page.route(SELECTION, (route) =>
      route.request().method() === "POST" ? route.abort() : route.continue(),
    );
    const failed = page.waitForEvent("requestfailed", (request) =>
      request.url().includes("/api/checkout/selection"),
    );
    await methodRadio(page, method).click();
    await failed;
    await page.unroute(SELECTION);
  },
);

/** `act` on a throttled network, until every save and the cart after it. */
async function onSlowConnection(page: Page, act: () => Promise<void>) {
  const network = await page.context().newCDPSession(page);
  await network.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 400,
    downloadThroughput: 50_000,
    uploadThroughput: 50_000,
  });
  await act();
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(1_500);
  await page.waitForLoadState("networkidle");
  await network.detach();
}

When(
  "I choose {string} and at once {string} on a slow connection",
  async ({ page }, first: string, last: string) => {
    await onSlowConnection(page, async () => {
      await methodRadio(page, first).click();
      await methodRadio(page, last).click();
    });
  },
);

const paymentRadio = (page: Page, method: string) =>
  page
    .getByRole("radiogroup", { name: "Zahlungsarten" })
    .getByRole("radio", { name: method });

When("I choose to pay by {string}", async ({ page }, method: string) => {
  await paymentRadio(page, method).click();
  await page.waitForLoadState("networkidle");
  await expect(paymentRadio(page, method)).toBeChecked();
});

When(
  "I choose to pay by {string}, {string} and {string} in a row on a slow connection",
  async ({ page }, first: string, second: string, last: string) => {
    await onSlowConnection(page, async () => {
      for (const method of [first, second, last]) {
        await paymentRadio(page, method).click();
      }
    });
    await expect(paymentRadio(page, last)).toBeChecked();
  },
);

Then(
  "the checkout offers to pay by {string}",
  async ({ page }, methods: string) => {
    const offered = page
      .getByRole("radiogroup", { name: "Zahlungsarten" })
      .getByRole("radio", { disabled: false });
    await expect(offered).toHaveText(
      methods.split(", ").map((name) => new RegExp(`^\\s*${escape(name)}`)),
    );
  },
);

const replacedPayment = (page: Page) =>
  orderCard(page)
    .getByRole("status")
    .filter({ hasText: "Zahlungsart geändert" });

Then(
  "I am told that {string} replaced {string}",
  async ({ page }, now: string, before: string) => {
    await expect(replacedPayment(page)).toHaveText(
      `Zahlungsart geändert: ${now} statt ${before}`,
    );
    await expect(replacedPayment(page)).toBeVisible();
    // the first screen of a phone ends before the order card
    await expect(
      page
        .getByRole("region", { name: /Lieferung oder Abholung/ })
        .getByText(`Zahlungsart geändert: ${now} statt ${before}`),
    ).toBeVisible();
  },
);

Then("I am told of no other payment method", async ({ page }) => {
  await expect(replacedPayment(page)).toHaveCount(0);
});

Then("{string} is chosen to pay", async ({ page }, method: string) => {
  await expect(paymentRadio(page, method)).toBeChecked();
});

Then("I am told my payment method cannot be used", async ({ page }) => {
  await expect(
    orderCard(page).getByRole("button", {
      name: "Aktuell ist keine Zahlart verfügbar",
    }),
  ).toBeDisabled();
});

When(
  "I choose {string} and place the order while the connection is dead",
  async ({ page }, method: string) => {
    // a request that is never answered and never fails
    await page.route(SELECTION, (route) =>
      route.request().method() === "POST" ? undefined : route.continue(),
    );
    await page.clock.install();
    const sent = page.waitForRequest(
      (request) =>
        request.url().includes("/api/checkout/selection") &&
        request.method() === "POST",
    );
    await methodRadio(page, method).click();
    await sent;
    const asked = page.waitForRequest(/\/api\/shop\/config\?fresh=1/);
    await orderButton(page).click();
    await expect(orderButton(page)).toBeDisabled();
    // the button's own question is answered: only the save is missing (a
    // step of the clock would end the question's limit too)
    await (await asked).response();
    await page.waitForTimeout(200);
    await page.clock.fastForward(31_000);
    await expect(orderButton(page)).toBeEnabled();
    await page.unroute(SELECTION);
  },
);

/** Another tab's payment method takes the visitor's turn on the server. */
async function holdTheTurn(page: Page, backend: Backend) {
  await backend.holdPaymentMethod(true);
  const other = page.request.post("/api/checkout/selection", {
    headers: { origin: new URL(page.url()).origin },
    data: { paymentMethodId: "cash" },
  });
  await expect.poll(() => backend.heldPaymentMethods()).toBe(1);
  return { other };
}

When(
  "I choose {string} and reload the page before it is saved",
  async ({ page, backend }, method: string) => {
    const { other } = await holdTheTurn(page, backend);
    other.catch(() => {});
    const sent = page.waitForRequest(
      (request) =>
        request.url().includes("/api/checkout/selection") &&
        request.method() === "POST",
    );
    await methodRadio(page, method).click();
    await sent;
    await page.waitForTimeout(300);
    await page.reload({ waitUntil: "networkidle" });
  },
);

When("my change is saved", async ({ page, backend }) => {
  await backend.holdPaymentMethod(false);
  const saved = await page.request.get("/api/checkout/selection?settled=1");
  expect(saved.ok()).toBe(true);
});

// the choice waits behind the other tab's request
When(
  "I choose {string} while another request of mine holds it up for too long",
  async ({ page, backend }, method: string) => {
    const { other } = await holdTheTurn(page, backend);
    await page.clock.install();
    const selection = (kind: string) =>
      page.waitForRequest(
        (sent) =>
          sent.url().includes("/api/checkout/selection") &&
          sent.method() === kind,
      );
    const sent = selection("POST");
    await methodRadio(page, method).click();
    await sent;
    await page.waitForTimeout(300);
    const readAgain = selection("GET");
    await page.clock.fastForward(31_000);
    await readAgain;
    // long enough for a read that does not wait
    await page.waitForTimeout(500);
    await backend.holdPaymentMethod(false);
    expect((await other).ok()).toBe(true);
    await page.waitForLoadState("networkidle");
  },
);

Then("I am told my choice was not saved", async ({ page }) => {
  await expect(
    page
      .getByRole("region", { name: /Lieferung oder Abholung/ })
      .getByRole("alert")
      .filter({ hasText: "Ihre Auswahl konnte nicht gespeichert werden" }),
  ).toBeVisible();
});

Then("I am told a change may not have been saved", async ({ page }) => {
  await expect(
    orderCard(page)
      .getByRole("alert")
      .filter({ hasText: "Eine Änderung wurde eventuell nicht gespeichert" }),
  ).toBeVisible();
});

Then("{string} is chosen", async ({ page }, method: string) => {
  await expect(
    page
      .getByRole("radiogroup", { name: "Versandarten" })
      .getByRole("radio", { name: method }),
  ).toBeChecked();
});

Then("I am asked for my wished delivery time", async ({ page }) => {
  await expect(timeField(page)).toHaveAccessibleName("Wunschlieferzeit");
});

Then("I am asked for my wished pickup time", async ({ page }) => {
  await expect(timeField(page)).toHaveAccessibleName("Wunschabholzeit");
});

Then(
  "the earliest wished time is {int} minutes from now",
  async ({ page }, lead: number) => {
    await expect(async () => {
      const now = await restaurantNow(page);
      const { earliest } = await timeWindow(page);
      // the hint is computed a moment before; a minute either way
      expect(Math.abs(earliest - (now + lead))).toBeLessThanOrEqual(1);
    }).toPass({ timeout: 10_000 });
  },
);

Then("the earliest time is filled in", async ({ page }) => {
  await expect(async () => {
    const { earliest } = await timeWindow(page);
    // on the grid of 5 minutes
    expect(minutes(await timeField(page).inputValue())).toBe(
      Math.ceil(earliest / 5) * 5,
    );
  }).toPass({ timeout: 10_000 });
});

async function enterGuestDetails(page: Page, world: World) {
  const details = page.getByRole("region", { name: /Ihre Angaben/ });
  for (const [label, value] of [
    ["Vorname", "Max"],
    ["Nachname", "Muster"],
    ["E-Mail", world.email],
    ["Straße und Hausnummer", "Musterstraße 1"],
    ["PLZ", "12345"],
    ["Ort", "Musterstadt"],
    ["Telefon", "0123456789"],
  ] as const) {
    await details
      .getByRole("textbox", { name: label, exact: true })
      .fill(value);
  }
  await details
    .getByRole("checkbox", { name: /Datenschutzerklärung gelesen/ })
    .check();
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes("/api/checkout/guest") &&
        r.request().method() === "POST",
    ),
    details.getByRole("button", { name: "Angaben speichern" }).click(),
  ]);
  await expect(details.getByText(world.email)).toBeVisible();
}

/** "Adresse bearbeiten" with another postal code, until it is saved. */
async function changePostalCode(page: Page, postalCode: string) {
  const details = page.getByRole("region", { name: /Ihre Angaben/ });
  await details.getByRole("button", { name: "Adresse bearbeiten" }).click();
  await details
    .getByRole("textbox", { name: "PLZ", exact: true })
    .fill(postalCode);
  const saved = page.waitForResponse(
    (r) =>
      r.url().includes("/api/checkout/orderer/addresses/") &&
      r.request().method() === "PATCH",
  );
  await details.getByRole("button", { name: "Adresse speichern" }).click();
  expect((await saved).ok()).toBe(true);
  await expect(details.getByText(postalCode)).toBeVisible();
}

When(
  "I change my postal code to {string}",
  async ({ page }, postalCode: string) => {
    await changePostalCode(page, postalCode);
  },
);

When(
  "I change my postal code to {string} but the new cart does not arrive at first",
  async ({ page }, postalCode: string) => {
    // the browser asks a second time for a load that failed
    let failed = 0;
    await page.route("**/api/cart", async (route) => {
      await route.abort();
      failed++;
    });
    await changePostalCode(page, postalCode);
    await expect.poll(() => failed).toBe(2);
    await page.unroute("**/api/cart");
  },
);

When(
  "I change my postal code to {string} and at once to {string} on a slow connection",
  async ({ page }, first: string, last: string) => {
    await onSlowConnection(page, async () => {
      await changePostalCode(page, first);
      await changePostalCode(page, last);
    });
  },
);

const blockedDelivery = (page: Page) =>
  page
    .getByRole("region", { name: /Lieferung oder Abholung/ })
    .getByRole("alert")
    .filter({ hasText: "Lieferung" });

Then("I am told there is no delivery to my address", async ({ page }) => {
  await expect(blockedDelivery(page)).toBeVisible();
  await expect(
    orderCard(page).getByRole("button", { name: /Lieferung/ }),
  ).toBeDisabled();
});

Then("I am told of no problem with the delivery", async ({ page }) => {
  await expect(blockedDelivery(page)).toHaveCount(0);
  await expect(orderButton(page)).toBeEnabled();
});

When("I enter my details as a guest", async ({ page, world }) => {
  await enterGuestDetails(page, world);
});

When(
  "I wish to get my order an hour after the earliest time",
  async ({ page }) => {
    const { earliest, until } = await timeWindow(page);
    let wished = Math.ceil((earliest + 60) / 5) * 5;
    // late in the day there is no hour left: the latest time it allows
    if (until !== undefined && wished > until)
      wished = Math.floor(until / 5) * 5;
    const field = timeField(page);
    await field.fill(hhmm(wished));
    await field.blur();
    await expect(field).toHaveValue(hhmm(wished));
  },
);

const orderButton = (page: Page) =>
  page.getByRole("button", {
    name: "Zahlungspflichtig bestellen",
    exact: true,
  });

When("I place the order", async ({ page, world }) => {
  world.wishedTime = await timeField(page).inputValue();
  const button = orderButton(page);
  await expect(button).toBeEnabled();
  await button.click();
});

/** Another tab of the same browser saves a shipping method. */
async function chooseElsewhere(page: Page, method: string) {
  const methods = (await (
    await page.request.get("/api/checkout/shipping-methods")
  ).json()) as { id: string; name: string }[];
  const saved = await page.request.post("/api/checkout/selection", {
    headers: { origin: new URL(page.url()).origin },
    data: {
      shippingMethodId: methods.find((entry) => entry.name === method)?.id,
    },
  });
  expect(saved.ok()).toBe(true);
}

/** Presses the button; `change` happens once the page has sent the order. */
async function placeOrderDuring(page: Page, change: () => Promise<void>) {
  await page.route(
    "**/api/checkout/orders",
    async (route) => {
      await change();
      await route.continue();
    },
    { times: 1 },
  );
  await orderButton(page).click();
}

When(
  "I place the order but a delivery costs {string} before it arrives",
  async ({ page, backend }, costs: string) => {
    await placeOrderDuring(page, () =>
      backend.setDeliveryCosts(amountOf(costs)),
    );
  },
);

When(
  "I place the order but another tab changes to {string} before it arrives",
  async ({ page }, method: string) => {
    await placeOrderDuring(page, () => chooseElsewhere(page, method));
  },
);

/**
 * Takes the page's timers of `ms` out of the clock's hands: the function
 * returned runs the newest one. Not `page.clock`: it moves the page's time of
 * day too, and minutes later the wished time can be over.
 */
async function holdTimers(page: Page, ms: number) {
  type Held = { runHeldTimer?: () => void };
  await page.evaluate((held) => {
    const start = window.setTimeout.bind(window) as (
      ...args: unknown[]
    ) => number;
    window.setTimeout = ((
      run: () => void,
      delay?: number,
      ...rest: unknown[]
    ) => {
      if (delay !== held) return start(run, delay, ...rest);
      (window as Held).runHeldTimer = run;
      return 0;
    }) as typeof window.setTimeout;
  }, ms);
  return async () => {
    const ran = await page.evaluate(() => {
      const run = (window as Held).runHeldTimer;
      run?.();
      return !!run;
    });
    expect(ran, `the page set a timer of ${ms} ms`).toBe(true);
  };
}

/**
 * Presses the button on a connection that dies without an error: `arrives`
 * tells whether the request still got through.
 */
async function placeOrderUnanswered(page: Page, arrives: boolean) {
  let sent = 0;
  let done = () => {};
  const over = new Promise<void>((resolve) => (done = resolve));
  await page.route("**/api/checkout/orders", async (route) => {
    sent++;
    if (arrives) await route.fetch();
    done();
  });
  const reachLimit = await holdTimers(page, ORDER_LIMIT_MS);
  await orderButton(page).click();
  await over;
  await reachLimit();
  await expect(notConfirmed(page)).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(sent, "order requests").toBe(1);
  await page.unroute("**/api/checkout/orders");
}

const notConfirmed = (page: Page) =>
  page
    .getByRole("main")
    .getByRole("alert")
    .filter({ hasText: "Bestellung nicht bestätigt" });

When(
  "I place the order but the connection dies before it arrives",
  async ({ page }) => {
    await placeOrderUnanswered(page, false);
  },
);

When(
  "I place the order but the connection dies before its answer",
  async ({ page }) => {
    await placeOrderUnanswered(page, true);
  },
);

Then("I am told my order is not confirmed", async ({ page }) => {
  await expect(notConfirmed(page)).toBeVisible();
});

Then("my order is placed once", async ({ backend, world }) => {
  expect(
    await backend.ordersBy(world.email),
    "orders in the backend",
  ).toHaveLength(1);
});

When(
  "I place the order and change the payment method while another tab changes to {string}",
  async ({ page }, method: string) => {
    // the button's first question waits until both changes are saved
    let release = () => {};
    const changed = new Promise<void>((resolve) => (release = resolve));
    await page.route(/\/api\/shop\/config\?fresh=1/, async (route) => {
      await changed;
      await route.continue();
    });
    await orderButton(page).click();
    await expect(orderButton(page)).toBeDisabled();
    await chooseElsewhere(page, method);
    const saved = page.waitForResponse(
      (response) =>
        response.url().includes("/api/checkout/selection") &&
        response.request().method() === "POST",
    );
    await page
      .getByRole("radiogroup", { name: "Zahlungsarten" })
      .getByRole("radio", { checked: false })
      .first()
      .click();
    expect((await saved).ok()).toBe(true);
    release();
  },
);

Then("my order is confirmed", async ({ page, backend, world }) => {
  // a deadline of its own: no confirmation is a failure, not a timeout
  await page.waitForURL(/\/bestellung\/[^/]+\/erfolg/, { timeout: 15_000 });
  await waitForHydration(page);
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Vielen Dank für Ihre Bestellung",
      exact: true,
    }),
  ).toBeVisible();
  expect(
    await backend.ordersBy(world.email),
    "orders in the backend",
  ).toHaveLength(1);
});

Then("the confirmation shows my wished time", async ({ page, world }) => {
  expect(world.wishedTime).toMatch(/^\d\d:\d\d$/);
  await expect(
    await definitionOf(page.getByRole("main"), "Wunschzeit"),
  ).toContainText(world.wishedTime!);
});

Then(
  "the confirmation shows the wished time {string}",
  async ({ page }, time: string) => {
    await expect(
      await definitionOf(page.getByRole("main"), "Wunschzeit"),
    ).toContainText(time);
  },
);

Then("the confirmation lists {string}", async ({ page }, label: string) => {
  await expect(
    page
      .getByRole("main")
      .getByRole("listitem")
      .filter({ hasText: new RegExp(`×\\s*${escape(label)}\\s*\\d`) }),
  ).toBeVisible();
});

Then("I am told the restaurant takes no orders right now", async ({ page }) => {
  await expect(
    page
      .getByRole("main")
      .getByText(
        "Es werden aktuell keine weiteren Bestellungen mehr aufgenommen",
      )
      .first(),
  ).toBeVisible();
});

Then(
  "the checkout shows the delivery costs {string}",
  async ({ page }, costs: string) => {
    await expectDeliveryCosts(orderCard(page), costs);
  },
);

Then(
  "the confirmation shows the delivery costs {string}",
  async ({ page }, costs: string) => {
    await expect(
      await definitionOf(page.getByRole("main"), "Lieferkosten"),
    ).toHaveText(reads(costs));
  },
);

Then("I am told the total has changed", async ({ page }) => {
  await expect(
    page
      .getByRole("region", { name: "Ihre Bestellung" })
      .getByRole("alert")
      .filter({ hasText: "Die Gesamtsumme hat sich geändert" }),
  ).toBeVisible();
});

Then("no order is placed", async ({ page, backend, world }) => {
  // right after the press the page can be idle still: an order needs time
  await page.waitForTimeout(1_000);
  await page.waitForLoadState("networkidle");
  // asked of the backend, not of the page
  expect(await backend.ordersBy(world.email), "orders in the backend").toEqual(
    [],
  );
  await expect(page).toHaveURL(/\/bestellung\/kasse$/);
  await expect(
    page
      .getByRole("region", { name: "Ihre Bestellung" })
      .getByRole("heading", { level: 3 })
      .first(),
  ).toBeVisible();
});

Then("the restaurant shows it opens again tomorrow", async ({ page }) => {
  await expect(page.getByRole("banner").getByRole("status")).toHaveText(
    /^Öffnet morgen/,
  );
});

Then("I am told the restaurant is closed now", async ({ page }) => {
  await expect(
    page
      .getByRole("main")
      .getByText("Wir haben aktuell leider geschlossen")
      .first(),
  ).toBeVisible();
});

Then("I cannot place the order", async ({ page }) => {
  await expect(orderButton(page)).toHaveCount(0);
  await expect(
    page
      .getByRole("region", { name: "Ihre Bestellung" })
      .getByRole("button", { name: /geschlossen|keine weiteren Bestellungen/ }),
  ).toBeDisabled();
});
