import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createShopwareBackend } from "../../server/adapters/shopware";
import type { VisitorStoreApi } from "../../server/adapters/shopware/storeApi";
import { createOrderPlacement } from "../../server/utils/orderPlacement";
import { dishConfiguration, openingInterval } from "../../shared/domain";
import type { Weekday } from "../../shared/domain";
import { ORDER_LIMIT_MS } from "../../app/utils/bffWrite";
import { MARGHERITA, TOMATO, testSession } from "../contract/cart.contract";
import {
  GUEST,
  PICKUP,
  RESTAURANT,
  STOREFRONT_URL,
  WISHED,
} from "../contract/ordering.contract";
import { fakeShopwareOrdering, GERMANY } from "../contract/orderingFixtures";

/**
 * How long the server works on an order with a Shopware that takes every
 * deadline to its end (#612): the browser waits longer (`ORDER_LIMIT_MS`).
 * A new request in the placement, or a longer deadline, shows here.
 */
type Answer = "late" | "never";

const REQUEST_MS = 10_000;

/** What the ShopBite plugin answers of the restaurant. */
const PLUGIN: Record<string, unknown> = {
  "/shopbite/config": { isCheckoutEnabled: true },
  "/shopbite/business-hour": {},
  "/shopbite/holiday": {},
};

const allDay = {
  timeZone: "Europe/Berlin",
  openingHours: {
    intervals: ([1, 2, 3, 4, 5, 6, 7] as Weekday[]).map((weekday) => ({
      weekday,
      interval: openingInterval("11:00", "22:00"),
    })),
  },
  holidays: [],
};

/** An order placed while `answers` decides about each request (in order). */
async function placeWith(answers: (path: string, count: number) => Answer) {
  const fake = fakeShopwareOrdering(RESTAURANT);
  let slow = false;
  const counts = new Map<string, number>();
  async function answered<T>(
    path: string,
    request: () => Promise<T>,
    deadlineMs = REQUEST_MS,
  ): Promise<T> {
    if (!slow) return request();
    const count = (counts.get(path) ?? 0) + 1;
    counts.set(path, count);
    const answer = answers(path, count);
    await new Promise((resolve) => setTimeout(resolve, deadlineMs - 1));
    if (answer === "late") return request();
    throw Object.assign(new Error("No answer."), { name: "TimeoutError" });
  }
  const visitorApi: VisitorStoreApi = {
    send: (request) =>
      answered(
        `visitor ${request.path}`,
        () => fake.visitorApi.send(request),
        request.timeoutMs,
      ),
  };
  const backend = createShopwareBackend({
    storeApi: {
      get: <T>(path: string) =>
        answered(path, async () =>
          path in PLUGIN ? (PLUGIN[path] as T) : fake.storeApi.get<T>(path),
        ),
      post: <T>(path: string, ...rest: [Record<string, unknown>, object?]) =>
        answered(path, async () =>
          path === "/shipping-method"
            ? ({ elements: [] } as T)
            : fake.storeApi.post<T>(path, ...rest),
        ),
    },
    visitorApi,
    countryId: GERMANY,
    storeUrl: STOREFRONT_URL,
    timeZone: "Europe/Berlin",
    log: () => {},
  });
  const session = testSession();
  // the currency is kept for ten minutes from here
  const { total } = await backend.cart.addLine(
    session,
    dishConfiguration({ dishId: MARGHERITA, removedIngredientIds: [TOMATO] }),
    1,
  );
  await backend.checkout.registerGuest(session, GUEST, STOREFRONT_URL);
  // it runs out after the cart was read, and nothing else is kept
  await vi.advanceTimersByTimeAsync(600_000 - 2 * REQUEST_MS - 5_000);

  slow = true;
  const started = Date.now();
  let took: number | undefined;
  const outcome = createOrderPlacement()
    .place({
      backend,
      session,
      visitorKey: "visitor-1",
      input: {
        attemptId: "attempt-0001",
        wishedTime: WISHED,
        note: null,
        // the cart names another method: the selection is read as well
        shown: { total, shippingMethodId: PICKUP, paymentMethodId: null },
      },
      gates: {
        acceptsOrders: async () =>
          (await backend.shop.getConfig()).acceptsOrders,
        schedule: async () => {
          await Promise.all([
            backend.shop.getOpeningHours(),
            backend.shop.getHolidays(),
          ]);
          return allDay;
        },
        shippingMethods: () => backend.checkout.listShippingMethods(),
      },
      urls: () => ({ success: "s", failure: "f" }),
    })
    .then(
      ({ order }) => order.number,
      (error: { code?: string }) => error.code,
    )
    .finally(() => (took = Date.now() - started));
  // the selection is what the page showed, the cart only names another one
  const { send } = fake.visitorApi;
  fake.visitorApi.send = async <T>(request: Parameters<typeof send>[0]) =>
    request.path === "/context"
      ? {
          data: { shippingMethod: { id: PICKUP } } as T,
          contextToken: null,
        }
      : send<T>(request);
  await vi.advanceTimersByTimeAsync(20 * 60_000);
  return { outcome: await outcome, seconds: Math.round(took! / 1000), counts };
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-11-21T15:50:25Z") });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("how long the server works on an order", () => {
  it("ends 200 s after the first question when Shopware falls silent on the order", async () => {
    const { outcome, seconds } = await placeWith((path) =>
      path === "visitor /checkout/order" || path === "visitor /order"
        ? "never"
        : "late",
    );
    expect(outcome).toBe("order_status_unknown");
    // 50 s of checks, the order's 60 s, 30 s of pauses, 6 looks of 10 s
    expect(seconds).toBe(200);
    expect(seconds * 1000).toBeLessThan(ORDER_LIMIT_MS);
  });

  it("never takes as long as the browser waits, also at its worst", async () => {
    // the order is answered, but the currency its prices are in is not,
    // until the last look for the order finds it
    let looks = 0;
    const { outcome, seconds, counts } = await placeWith((path) => {
      if (path === "visitor /order") looks++;
      // the look by the order's id, then the six for the newest order
      return path === "/context" && looks < 7 ? "never" : "late";
    });
    expect(outcome).toBe("10000");
    expect(counts.get("visitor /checkout/order")).toBe(1);
    expect(counts.get("visitor /order")).toBe(7);
    // 50 s of checks, 60 s for the order and 30 s for reading it, 30 s of
    // pauses, five looks of 20 s and one of 30 s, 10 s for the payment
    expect(seconds).toBe(310);
    expect(seconds * 1000).toBeLessThan(ORDER_LIMIT_MS);
  });
});
