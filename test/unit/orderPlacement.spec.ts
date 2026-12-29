import { shownLines } from "../../app/utils/shownLines";
import { describe, expect, it, vi } from "vitest";
import { createMemoryBackend, demoSeed } from "../../server/adapters/memory";
import type { Backend } from "../../server/ports";
import {
  checkWishedTime,
  createOrderPlacement,
  type PlacementGates,
} from "../../server/utils/orderPlacement";
import {
  DomainError,
  dishConfiguration,
  isDomainError,
  money,
  openingInterval,
  timeZone,
  wishedTime,
  type Cart,
  type CheckoutSelection,
  type ServiceSchedule,
  type ShownOrder,
  type Weekday,
} from "../../shared/domain";
import { isOutageBreakerBypassed } from "../../server/utils/outageBreaker";
import { testSession } from "../contract/cart.contract";
import { GUEST, STOREFRONT_URL } from "../contract/ordering.contract";

const berlin = timeZone("Europe/Berlin");
/** Saturday 21 November 2026, 17:00 in Berlin. */
const NOW = new Date("2026-11-21T16:00:00Z");

const allDay: ServiceSchedule = {
  timeZone: berlin,
  openingHours: {
    intervals: ([1, 2, 3, 4, 5, 6, 7] as Weekday[]).map((weekday) => ({
      weekday,
      interval: openingInterval("11:00", "22:00"),
    })),
  },
  holidays: [],
};

function gates(overrides: Partial<PlacementGates> = {}): PlacementGates {
  const seed = demoSeed();
  return {
    acceptsOrders: async () => true,
    schedule: async () => allDay,
    shippingMethods: async () => seed.checkout.shippingMethods,
    ...overrides,
  };
}

async function guestWithMargherita(backend: Backend) {
  const session = testSession();
  const dish = demoSeed().catalog.dishes.find(
    (entry) => entry.variants.length === 0,
  )!;
  await backend.cart.addLine(
    session,
    dishConfiguration({ dishId: dish.id }),
    1,
  );
  await backend.checkout.registerGuest(session, GUEST, STOREFRONT_URL);
  return session;
}

const input = (attemptId = "attempt-0001") => ({
  attemptId,
  // 17:00 plus 30 minutes of delivery
  wishedTime: wishedTime("2026-11-21", "17:30"),
  note: null,
  shown: null,
});

