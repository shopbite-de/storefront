import {
  mountSuspended,
  mockNuxtImport,
  registerEndpoint,
} from "@nuxt/test-utils/runtime";
import { flushPromises } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OrderConfirmation from "~/components/Order/Confirmation.vue";
import OrderDetail from "~/components/Order/Detail.vue";
import { SHIPPING_METHODS_KEY } from "~/composables/useShippingMethods";
import OrdersPage from "~/pages/konto/bestellungen.vue";
import { forgetShopTime, noteShopTime, readClocks } from "~/utils/shopClock";
import type { Order, OrderStatus } from "../../shared/domain";
import { eur } from "../support/dishes";

/**
 * What the account says of an order for later today (#687), pickup takes 15
 * minutes, so for 21:00 the kitchen starts at 20:15. "Later": until then, by
 * the shop's clock, also on a page left open over that moment.
 *
 * | state       | for now, no wished time,  | later                         |
 * |             | or the kitchen has to     | (list; the order's own page)  |
 * |             | start                     |                               |
 * | ----------- | ------------------------- | ----------------------------- |
 * | open        | Offen                     | Erhalten, the time            |
 * | in_progress | In Bearbeitung            | Erhalten, the time            |
 * | completed   | Abgeschlossen             | Abgeschlossen                 |
 * | cancelled   | Abgebrochen               | Abgebrochen                   |
 *
 * | event                                  | the list                       |
 * | -------------------------------------- | ------------------------------ |
 * | the kitchen's start passes, page open  | the state it was loaded with   |
 * | the phone slept through it             | the same, on return            |
 * | the shop's time arrives (wrong device) | goes by it at once             |
 * | the method's lead time arrives         | goes by it                     |
 * | its opening is still to come (#707)    | "later" until then             |
 * | the hours arrive after "In             | the same: not taken back       |
 * | Bearbeitung"                           |                                |
 */
const mocks = vi.hoisted(() => ({
  orders: vi.fn(),
  order: vi.fn(),
  schedule: null as unknown,
}));
mockNuxtImport("useServiceSchedule", () => () => ({
  schedule: ref(mocks.schedule),
}));
registerEndpoint("/api/account/orders", () => mocks.orders());
registerEndpoint("/api/orders/order-1", () => mocks.order());
mockNuxtImport("useShopConfig", () => () => ({
  acceptsOrders: ref(false),
  timeZone: ref("Europe/Berlin"),
}));

const orderOf = (status: OrderStatus, wished: number | null = 21 * 60) =>
  ({
    id: "order-1",
    number: "10042",
    placedAt: "2026-11-21T17:00:00.000Z",
    status,
    paymentStatus: "open",
    fulfillment: "pickup",
    wishedTime: wished === null ? null : wishedAt(wished),
    shippingMethod: { id: "pickup", name: "Abholung" },
    paymentMethod: { id: "pm", name: "Bar" },
    lines: [],
    discounts: [],
    shippingCosts: eur(0),
    subtotal: eur(600),
    total: eur(600),
    taxes: [],
    taxIncluded: true,
    note: null,
  }) as unknown as Order;
const wishedAt = (minutes: number) => ({
  date: "2026-11-21",
  time: { minutes },
});

const at = (time: string) =>
  vi.setSystemTime(new Date(`2026-11-21T${time}:00+01:00`));
const LATER = "Erhalten · Wunschabholzeit: 21:00 Uhr";

async function listOf(...orders: Order[]) {
  mocks.orders.mockReturnValue({
    orders,
    total: orders.length,
    page: 1,
    limit: 10,
  });
  const page = await mountSuspended(OrdersPage);
  await vi.waitFor(() =>
    expect(page.findAll("li")).toHaveLength(orders.length),
  );
  return page;
}
type Page = Awaited<ReturnType<typeof listOf>>;
/** The state behind the date. */
const state = (page: Page) =>
  page
    .get("li .text-sb-ink-muted")
    .text()
    .replace(/^.*?Uhr · |^[^·]*· /, "");

beforeEach(() => {
  forgetShopTime();
  useNuxtApp().payload.data[SHIPPING_METHODS_KEY] = [
    { id: "pickup", fulfillment: "pickup", leadTime: { minutes: 15 } },
  ];
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  mocks.schedule = null;
  at("18:00");
});
afterEach(() => {
  vi.useRealTimers();
  forgetShopTime();
  useNuxtApp().payload.data[SHIPPING_METHODS_KEY] = undefined;
});

describe("the account's list of orders", () => {
  it.each([
    ["open", 1260, LATER],
    ["in_progress", 1260, LATER],
    ["completed", 1260, "Abgeschlossen"],
    ["cancelled", 1260, "Abgebrochen"],
    ["open", 1110, "Offen"],
    ["in_progress", 1110, "In Bearbeitung"],
    ["completed", 1110, "Abgeschlossen"],
    ["in_progress", null, "In Bearbeitung"],
    ["in_progress", 1000, "In Bearbeitung"],
  ] as const)("%s, wished for minute %s: %s", async (status, wished, text) => {
    expect(state(await listOf(orderOf(status, wished)))).toBe(text);
  });

  it("says the same as the order's own page", async () => {
    const order = orderOf("in_progress");
    mocks.order.mockReturnValue(order);
    const page = await mountSuspended(OrderConfirmation, {
      props: { orderId: "order-1", withOrderAgain: true },
    });
    await vi.waitFor(() =>
      expect(page.find('[role="status"][aria-atomic]').exists()).toBe(true),
    );
    const text = page.get('[aria-labelledby="bestellung-stand"]');
    expect(text.get('[role="status"]').text()).toContain("Erhalten");
    expect(text.text()).toContain("Wunschabholzeit: 21:00 Uhr");
    // the line of the checkout was never here, and stays away
    expect(page.text()).not.toMatch(/in ca\. \d+ Minuten/);
  });

  it("ends by the clock on an open page", async () => {
    const page = await listOf(orderOf("in_progress"));
    at("20:14");
    vi.advanceTimersByTime(30_000);
    await flushPromises();
    expect(state(page)).toBe(LATER);
    at("20:15");
    vi.advanceTimersByTime(60_000);
    await flushPromises();
    expect(state(page)).toBe("In Bearbeitung");
  });

  it("ends when the guest comes back after it", async () => {
    const screen = vi.spyOn(document, "visibilityState", "get");
    const page = await listOf(orderOf("open"));
    screen.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await flushPromises();
    at("20:20");
    screen.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await flushPromises();
    screen.mockRestore();
    expect(state(page)).toBe("Offen");
  });

  it("goes by the shop's clock on a device that is 3 hours fast", async () => {
    at("21:00");
    const page = await listOf(orderOf("in_progress"));
    expect(state(page)).toBe("In Bearbeitung");
    noteShopTime("Sat, 21 Nov 2026 17:00:00 GMT", readClocks());
    await flushPromises();
    expect(state(page)).toBe(LATER);
  });

  it("follows the lead time that arrives after it", async () => {
    useNuxtApp().payload.data[SHIPPING_METHODS_KEY] = undefined;
    // 30 minutes until it is known: the kitchen would start at 20:00
    at("20:05");
    const page = await listOf(orderOf("in_progress"));
    expect(state(page)).toBe("In Bearbeitung");
    useNuxtApp().payload.data[SHIPPING_METHODS_KEY] = [
      { id: "pickup", fulfillment: "pickup", leadTime: { minutes: 15 } },
    ];
    await flushPromises();
    expect(state(page)).toBe(LATER);
  });

  // pickup at 18:30, and nobody is in the kitchen before 18:20 (#707)
  it("says of an order for the next opening that it was received", async () => {
    const interval = { opens: { minutes: 1100 }, closes: { minutes: 1320 } };
    mocks.schedule = {
      timeZone: "Europe/Berlin",
      openingHours: { intervals: [{ weekday: 6, interval }] },
      holidays: [],
    };
    const page = await listOf(orderOf("in_progress", 1110));
    expect(state(page)).toBe("Erhalten · Wunschabholzeit: 18:30 Uhr");
    at("18:20");
    vi.advanceTimersByTime(60_000);
    await flushPromises();
    expect(state(page)).toBe("In Bearbeitung");
  });

  it("does not take the kitchen back when the hours arrive after it", async () => {
    const live = ref<unknown>(null);
    mocks.schedule = live;
    const page = await listOf(orderOf("in_progress", 1110));
    expect(state(page)).toBe("In Bearbeitung");
    const interval = { opens: { minutes: 1100 }, closes: { minutes: 1320 } };
    live.value = {
      timeZone: "Europe/Berlin",
      openingHours: { intervals: [{ weekday: 6, interval }] },
      holidays: [],
    };
    await flushPromises();
    expect(state(page)).toBe("In Bearbeitung");
  });

  it("tells each order by itself", async () => {
    const page = await listOf(orderOf("in_progress"), {
      ...orderOf("in_progress", 1110),
      id: "order-2",
    });
    const [later, now] = page.findAll("li").map((row) => row.text());
    expect(later).toContain(LATER);
    expect(now).toContain("In Bearbeitung");
  });
});