async function rejection(call: () => Promise<unknown>): Promise<unknown> {
  try {
    await call();
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to fail");
}

describe("placing an order once", () => {
  it("answers a repeated attempt with the order placed first", async () => {
    const backend = createMemoryBackend();
    const session = await guestWithMargherita(backend);
    const placement = createOrderPlacement({ now: () => NOW });
    const args = {
      backend,
      session,
      visitorKey: "visitor-1",
      gates: gates(),
      urls: () => ({ success: "s", failure: "f" }),
    };
    const first = await placement.place({ ...args, input: input() });
    const again = await placement.place({ ...args, input: input() });
    expect(again).toEqual(first);
    expect(first.order.number).toMatch(/\S/);
    expect(first.redirectUrl).toBeNull();
    expect(first.paymentFailed).toBe(false);
    expect((await backend.orders.listOrders(session)).total).toBe(1);
  });

  /**
   * A backend that is slower than the storefront waits: the order request
   * is unanswered (`backend_unavailable`) while the cart still holds the
   * lines; the order lands `landsAfterMs` later (or never).
   */
  function slowBackend(landsAfterMs: number | null) {
    const memory = createMemoryBackend();
    let calls = 0;
    const backend: Backend = {
      ...memory,
      checkout: {
        ...memory.checkout,
        placeOrder: async (session, command) => {
          calls++;
          if (landsAfterMs !== null) {
            setTimeout(() => {
              void memory.checkout.placeOrder(session, command);
            }, landsAfterMs);
          }
          throw new DomainError("backend_unavailable", "No answer.");
        },
      },
    };
    return { backend, calls: () => calls };
  }

  const fastPolls = { pollDelaysMs: [0, 20, 40, 80] };

  it("places and looks up past the outage breaker (a slow order never opens it)", async () => {
    const { backend: slow } = slowBackend(30);
    const seen: string[] = [];
    const backend: Backend = {
      ...slow,
      checkout: {
        ...slow.checkout,
        placeOrder: async (session, command) => {
          seen.push(`place ${isOutageBreakerBypassed()}`);
          return slow.checkout.placeOrder(session, command);
        },
      },
      orders: {
        ...slow.orders,
        listOrders: async (session, page, limit) => {
          seen.push(`look ${isOutageBreakerBypassed()}`);
          return slow.orders.listOrders(session, page, limit);
        },
      },
    };
    const session = await guestWithMargherita(backend);
    const placement = createOrderPlacement({ now: () => NOW, ...fastPolls });
    await placement.place({
      backend,
      session,
      visitorKey: "visitor-1",
      gates: gates(),
      urls: () => ({ success: "s", failure: "f" }),
      input: input(),
    });
    expect(seen[0]).toBe("place true");
    expect(seen.filter((entry) => entry.startsWith("look"))).not.toHaveLength(
      0,
    );
    expect(seen.every((entry) => entry.endsWith("true"))).toBe(true);
  });

  it("finds the order of an attempt whose answer did not come, without placing again", async () => {
    const { backend, calls } = slowBackend(30);
    const session = await guestWithMargherita(backend);
    const placement = createOrderPlacement({ now: () => NOW, ...fastPolls });
    const args = {
      backend,
      session,
      visitorKey: "visitor-1",
      gates: gates(),
      urls: () => ({ success: "s", failure: "f" }),
      input: input(),
    };
    // the request itself waits for the order to show up
    const placed = await placement.place(args);
    const orders = await backend.orders.listOrders(session);
    expect(orders.total).toBe(1);
    expect(placed.order.id).toBe(orders.orders[0]?.id);
    expect(calls()).toBe(1);
    // and a retry of the attempt answers it again
    expect((await placement.place(args)).order.id).toBe(placed.order.id);
    expect(calls()).toBe(1);
  });

  it("says the outcome is unknown and never places again while an order may still land", async () => {
    const { backend, calls } = slowBackend(null);
    const session = await guestWithMargherita(backend);
    const placement = createOrderPlacement({ now: () => NOW, ...fastPolls });
    const args = {
      backend,
      session,
      visitorKey: "visitor-1",
      gates: gates(),
      urls: () => ({ success: "s", failure: "f" }),
      input: input(),
    };
    for (const attemptId of ["attempt-0001", "attempt-0001", "attempt-0002"]) {
      const error = await rejection(() =>
        placement.place({ ...args, input: input(attemptId) }),
      );
      expect([attemptId, (error as DomainError).code]).toEqual([
        attemptId,
        "order_status_unknown",
      ]);
    }
    // the cart is still full, yet the backend was asked once only
    expect((await backend.cart.getCart(session)).lines).toHaveLength(1);
    expect(calls()).toBe(1);
  });

  it("answers a fresh attempt with an empty cart with the order just placed, never as a new one", async () => {
    const backend = createMemoryBackend();
    const session = await guestWithMargherita(backend);
    const args = {
      backend,
      session,
      visitorKey: "visitor-1",
      gates: gates(),
      urls: () => ({ success: "s", failure: "f" }),
      input: input(),
    };
    const placement = createOrderPlacement({ now: () => NOW });
    const placed = await placement.place(args);
    // a second tab, a new press of the order button: no fresh success,
    // but the order the session placed a moment ago
    for (const run of [
      () => placement.place({ ...args, input: input("attempt-0002") }),
      // another instance knows no attempt either
      () => createOrderPlacement({ now: () => NOW }).place(args),
    ]) {
      const error = await rejection(run);
      expect(isDomainError(error, "order_already_placed")).toBe(true);
      expect((error as DomainError).details).toEqual({
        orderId: placed.order.id,
      });
    }
    expect((await backend.orders.listOrders(session)).total).toBe(1);
  });

  it("keeps two visitors' attempts apart", async () => {
    const backend = createMemoryBackend();
    const placement = createOrderPlacement({ now: () => NOW });
    const common = {
      backend,
      gates: gates(),
      urls: () => ({ success: "s", failure: "f" }),
      input: input(),
    };
    const first = await placement.place({
      ...common,
      session: await guestWithMargherita(backend),
      visitorKey: "visitor-1",
    });
    const second = await placement.place({
      ...common,
      session: await guestWithMargherita(backend),
      visitorKey: "visitor-2",
    });
    expect(second.order.id).not.toBe(first.order.id);
  });

  it("refuses an empty cart", async () => {
    const backend = createMemoryBackend();
    const session = testSession();
    await backend.checkout.registerGuest(session, GUEST, STOREFRONT_URL);
    const error = await rejection(() =>
      createOrderPlacement({ now: () => NOW }).place({
        backend,
        session,
        visitorKey: "visitor-1",
        gates: gates(),
        urls: () => ({ success: "s", failure: "f" }),
        input: input(),
      }),
    );
    expect(isDomainError(error, "cart_empty")).toBe(true);
  });

  it("does not order while the restaurant takes no orders", async () => {
    const backend = createMemoryBackend();
    const session = await guestWithMargherita(backend);
    const error = await rejection(() =>
      createOrderPlacement({ now: () => NOW }).place({
        backend,
        session,
        visitorKey: "visitor-1",
        gates: gates({ acceptsOrders: async () => false }),
        urls: () => ({ success: "s", failure: "f" }),
        input: input(),
      }),
    );
    expect(isDomainError(error, "ordering_closed")).toBe(true);
    expect((await backend.orders.listOrders(session)).total).toBe(0);
  });

  it("refuses a wished time outside the ordering window", async () => {
    const backend = createMemoryBackend();
    const session = await guestWithMargherita(backend);
    const error = await rejection(() =>
      createOrderPlacement({ now: () => NOW }).place({
        backend,
        session,
        visitorKey: "visitor-1",
        gates: gates(),
        urls: () => ({ success: "s", failure: "f" }),
        input: { ...input(), wishedTime: wishedTime("2026-11-21", "17:10") },
      }),
    );
    expect(isDomainError(error, "outside_ordering_window")).toBe(true);
    expect((await backend.orders.listOrders(session)).total).toBe(0);
  });

  it("keeps the order when its payment cannot be started", async () => {
    const memory = createMemoryBackend();
    const backend: Backend = {
      ...memory,
      checkout: {
        ...memory.checkout,
        startPayment: async () => {
          throw new DomainError("backend_unavailable", "No answer.");
        },
      },
    };
    const session = await guestWithMargherita(backend);
    const placed = await createOrderPlacement({ now: () => NOW }).place({
      backend,
      session,
      visitorKey: "visitor-1",
      gates: gates(),
      urls: () => ({ success: "s", failure: "f" }),
      input: input(),
    });
    expect(placed.paymentFailed).toBe(true);
    expect(placed.redirectUrl).toBeNull();
  });
});

describe("an order that is not the one the page showed (#606)", () => {
  /** A guest's cart; `cartNames`/`selected`: what the backend answers. */
  async function checkout(
    options: {
      cartNames?: Partial<Cart>;
      selected?: Partial<CheckoutSelection>;
      gates?: Partial<PlacementGates>;
    } = {},
  ) {
    const memory = createMemoryBackend();
    const asked: string[] = [];
    const backend: Backend = {
      ...memory,
      cart: {
        ...memory.cart,
        getCart: async (session) => {
          asked.push("cart");
          return {
            ...(await memory.cart.getCart(session)),
            ...options.cartNames,
          };
        },
      },
      checkout: {
        ...memory.checkout,
        getSelection: async (session) => {
          asked.push("selection");
          return {
            ...(await memory.checkout.getSelection(session)),
            ...options.selected,
          };
        },
        placeOrder: async (session, command) => {
          asked.push("order");
          return memory.checkout.placeOrder(session, command);
        },
      },
    };
    const session = await guestWithMargherita(backend);
    const cart = await memory.cart.getCart(session);
    const placement = createOrderPlacement({ now: () => NOW });
    return {
      asked,
      cart,
      press: (shown: ShownOrder, attemptId?: string) =>
        placement.place({
          backend,
          session,
          visitorKey: "visitor-1",
          gates: gates(options.gates),
          urls: () => ({ success: "s", failure: "f" }),
          input: { ...input(attemptId), shown },
        }),
      shown: {
        total: cart.total,
        lines: shownLines(cart.lines),
        shippingMethodId: cart.shippingMethodId,
        paymentMethodId: cart.paymentMethodId,
      } satisfies ShownOrder,
    };
  }
  const NOTHING = {
    total: null,
    shippingMethodId: null,
    paymentMethodId: null,
  } satisfies ShownOrder;

  it("asks the backend for nothing more when all is as shown", async () => {
    const { press, shown, asked } = await checkout();
    await press(shown);
    expect(asked).toEqual(["cart", "order"]);
  });

  it("names everything that differs, before the order is sent", async () => {
    const { press, asked } = await checkout();
    const error = await rejection(() =>
      press({
        total: money(1, "EUR"),
        shippingMethodId: "pickup",
        paymentMethodId: "card",
      }),
    );
    expect((error as DomainError).code).toBe("order_not_as_shown");
    expect((error as DomainError).details).toEqual({
      differs: ["shippingMethodId", "paymentMethodId", "total"],
    });
    expect(asked).not.toContain("order");
  });

  it.each([
    ["an extra less", { extraIds: [] }, { extras: ["dip"] }],
    ["an extra more", { extraIds: ["dip"] }, {}],
    ["another quantity", { quantity: 7 }, {}],
    ["another dish", { id: "other" }, {}],
  ])("refuses %s at the same total (#660)", async (_, change, has) => {
    const { cart } = await checkout();
    const [line] = cart.lines;
    const dip = { id: "dip", name: "Dip", unitPrice: money(0, "EUR") };
    const { press, shown, asked } = await checkout({
      cartNames: {
        lines: [{ ...line!, extras: "extras" in has ? [dip] : [] }],
      },
    });
    const [seen] = shown.lines;
    const error = await rejection(() =>
      press({ ...shown, lines: [{ ...seen!, ...change }] }),
    );
    expect((error as DomainError).code).toBe("order_not_as_shown");
    expect((error as DomainError).details).toEqual({ differs: ["lines"] });
    expect(asked).not.toContain("order");
  });

  it("takes the order of a page that does not name the lines", async () => {
    const { press, shown } = await checkout();
    const { lines: _, ...older } = shown;
    expect((await press(older)).order.number).toMatch(/\S/);
  });

  it("is no unanswered order: the same attempt orders once it is as shown", async () => {
    const { press, shown } = await checkout();
    await rejection(() => press({ ...shown, total: money(1, "EUR") }));
    expect((await press(shown)).order.total).toEqual(shown.total);
  });

  it("answers an attempt placed already, whatever the request shows", async () => {
    const { press, shown } = await checkout();
    const placed = await press(shown);
    expect(await press({ ...shown, total: money(1, "EUR") })).toEqual(placed);
  });

  it.each([
    ["the request does not know", NOTHING, {}],
    [
      "the cart does not name (nothing to pay)",
      { ...NOTHING, shippingMethodId: "pickup", paymentMethodId: "card" },
      { shippingMethodId: null, paymentMethodId: null },
    ],
  ])("accepts what %s", async (_, shown, cartNames) => {
    const { press } = await checkout({ cartNames });
    expect((await press(shown)).order.number).toMatch(/\S/);
  });

  // the page shows the saved selection, so a cart that names another
  // method for good must not refuse every press
  it("accepts the saved method although the cart names another", async () => {
    const { press, shown, asked } = await checkout({
      cartNames: { paymentMethodId: "card" },
    });
    await press(shown);
    expect(asked).toEqual(["cart", "selection", "order"]);
  });

  it("takes a free order at zero", async () => {
    const zero = money(0, "EUR");
    const { press } = await checkout({ cartNames: { total: zero } });
    await press({ ...NOTHING, total: { amountMinor: 0, currency: "EUR" } });
  });

  it("says first that the restaurant takes no orders", async () => {
    const { press } = await checkout({
      gates: { acceptsOrders: async () => false },
    });
    const error = await rejection(() =>
      press({ ...NOTHING, total: money(1, "EUR") }),
    );
    expect((error as DomainError).code).toBe("ordering_closed");
  });

  // pickup and delivery have other windows: the change is what matters
  it("is said before the wished time of the other method is checked", async () => {
    const { press, shown } = await checkout({
      gates: {
        schedule: async () => ({ ...allDay, openingHours: { intervals: [] } }),
      },
    });
    const error = await rejection(() =>
      press({ ...shown, shippingMethodId: "pickup" }),
    );
    expect((error as DomainError).code).toBe("order_not_as_shown");
  });
});

describe("the wished time within the ordering window", () => {
  const check = (date: string, time: string, lead = 30, now = NOW) =>
    checkWishedTime(wishedTime(date, time), now, allDay, lead);

  it("takes a time from now plus the lead time to the end of the span", () => {
    expect(() => check("2026-11-21", "17:30")).not.toThrow();
    expect(() => check("2026-11-21", "22:00")).not.toThrow();
    expect(() => check("2026-11-21", "17:15", 15)).not.toThrow();
  });

  it("allows one grid step for the browser's clock", () => {
    expect(() => check("2026-11-21", "17:25")).not.toThrow();
    expect(() => check("2026-11-21", "17:20")).toThrow(/window/);
  });

  it("refuses times after closing, on another day, or when closed", () => {
    expect(() => check("2026-11-21", "22:05")).toThrow(/window/);
    expect(() => check("2026-11-22", "12:00")).toThrow(/window/);
    expect(() =>
      check("2026-11-21", "23:00", 30, new Date("2026-11-21T21:50:00Z")),
    ).toThrow(/window/);
  });
});

describe("the wished time in a later opening of today (#653)", () => {
  const twice: ServiceSchedule = {
    ...allDay,
    openingHours: {
      intervals: ([1, 2, 3, 4, 5, 6, 7] as Weekday[]).flatMap((weekday) => [
        { weekday, interval: openingInterval("11:30", "14:30") },
        { weekday, interval: openingInterval("17:30", "23:00") },
      ]),
    },
  };
  const noon = new Date("2026-11-21T11:00:00Z");
  const check = (time: string, now = noon) =>
    checkWishedTime(wishedTime("2026-11-21", time), now, twice, 30);

  it("has the grace only where the lead time counts, not the start", () => {
    // 12:00 plus 30 minutes
    expect(() => check("12:25")).not.toThrow();
    expect(() => check("17:25")).toThrow();
    const morning = new Date("2026-11-21T09:00:00+01:00");
    expect(() => check("11:25", morning)).toThrow();
    expect(() => check("11:30", morning)).not.toThrow();
  });

  it("is taken in each opening that is left", () => {
    for (const time of ["12:30", "14:30", "17:30", "19:15", "23:00"]) {
      expect(() => check(time), time).not.toThrow();
    }
  });

  it("is refused between and after the openings", () => {
    for (const time of ["12:20", "14:35", "17:20", "23:05"]) {
      expect(() => check(time), time).toThrow(/window/);
    }
  });

  it("is refused in an opening that is over by now", () => {
    const late = new Date("2026-11-21T13:01:00Z");
    expect(() => check("14:30", late)).toThrow(/window/);
    expect(() => check("17:30", late)).not.toThrow();
  });

  it("is refused on another day and on a holiday", () => {
    expect(() =>
      checkWishedTime(wishedTime("2026-11-22", "12:00"), noon, twice, 30),
    ).toThrow(/window/);
    expect(() =>
      checkWishedTime(
        wishedTime("2026-11-21", "19:15"),
        noon,
        {
          ...twice,
          holidays: [
            { id: "h", firstDay: "2026-11-21", lastDay: "2026-11-21" },
          ],
        },
        30,
      ),
    ).toThrow(/window/);
  });

  it("reaches the backend with the time the guest chose", async () => {
    const backend = createMemoryBackend(demoSeed());
    const session = await guestWithMargherita(backend);
    const args = {
      backend,
      session,
      visitorKey: "visitor",
      input: { ...input(), wishedTime: wishedTime("2026-11-21", "19:15") },
      gates: gates({ schedule: async () => twice }),
      urls: () => ({ success: "", failure: "" }),
    };
    const placement = createOrderPlacement({ now: () => noon });
    const { order } = await placement.place(args);
    expect(order.wishedTime).toMatchObject({
      date: "2026-11-21",
      time: { minutes: 1155 },
    });
  });
});

/**
 * With orders for later days (#694) the server decides by hours, holidays
 * and lead times as they are at the press, before the backend is asked.
 *
 * | the wish at the press            | answer                              |
 * | -------------------------------- | ----------------------------------- |
 * | today or a later day, possible   | the order, sent as one moment       |
 * | a holiday entered meanwhile      | refused: holiday                    |
 * | outside the openings             | refused: closed                     |
 * | beyond the days ahead            | refused: too_far                    |
 * | over, or too early for the lead  | refused: past, too_soon             |
 * | the restaurant paused            | ordering_closed                     |
 * | the same attempt again           | the order placed first, unchecked   |
 */
describe("an order for a later day (#694)", () => {
  const noon = new Date("2026-11-21T12:00:00+01:00");

  async function press(
    date: string,
    time: string,
    change: Partial<ServiceSchedule> = {},
    overrides: Partial<PlacementGates> = {},
  ) {
    const backend = createMemoryBackend();
    const session = await guestWithMargherita(backend);
    const placeOrder = vi.fn(backend.checkout.placeOrder);
    // the memory shop has its own hours and clock: not what is tested here
    placeOrder.mockImplementation((visitor, { wishedAt: _, ...command }) =>
      backend.checkout.placeOrder(visitor, command),
    );
    const placement = createOrderPlacement({ now: () => noon });
    const args = {
      backend: {
        ...backend,
        checkout: { ...backend.checkout, placeOrder },
      },
      session,
      visitorKey: "visitor",
      input: { ...input(), wishedTime: wishedTime(date, time) },
      gates: gates({
        // the cached values must not decide
        schedule: () => Promise.reject(new Error("cached")),
        shippingMethods: () => Promise.reject(new Error("cached")),
        preorder: async () => ({
          days: 7,
          schedule: { ...allDay, ...change },
          shippingMethods: demoSeed().checkout.shippingMethods,
        }),
        ...overrides,
      }),
      urls: () => ({ success: "", failure: "" }),
    };
    const outcome = await placement.place(args).catch((error) => error);
    return { outcome, placeOrder, again: () => placement.place(args) };
  }

  it.each([
    ["2026-11-21", "12:30", "2026-11-21T12:30:00+01:00", false],
    ["2026-11-22", "18:30", "2026-11-22T18:30:00+01:00", true],
    ["2026-11-28", "22:00", "2026-11-28T22:00:00+01:00", true],
  ])("sends %s %s as one moment", async (date, time, at, isForLaterDay) => {
    const { outcome, placeOrder, again } = await press(date, time);
    expect(placeOrder.mock.calls[0]![1].wishedAt).toEqual({
      at,
      isForLaterDay,
    });
    // a lost answer, sent again
    expect(await again()).toEqual(outcome);
    expect(placeOrder).toHaveBeenCalledOnce();
  });

  const HOLIDAY = [{ id: "h", firstDay: "2026-11-22", lastDay: "2026-11-22" }];
  it.each([
    ["2026-11-22", "18:30", { holidays: HOLIDAY }, "holiday"],
    ["2026-11-22", "22:30", {}, "closed"],
    ["2026-11-22", "11:15", {}, "closed"],
    ["2026-11-29", "18:30", {}, "too_far"],
    ["2026-11-21", "11:30", {}, "past"],
    ["2026-11-21", "12:15", {}, "too_soon"],
  ])(
    "refuses %s %s without a call to the backend",
    async (date, time, change, reason) => {
      const { outcome, placeOrder } = await press(date, time, change);
      expect(isDomainError(outcome, "outside_ordering_window")).toBe(true);
      expect((outcome as DomainError).details).toEqual({ reason });
      expect(placeOrder).not.toHaveBeenCalled();
    },
  );

  it("is refused while the restaurant has paused", async () => {
    const { outcome, placeOrder } = await press(
      "2026-11-22",
      "18:30",
      {},
      { acceptsOrders: async () => false },
    );
    expect(isDomainError(outcome, "ordering_closed")).toBe(true);
    expect(placeOrder).not.toHaveBeenCalled();
  });

  it("goes the way of before without days ahead", async () => {
    const { outcome, placeOrder } = await press(
      "2026-11-21",
      "12:30",
      {},
      {
        preorder: async () => null,
        schedule: async () => allDay,
        shippingMethods: async () => demoSeed().checkout.shippingMethods,
      },
    );
    expect(outcome).toHaveProperty("order");
    expect(Object.keys(placeOrder.mock.calls[0]![1]).sort()).toEqual([
      "fulfillment",
      "note",
      "wishedTime",
    ]);
  });
});