/**
 * An order for a later day (#694), placed on Saturday 21 November for
 * Tuesday 24 November, 18:30. The same words in the list, on the order's own
 * page and among its facts.
 *
 * | the page is open              | the wished time           | the state     |
 * | ----------------------------- | ------------------------- | ------------- |
 * | before that day               | Dienstag, 24. November,   | Erhalten      |
 * |                               | 18:30 Uhr                 |               |
 * | on that day, over midnight    | 18:30 Uhr                 | until 17:45   |
 * |                               |                           | Erhalten      |
 * | after that day                | with the day again        | as it is      |
 * | the device is in another zone | the restaurant's day      | the same      |
 */
describe("an order for a later day (#694)", () => {
  const later = (status: OrderStatus = "in_progress") =>
    ({
      ...orderOf(status, 1110),
      wishedTime: { date: "2026-11-24", time: { minutes: 1110 } },
      isForLaterDay: true,
    }) as Order;
  const DAY = "Dienstag, 24. November, 18:30 Uhr";
  const pass = async (instant: string) => {
    vi.setSystemTime(new Date(instant));
    vi.advanceTimersByTime(60_000);
    await flushPromises();
  };

  it("has its day in the list, except on that day", async () => {
    const page = await listOf(later());
    expect(state(page)).toBe(`Erhalten · Wunschabholzeit: ${DAY}`);
    await pass("2026-11-24T00:01:00+01:00");
    expect(state(page)).toBe("Erhalten · Wunschabholzeit: 18:30 Uhr");
    await pass("2026-11-24T17:50:00+01:00");
    expect(state(page)).toBe("In Bearbeitung");
  });

  it("goes by the restaurant's day, not the device's", async () => {
    // still Monday in Berlin, Tuesday in Asia; and the other way round
    vi.setSystemTime(new Date("2026-11-23T23:30:00+01:00"));
    expect(state(await listOf(later()))).toContain(DAY);
    vi.setSystemTime(new Date("2026-11-24T00:30:00+01:00"));
    expect(state(await listOf(later()))).not.toContain("Dienstag");
  });

  it("has it on the order's own page", async () => {
    mocks.order.mockReturnValue(later());
    const page = await mountSuspended(OrderConfirmation, {
      props: { orderId: "order-1", kind: "success" },
    });
    await vi.waitFor(() =>
      expect(page.find('[role="status"][aria-atomic]').exists()).toBe(true),
    );
    const box = page.get('[aria-labelledby="bestellung-stand"]');
    expect(box.text()).toContain(`Wunschabholzeit: ${DAY}`);
    expect(box.get('[role="status"]').text()).toContain("Erhalten");
    const facts = page.get('[aria-labelledby="bestellung-details"]');
    expect(facts.text()).toContain(DAY);
    await pass("2026-11-24T00:01:00+01:00");
    expect(box.text()).toContain("Wunschabholzeit: 18:30 Uhr");
    await pass("2026-11-25T09:00:00+01:00");
    expect(box.text()).toContain(DAY);
  });
});

describe("the facts of an order without its state above", () => {
  it.each([
    ["for later", 1260, "Erhalten"],
    ["for now", 1110, "In Bearbeitung"],
  ])("name the state: %s", async (_, wished, text) => {
    const facts = await mountSuspended(OrderDetail, {
      props: { order: orderOf("in_progress", wished) },
    });
    expect(facts.get("dl").text()).toContain(`Status${text}`);
  });
});
