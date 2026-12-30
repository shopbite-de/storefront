import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime";
import { flushPromises } from "@vue/test-utils";
import { defineComponent, h, ref } from "vue";
import { useOrderStatus } from "~/composables/useOrderStatus";
import { SHIPPING_METHODS_KEY } from "~/composables/useShippingMethods";
import { forgetShopTime, noteShopTime, readClocks } from "~/utils/shopClock";
import type { Order, OrderStatus } from "../../shared/domain";

/**
 * The state of an order on an open page (#647): what the guest sees and when
 * the next request goes out.
 *
 * | state               | page        | last answer          | shown          | next request                    |
 * | ------------------- | ----------- | -------------------- | -------------- | ------------------------------- |
 * | open, in_progress   | visible     | ok                   | its state      | 15 s after the answer           |
 * | open, in_progress   | visible     | running (slow)       | last known     | none before it ends (30 s most) |
 * | open, in_progress   | visible     | failed 1, 2, 3 …     | last known     | after 30, 60, 60 … s            |
 * | the same, for a     | visible     | ok, failed           | last known     | 5 minutes after the answer;     |
 * | later day (#694),   |             |                      |                | the usual pauses from an hour   |
 * | kitchen > 60 min    |             |                      |                | before the kitchen starts       |
 * | away                | coming back | any                  | last known     | at once, as above               |
 * | any                 | any         | 404, session ended   | last known     | never                           |
 * | any                 | any         | older than a newer   | the newer      | as the newer says               |
 * | open, in_progress   | hidden      | any                  | last known     | none                            |
 * | open, in_progress   | coming back | ok, failed           | last known     | at once, 15 s after the last    |
 * |                     |             |                      |                | request at the earliest         |
 * | open, in_progress   | coming back | running for < 15 s   | last known     | none before it ends             |
 * | open, in_progress   | coming back | running for >= 15 s  | last known     | at once; the old one is given   |
 * |                     |             |                      |                | up, its answer ignored          |
 * | completed, cancelled| any         | any                  | its state      | never                           |
 * | the same, 3 h past  | visible     | any                  | last known     | none                            |
 * | the same, 3 h past  | coming back | none since the end   | last known     | at once, then never             |
 * | the same, 3 h past  | coming back | ok since the end     | its state      | never                           |
 *
 * The 15 s are counted by a clock nobody can set (`performance.now()`). It
 * may stand still while the device sleeps, so a page that comes back also
 * believes the device's clock when that says more time has passed.
 *
 * "3 h past" and "for later" go by the shop's time (#685), which comes with
 * the answers: the page's own for the order, the repeated ones, and the live
 * ones of the shop's data. On a device with a wrong clock:
 *
 * | the shop's time is      | while the page               | then it                          |
 * | ----------------------- | ---------------------------- | -------------------------------- |
 * | in the first answer     | opens                        | is like one with a right clock   |
 * | in a later answer: the  | asks, or waits to ask        | goes on; if it is past, it stops |
 * | order is not past       | waits for a running answer   | goes on when that has ended      |
 * |                         | stopped, visible             | asks at once, 15 s after the     |
 * |                         |                              | last request at the earliest     |
 * |                         | stopped, hidden              | asks when the guest comes back   |
 * |                         | stopped, read since the      | goes on, and is read once more   |
 * |                         | device's end                 | after the shop's end             |
 * |                         | has a final state, or lost   | asks nothing                     |
 * |                         | its session                  |                                  |
 * | in a later answer: past | asks                         | stops; an approximate time ends  |
 * | in no order's answer    | reads a hotspot's login page | goes by what it knew             |
 *
 * | time shown         | open, in_progress | the same, 3 h past | completed | cancelled |
 * | ------------------ | ----------------- | ------------------ | --------- | --------- |
 * | wished             | yes               | yes                | yes       | no        |
 * | approximate        | yes               | no                 | no        | no        |
 */
const NOW = new Date("2026-11-21T17:00:00Z"); // 18:00 in Berlin

// `$fetch` is a Nuxt auto-import (bound at module load)
const { fetched, hours } = vi.hoisted(() => ({
  fetched: vi.fn(),
  // every page has them; null: not known
  hours: { current: null as unknown },
}));
mockNuxtImport("$fetch", () => fetched);
mockNuxtImport("useServiceSchedule", () => () => ({
  schedule: ref(hours.current),
}));
let visibility: DocumentVisibilityState = "visible";

const orderOf = (status: OrderStatus, values: Partial<Order> = {}): Order =>
  ({
    id: "order-1",
    status,
    placedAt: NOW.toISOString(),
    wishedTime: { date: "2026-11-21", time: { minutes: 18 * 60 + 30 } },
    shippingMethod: { id: "delivery", name: "Lieferung" },
    fulfillment: "delivery",
    ...values,
  }) as Order;

const failure = (statusCode: number, code?: string) =>
  Object.assign(new Error(String(statusCode)), {
    statusCode,
    data: code ? { data: { code } } : undefined,
  });

type Followed = ReturnType<typeof useOrderStatus>;
let page: Followed & { unmount: () => void };

async function open(first: Order | null) {
  const order = ref<Order | null>(first);
  let used!: Followed;
  const wrapper = await mountSuspended(
    defineComponent({
      setup() {
        used = useOrderStatus("order-1", order, ref("Europe/Berlin"));
        return () => h("p");
      },
    }),
  );
  page = { ...used, unmount: () => wrapper.unmount() };
  return { ...page, order };
}

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

function show(state: DocumentVisibilityState) {
  visibility = state;
  document.dispatchEvent(new Event("visibilitychange"));
}
const cachePage = () => window.dispatchEvent(new Event("pagehide"));
const restorePage = () =>
  window.dispatchEvent(
    Object.assign(new Event("pageshow"), { persisted: true }),
  );

/** An answer that comes when the test says so. */
function late() {
  let answer!: (value: Order) => void;
  let signal: AbortSignal | undefined;
  fetched.mockImplementationOnce(
    (_: string, options: { signal: AbortSignal }) => {
      signal = options.signal;
      return new Promise((resolve) => (answer = resolve));
    },
  );
  return {
    answer: (value: Order) => answer(value),
    isAborted: () => signal?.aborted,
  };
}

beforeEach(() => {
  // loaded by the page before
  useNuxtApp().payload.data[SHIPPING_METHODS_KEY] = [
    { id: "delivery", fulfillment: "delivery", leadTime: { minutes: 30 } },
  ];
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(
    () => visibility,
  );
  fetched.mockReset();
  fetched.mockImplementation(async () => orderOf("open"));
});

afterEach(() => {
  page?.unmount();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function followed(first: Order | null) {
  // mounting needs the real timers
  const opened = await open(null);
  vi.useFakeTimers({
    toFake: ["Date", "performance", "setTimeout", "clearTimeout"],
    now: NOW,
  });
  opened.order.value = first;
  await flushPromises();
  return opened;
}

describe("a page whose order is not there", () => {
  // a hotspot's login page answers 200 too
  it.each([
    ["still loading", null],
    ["no order", "<html>Log in</html>" as unknown as Order],
  ])("has no state to show and never asks: %s", async (_, first) => {
    const { status, isForLater } = await followed(first);
    show("hidden");
    show("visible");
    await pass(3_600_000);
    expect(status.value).toBeNull();
    expect(isForLater.value).toBe(false);
    expect(fetched).not.toHaveBeenCalled();
  });
});

// before the state of an order came to every shop, its answer had a mark
// in shops that followed it: old servers still answer during a deploy
describe("answers of an old and a new server in turn", () => {
  it.each([
    ["with the mark first", true],
    ["without it first", false],
  ])("are the same to the page: %s", async (_, isMarked) => {
    const marked = (value: Order) =>
      ({ ...value, followsStatus: true }) as Order;
    const [first, second] = isMarked
      ? [marked, (value: Order) => value]
      : [(value: Order) => value, marked];
    const { status } = await followed(first(orderOf("open")));
    expect(status.value).toBe("open");
    fetched.mockImplementationOnce(async () => second(orderOf("in_progress")));
    await pass(15_000);
    expect(status.value).toBe("in_progress");
    fetched.mockImplementationOnce(async () => first(orderOf("completed")));
    await pass(15_000);
    expect(status.value).toBe("completed");
    expect(fetched).toHaveBeenCalledTimes(2);
  });
});

describe("a visible page", () => {
  it.each(["open", "in_progress"] as const)(
    "asks every 15 seconds while the order is %s",
    async (state) => {
      fetched.mockImplementation(async () => orderOf(state));
      const { status } = await followed(orderOf(state));
      expect(status.value).toBe(state);
      await pass(14_999);
      expect(fetched).toHaveBeenCalledTimes(0);
      await pass(1);
      expect(fetched).toHaveBeenCalledTimes(1);
      await pass(60_000);
      expect(fetched).toHaveBeenCalledTimes(5);
      // the existing route, read only, never sent twice by the client
      expect(fetched).toHaveBeenLastCalledWith(
        "/api/orders/order-1",
        expect.objectContaining({ retry: 0 }),
      );
      expect(fetched.mock.lastCall![1]).not.toHaveProperty("method");
    },
  );

  it("shows the new state, also a step back", async () => {
    const { status } = await followed(orderOf("open"));
    for (const state of ["in_progress", "open"] as const) {
      fetched.mockImplementationOnce(async () => orderOf(state));
      await pass(15_000);
      expect(status.value).toBe(state);
    }
  });

  it.each(["completed", "cancelled"] as const)(
    "stops for good once the order is %s",
    async (state) => {
      const { status } = await followed(orderOf("in_progress"));
      fetched.mockImplementation(async () => orderOf(state));
      await pass(15_000);
      expect(status.value).toBe(state);
      show("hidden");
      show("visible");
      await pass(3_600_000);
      expect(fetched).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["completed", "cancelled"] as const)(
    "never asks about an order that is %s from the start",
    async (state) => {
      const { status } = await followed(orderOf(state));
      await pass(3_600_000);
      expect(status.value).toBe(state);
      expect(fetched).not.toHaveBeenCalled();
    },
  );
});

describe("a slow answer", () => {
  it("lets no second request go out, and ends by itself", async () => {
    const { status } = await followed(orderOf("in_progress"));
    const slow = late();
    await pass(15_000);
    await pass(30_000);
    expect(slow.isAborted()).toBe(true);
    // given up is a failure: the next one waits longer
    await pass(29_999);
    expect(fetched).toHaveBeenCalledTimes(1);
    await pass(1);
    expect(fetched).toHaveBeenCalledTimes(2);
    expect(status.value).toBe("open");
    // the old answer comes after the new one
    slow.answer(orderOf("cancelled"));
    await flushPromises();
    expect(status.value).toBe("open");
  });

  // a locked phone, a frozen tab: its connection may be dead
  it("is given up when the guest comes back 15 seconds into it", async () => {
    const { status } = await followed(orderOf("open"));
    const slow = late();
    await pass(15_000);
    show("hidden");
    await pass(14_000);
    show("visible");
    // it may still be answered, and it is too early for another
    expect(slow.isAborted()).toBe(false);
    expect(fetched).toHaveBeenCalledTimes(1);
    show("hidden");
    await pass(1_000);
    fetched.mockImplementation(async () => orderOf("in_progress"));
    show("visible");
    expect(slow.isAborted()).toBe(true);
    expect(fetched).toHaveBeenCalledTimes(2);
    await flushPromises();
    expect(status.value).toBe("in_progress");
    slow.answer(orderOf("cancelled"));
    await flushPromises();
    expect(status.value).toBe("in_progress");
    // no failure: the usual pace goes on, with one request
    await pass(14_999);
    expect(fetched).toHaveBeenCalledTimes(2);
    await pass(1);
    expect(fetched).toHaveBeenCalledTimes(3);
  });

  it("counts when it comes in time; the pause starts after it", async () => {
    const { status } = await followed(orderOf("open"));
    const slow = late();
    await pass(15_000 + 20_000);
    slow.answer(orderOf("in_progress"));
    await flushPromises();
    expect(status.value).toBe("in_progress");
    await pass(14_999);
    expect(fetched).toHaveBeenCalledTimes(1);
    await pass(1);
    expect(fetched).toHaveBeenCalledTimes(2);
  });
});

describe("a failed answer", () => {
  it.each([
    ["the network", failure(0)],
    ["Shopware away", failure(503, "backend_unavailable")],
    // a proxy during a deploy, not the storefront: the session lives on
    ["a proxy's 404", failure(404)],
  ])("keeps the last state and asks less often: %s", async (_, error) => {
    fetched.mockRejectedValue(error);
    const { status } = await followed(orderOf("in_progress"));
    await pass(15_000);
    expect(fetched).toHaveBeenCalledTimes(1);
    let asked = 1;
    for (const pause of [30_000, 60_000, 60_000]) {
      await pass(pause - 1);
      expect(fetched).toHaveBeenCalledTimes(asked);
      await pass(1);
      expect(fetched).toHaveBeenCalledTimes(++asked);
      expect(status.value).toBe("in_progress");
    }
    // an answer again: the usual pace
    fetched.mockImplementation(async () => orderOf("in_progress"));
    await pass(60_000);
    await pass(15_000);
    expect(fetched).toHaveBeenCalledTimes(asked + 2);
  });

  it("is one that is no order (a hotspot's login page)", async () => {
    fetched.mockResolvedValue("<html>Log in</html>");
    const { status } = await followed(orderOf("in_progress"));
    await pass(15_000);
    expect(status.value).toBe("in_progress");
    await pass(29_999);
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["not_found", 404],
    ["unauthenticated", 401],
  ])("ends the questions with the session (%s)", async (code, statusCode) => {
    fetched.mockRejectedValue(failure(statusCode, code));
    const { status, expected } = await followed(
      orderOf("in_progress", { wishedTime: null }),
    );
    await pass(15_000);
    show("hidden");
    await pass(60_000);
    show("visible");
    await pass(3_600_000);
    expect(expected.value).toMatchObject({ time: "18:30", isOver: false });
    // back the next day: "ca. 18:30" is gone, and still nothing is asked
    show("hidden");
    await pass(24 * 3_600_000);
    show("visible");
    await pass(60_000);
    expect(expected.value).toMatchObject({ isOver: true });
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(status.value).toBe("in_progress");
  });
});

describe("a hidden page", () => {
  it("does not ask; back again it asks at once", async () => {
    const { status } = await followed(orderOf("open"));
    show("hidden");
    await pass(600_000);
    expect(fetched).not.toHaveBeenCalled();
    fetched.mockImplementation(async () => orderOf("in_progress"));
    show("visible");
    await flushPromises();
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(status.value).toBe("in_progress");
    await pass(15_000);
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it("opened in the background waits until it is seen", async () => {
    visibility = "hidden";
    await followed(orderOf("open"));
    await pass(60_000);
    expect(fetched).not.toHaveBeenCalled();
    show("visible");
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it("keeps 15 seconds between requests, however often the guest returns", async () => {
    await followed(orderOf("open"));
    await pass(15_000);
    expect(fetched).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 14; i++) {
      show("hidden");
      show("visible");
      await pass(1_000);
    }
    expect(fetched).toHaveBeenCalledTimes(1);
    await pass(1_000);
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it("keeps the 15 seconds when the device's clock is set back", async () => {
    await followed(orderOf("open"));
    await pass(15_000);
    vi.setSystemTime(new Date(NOW.getTime() - 3_600_000));
    await pass(5_000);
    show("hidden");
    show("visible");
    await pass(9_999);
    expect(fetched).toHaveBeenCalledTimes(1);
    await pass(1);
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it("asks at once after a sleep in which the page's clock stood still", async () => {
    await followed(orderOf("open"));
    const cut = late();
    await pass(15_000 + 2_000);
    show("hidden");
    // ten minutes later, and no timer or performance.now() went on
    vi.setSystemTime(new Date(Date.now() + 600_000));
    show("visible");
    expect(cut.isAborted()).toBe(true);
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it("asks at once on return, also after failures", async () => {
    fetched.mockRejectedValue(failure(503, "backend_unavailable"));
    await followed(orderOf("open"));
    await pass(15_000 + 30_000);
    expect(fetched).toHaveBeenCalledTimes(2);
    show("hidden");
    await pass(20_000);
    show("visible");
    expect(fetched).toHaveBeenCalledTimes(3);
  });
});

describe("a page restored by the back button", () => {
  it("gives the request of before up and asks again, once", async () => {
    const { status } = await followed(orderOf("open"));
    const before = late();
    await pass(15_000);
    show("hidden");
    cachePage();
    expect(before.isAborted()).toBe(true);
    await pass(60_000);
    expect(fetched).toHaveBeenCalledTimes(1);

    fetched.mockImplementation(async () => orderOf("in_progress"));
    // browsers differ in which of the two they send first
    visibility = "visible";
    restorePage();
    show("visible");
    await flushPromises();
    expect(fetched).toHaveBeenCalledTimes(2);
    expect(status.value).toBe("in_progress");
    before.answer(orderOf("cancelled"));
    await flushPromises();
    expect(status.value).toBe("in_progress");
    await pass(15_000);
    expect(fetched).toHaveBeenCalledTimes(3);
  });
});

describe("the end", () => {
  it("comes three hours after the order was due", async () => {
    // wished for 18:30, so until 21:30
    await followed(orderOf("open"));
    await pass(3.5 * 3_600_000 - 60_000);
    const asked = fetched.mock.calls.length;
    expect(asked).toBeGreaterThan(800);
    await pass(120_000);
    const last = fetched.mock.calls.length;
    await pass(3_600_000);
    expect(fetched).toHaveBeenCalledTimes(last);
  });

  // "in the kitchen" must not stay for good
  it("reads the state one last time when the guest comes back after it", async () => {
    const { status } = await followed(orderOf("in_progress"));
    show("hidden");
    await pass(5 * 3_600_000);
    expect(fetched).not.toHaveBeenCalled();
    // not read: the next return tries again, no timer does
    fetched.mockRejectedValueOnce(failure(503, "backend_unavailable"));
    show("visible");
    await pass(3_600_000);
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(status.value).toBe("in_progress");
    fetched.mockImplementation(async () => orderOf("open"));
    for (let i = 0; i < 3; i++) {
      show("hidden");
      await pass(60_000);
      show("visible");
      await pass(3_600_000);
    }
    expect(fetched).toHaveBeenCalledTimes(2);
    expect(status.value).toBe("open");
  });

  it("takes an approximate time back, never a wished one", async () => {
    const wished = await followed(orderOf("open"));
    await pass(5 * 3_600_000);
    expect(wished.expected.value).toMatchObject({ isOver: false });
    wished.unmount();
    vi.useRealTimers();
    // ordered at 18:00, 30 minutes for a delivery
    const soon = await followed(orderOf("open", { wishedTime: null }));
    expect(soon.expected.value).toEqual({
      time: "18:30",
      isApproximate: true,
      isOver: false,
    });
    await pass(3.5 * 3_600_000 + 60_000);
    expect(soon.expected.value).toMatchObject({ isOver: true });
  });

  it.each([
    ["completed", true],
    ["cancelled", true],
    ["in_progress", false],
  ] as const)(
    "an approximate time of an order %s is over: %s",
    async (state, isOver) => {
      const { expected } = await followed(orderOf(state, { wishedTime: null }));
      expect(expected.value).toMatchObject({ isOver });
    },
  );

  it("is over for an order of last week", async () => {
    await followed(
      orderOf("open", {
        placedAt: "2026-11-14T17:00:00Z",
        wishedTime: { date: "2026-11-14", time: { minutes: 1110 } },
      } as Partial<Order>),
    );
    // the page has just read it: nothing to ask on return either
    show("hidden");
    await pass(60_000);
    show("visible");
    await pass(60_000);
    expect(fetched).not.toHaveBeenCalled();
  });
});

describe("leaving the page", () => {
  it("stops everything", async () => {
    const { status, unmount } = await followed(orderOf("open"));
    const running = late();
    await pass(15_000);
    unmount();
    expect(running.isAborted()).toBe(true);
    running.answer(orderOf("cancelled"));
    await flushPromises();
    show("hidden");
    show("visible");
    restorePage();
    await pass(600_000);
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(status.value).toBe("open");
  });

  it("before the order is loaded starts nothing", async () => {
    const { order, unmount } = await open(null);
    unmount();
    order.value = orderOf("open");
    await flushPromises();
    show("visible");
    expect(fetched).not.toHaveBeenCalled();
  });
});

/**
 * An order for later today (#653), delivery takes 30 minutes. `isForLater`
 * until the wished time minus the lead time minus 30 minutes for the
 * kitchen; the words of the page (`Order/Status.vue`, `Confirmation.vue`):
 *
 * | state       | none or soon       | hours away                  | passed       |
 * | ----------- | ------------------ | --------------------------- | ------------ |
 * | open        | Erhalten, prepared | Erhalten, prepared in time  | as soon      |
 * |             | now                | for the wished time         |              |
 * | in_progress | In der Küche       | Erhalten, the same          | In der Küche |
 * | completed   | Fertig             | Fertig                      | Fertig       |
 * | cancelled   | Storniert          | Storniert                   | Storniert    |
 */
describe("an order for later today", () => {
  const evening = (status: OrderStatus) =>
    // 21:00, so the kitchen starts at 20:00: in two hours
    orderOf(status, {
      wishedTime: { date: "2026-11-21", time: { minutes: 21 * 60 } },
    } as Partial<Order>);
  const HOUR = 3_600_000;

  beforeEach(() => {
    fetched.mockImplementation(async () => evening("in_progress"));
  });

  it("ends by the clock, with the state it had", async () => {
    const { status, isForLater } = await followed(evening("in_progress"));
    expect(isForLater.value).toBe(true);
    await pass(2 * HOUR - 1_000);
    expect(isForLater.value).toBe(true);
    await pass(1_000);
    expect(isForLater.value).toBe(false);
    expect(status.value).toBe("in_progress");
  });

  it("ends also when the state can no longer be read", async () => {
    fetched.mockRejectedValue(failure(404, "not_found"));
    const { isForLater } = await followed(evening("in_progress"));
    await pass(2 * HOUR - 1_000);
    expect(isForLater.value).toBe(true);
    await pass(1_000);
    expect(isForLater.value).toBe(false);
  });

  it("ends when the guest comes back after it", async () => {
    const { isForLater } = await followed(evening("in_progress"));
    show("hidden");
    // the phone slept: no timer ran
    vi.setSystemTime(new Date(NOW.getTime() + 2 * HOUR));
    expect(isForLater.value).toBe(true);
    show("visible");
    expect(isForLater.value).toBe(false);
  });

  it("starts later for a method with a shorter lead time", async () => {
    useNuxtApp().payload.data[SHIPPING_METHODS_KEY] = [
      { id: "delivery", fulfillment: "pickup", leadTime: { minutes: 15 } },
    ];
    const { isForLater } = await followed(evening("open"));
    await pass(2 * HOUR);
    expect(isForLater.value).toBe(true);
    await pass(HOUR / 4);
    expect(isForLater.value).toBe(false);
  });

  it.each([
    ["wished for soon", orderOf("in_progress")],
    ["without a wished time", orderOf("in_progress", { wishedTime: null })],
    [
      "wished for a time that has passed",
      orderOf("in_progress", {
        wishedTime: { date: "2026-11-21", time: { minutes: 17 * 60 } },
      } as Partial<Order>),
    ],
  ])("is none: %s", async (_, first) => {
    const { isForLater } = await followed(first);
    expect(isForLater.value).toBe(false);
  });

  it("leaves no timer behind", async () => {
    const { unmount } = await followed(evening("open"));
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

/**
 * An order for the next opening (#707), which may be only minutes away: while
 * the restaurant is closed the kitchen has not started. It is 18:00, dinner
 * opens at 18:20, the order is for 18:30 and delivery takes 30 minutes.
 *
 * | the restaurant             | isForLater                              |
 * | -------------------------- | --------------------------------------- |
 * | closed                     | until it opens                          |
 * | open, for a later opening  | until that opens                        |
 * | closes before the opening  | the same                                |
 * | open                       | no                                      |
 * | its hours are not known    | no, as without them                     |
 * | they arrive, or change,    | no: "in the kitchen" is not taken back  |
 * | after "in the kitchen"     |                                         |
 */
describe("an order for the next opening", () => {
  const opens = (minutes: number) => {
    hours.current = {
      timeZone: "Europe/Berlin",
      openingHours: {
        intervals: [
          [690, 870],
          [minutes, 1320],
        ].map(([from, to]) => ({
          weekday: 6,
          interval: { opens: { minutes: from }, closes: { minutes: to } },
        })),
      },
      holidays: [],
    };
  };
  beforeEach(() => {
    fetched.mockImplementation(async () => orderOf("in_progress"));
  });
  afterEach(() => {
    hours.current = null;
  });

  it("is for later until the restaurant opens", async () => {
    opens(18 * 60 + 20);
    const { status, isForLater } = await followed(orderOf("in_progress"));
    expect(isForLater.value).toBe(true);
    await pass(20 * 60_000 - 1_000);
    expect(isForLater.value).toBe(true);
    await pass(1_000);
    expect(isForLater.value).toBe(false);
    expect(status.value).toBe("in_progress");
  });

  it("is for now while the restaurant is open", async () => {
    opens(17 * 60);
    const { isForLater } = await followed(orderOf("in_progress"));
    expect(isForLater.value).toBe(false);
  });

  it("is for now while nobody knows the hours", async () => {
    const { isForLater } = await followed(orderOf("in_progress"));
    expect(isForLater.value).toBe(false);
  });

  it("stays in the kitchen when the hours arrive or change", async () => {
    const live = ref<unknown>(null);
    hours.current = live;
    const { isForLater } = await followed(orderOf("in_progress"));
    expect(isForLater.value).toBe(false);
    opens(18 * 60 + 20);
    live.value = hours.current;
    await flushPromises();
    expect(isForLater.value).toBe(false);
  });

  it("is received until its opening, also over the end of another", async () => {
    // lunch until 18:05, dinner from 18:20
    opens(18 * 60 + 20);
    const { intervals } = (
      hours.current as {
        openingHours: { intervals: { interval: { closes: object } }[] };
      }
    ).openingHours;
    intervals[0]!.interval.closes = { minutes: 1085 };
    const { isForLater } = await followed(orderOf("in_progress"));
    expect(isForLater.value).toBe(true);
    await pass(10 * 60_000);
    expect(isForLater.value).toBe(true);
    await pass(10 * 60_000);
    expect(isForLater.value).toBe(false);
  });
});

describe("on a device with a wrong clock (#685)", () => {
  const HOUR = 3_600_000;
  /** How far the device is ahead of the shop. */
  let wrong = 0;
  const real = () => Date.now() - wrong;
  const since = () => real() - NOW.getTime();

  type Hooks = {
    onRequest?: () => void;
    onResponse?: (context: object) => void;
  };
  /** An answer as ofetch gives it, with the server's time or without. */
  const answers =
    (make: () => unknown, date: () => number | null = real) =>
    async (_: string, options: Hooks = {}) => {
      options.onRequest?.();
      const data = make();
      const time = date();
      const headers = new Headers(
        time === null ? {} : { date: new Date(time).toUTCString() },
      );
      options.onResponse?.({ response: { ok: true, headers, _data: data } });
      return data;
    };
  const withoutTime = (make: () => unknown) => answers(make, () => null);
  /** The live answers of the shop's data tell the time. */
  async function liveAnswer() {
    noteShopTime(new Date(real()).toUTCString(), readClocks());
    await flushPromises();
  }
  function setDevice(ahead: number) {
    const now = real();
    wrong = ahead;
    vi.setSystemTime(now + ahead);
  }

  /** The page as `Order/Confirmation.vue` has it: it loads its own order. */
  async function opened(ahead: number) {
    wrong = ahead;
    let used!: Followed;
    let load!: () => Promise<unknown>;
    const wrapper = await mountSuspended(
      defineComponent({
        setup() {
          const own = useOrder("order-1");
          load = own.load;
          used = useOrderStatus("order-1", own.order, ref("Europe/Berlin"));
          return () => h("p");
        },
      }),
    );
    page = { ...used, unmount: () => wrapper.unmount() };
    vi.useFakeTimers({
      toFake: ["Date", "performance", "setTimeout", "clearTimeout"],
      now: NOW.getTime() + ahead,
    });
    await load();
    await flushPromises();
    fetched.mockClear();
    return page;
  }

  // 18:30, or ordered at 18:00 with 30 minutes: until 21:30
  const soon = (status: OrderStatus) => orderOf(status, { wishedTime: null });
  // the kitchen starts at 20:00; until midnight
  const evening = (status: OrderStatus) =>
    orderOf(status, {
      wishedTime: { date: "2026-11-21", time: { minutes: 21 * 60 } },
    } as Partial<Order>);

  beforeEach(() => forgetShopTime());
  afterEach(() => forgetShopTime());

  describe("hours off", () => {
    /** What the guest sees and what is asked, by the shop's time. */
    async function walk(ahead: number, order: typeof soon) {
      forgetShopTime();
      fetched.mockReset();
      fetched.mockImplementation(
        answers(() => order(since() < HOUR ? "open" : "in_progress")),
      );
      const { status, expected, isForLater, unmount } = await opened(ahead);
      const seen: [number, unknown][] = [];
      const look = () => {
        const now = [status.value, isForLater.value, expected.value?.isOver];
        if (String(now) !== String(seen.at(-1)?.[1])) seen.push([since(), now]);
      };
      look();
      let requests = 0;
      let last = 0;
      while (since() < 8 * HOUR) {
        await pass(15_000);
        look();
        if (fetched.mock.calls.length > requests) last = since();
        requests = fetched.mock.calls.length;
      }
      unmount();
      vi.useRealTimers();
      return { seen, requests, last };
    }

    it.each([
      ["3 hours ahead, for the evening", 3 * HOUR, evening],
      ["3 hours behind, for the evening", -3 * HOUR, evening],
      ["3 hours ahead, for now", 3 * HOUR, soon],
      ["3 hours behind, for now", -3 * HOUR, soon],
    ])("is like one with a right clock: %s", async (_, ahead, order) => {
      const right = await walk(0, order);
      const isLater = order === evening;
      const end = order === evening ? 6 * HOUR : 3.5 * HOUR;
      expect(right.seen).toEqual([
        [0, ["open", isLater, false]],
        [HOUR, ["in_progress", isLater, false]],
        ...(isLater ? [[2 * HOUR, ["in_progress", false, false]]] : []),
        ...(order === soon ? [[end, ["in_progress", false, true]]] : []),
      ]);
      expect(right.last).toBe(end - 15_000);
      expect(await walk(ahead, order)).toEqual(right);
    });

    it("looks again when the time arrives later", async () => {
      fetched.mockImplementation(withoutTime(() => evening("in_progress")));
      const { isForLater } = await opened(3 * HOUR);
      // 21:00 on the device
      expect(isForLater.value).toBe(false);
      await liveAnswer();
      expect(isForLater.value).toBe(true);
      await pass(2 * HOUR);
      expect(isForLater.value).toBe(false);
      // the device believes in midnight since 21:00
      await pass(2 * HOUR);
      const asked = fetched.mock.calls.length;
      await pass(60_000);
      expect(fetched).toHaveBeenCalledTimes(asked + 4);
    });
  });

  /** 5 hours ahead, and the page's own answer had no time: it has stopped. */
  async function stopped() {
    fetched.mockImplementation(withoutTime(() => soon("open")));
    const opened5 = await opened(5 * HOUR);
    await pass(60_000);
    expect(fetched).not.toHaveBeenCalled();
    expect(opened5.expected.value).toMatchObject({ isOver: true });
    return opened5;
  }

  it("asks again at once when the time shows that it is not over", async () => {
    const { status, expected } = await stopped();
    fetched.mockImplementation(answers(() => soon("in_progress")));
    await liveAnswer();
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(status.value).toBe("in_progress");
    expect(expected.value).toMatchObject({ isOver: false });
    await pass(60_000);
    expect(fetched).toHaveBeenCalledTimes(5);
  });

  it("asks again no sooner than 15 seconds after the last request", async () => {
    fetched.mockImplementation(withoutTime(() => soon("open")));
    await opened(5 * HOUR);
    await pass(5_000);
    await liveAnswer();
    await pass(9_999);
    expect(fetched).not.toHaveBeenCalled();
    await pass(1);
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it("asks nothing while hidden, and at once when the guest comes back", async () => {
    const { expected } = await stopped();
    show("hidden");
    await liveAnswer();
    expect(expected.value).toMatchObject({ isOver: false });
    await pass(60_000);
    expect(fetched).not.toHaveBeenCalled();
    show("visible");
    expect(fetched).toHaveBeenCalledTimes(1);
    await pass(60_000);
    expect(fetched).toHaveBeenCalledTimes(5);
  });

  it("sends no second request while one is running", async () => {
    await stopped();
    const slow = late();
    await liveAnswer();
    expect(fetched).toHaveBeenCalledTimes(1);
    // the time moves again while it is under way
    setDevice(9 * HOUR);
    await liveAnswer();
    await pass(20_000);
    expect(fetched).toHaveBeenCalledTimes(1);
    slow.answer(soon("in_progress"));
    await pass(15_000);
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it("reads the state once more after the shop's end", async () => {
    // its first answer came after the end that the device believes in
    await stopped();
    // the rest of the evening nothing can be read
    fetched.mockRejectedValue(failure(503, "backend_unavailable"));
    await liveAnswer();
    await pass(60_000);
    expect(fetched.mock.calls.length).toBeGreaterThan(1);
    show("hidden");
    await pass(5 * HOUR);
    fetched.mockClear();
    fetched.mockImplementation(answers(() => soon("open")));
    show("visible");
    await pass(HOUR);
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a final state", answers(() => soon("completed"))],
    [
      "a lost session",
      async () => {
        throw failure(404, "not_found");
      },
    ],
  ])("never starts again after %s", async (_, end) => {
    await stopped();
    fetched.mockImplementation(end);
    await liveAnswer();
    expect(fetched).toHaveBeenCalledTimes(1);
    // the clock is set again, and the next answer tells the time
    for (const ahead of [30 * HOUR, -2 * HOUR]) {
      setDevice(ahead);
      await liveAnswer();
      show("hidden");
      await pass(60_000);
      show("visible");
      await pass(HOUR / 4);
    }
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it("stops when the time shows that it is over", async () => {
    // five hours ago in the shop, just now on the device
    const old = () => ({
      ...soon("in_progress"),
      placedAt: new Date(NOW.getTime() - 5 * HOUR).toISOString(),
    });
    fetched.mockImplementation(withoutTime(old));
    const { expected } = await opened(-5 * HOUR);
    await pass(15_000);
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(expected.value).toMatchObject({ isOver: false });
    await liveAnswer();
    expect(expected.value).toMatchObject({ isOver: true });
    await pass(HOUR);
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it("does not take the time from a hotspot's login page", async () => {
    fetched.mockImplementation(answers(() => soon("open")));
    await opened(5 * HOUR);
    fetched.mockImplementationOnce(
      answers(
        () => "<html>Log in</html>",
        () => real() + 24 * HOUR,
      ),
    );
    await pass(15_000);
    expect(fetched).toHaveBeenCalledTimes(1);
    await pass(30_000);
    expect(fetched).toHaveBeenCalledTimes(2);
  });
});

describe("an order for a later day (#694)", () => {
  const MINUTE = 60_000;
  const later = (minutes: number, date = "2026-11-23") =>
    orderOf("open", {
      wishedTime: { date, time: { minutes } },
      isForLaterDay: true,
    } as Partial<Order>);
  // Monday 18:30; the page is opened on Saturday 18:00

  it("is asked for every 5 minutes, at once for a guest who returns", async () => {
    fetched.mockImplementation(async () => later(1110));
    await followed(later(1110));
    await pass(5 * MINUTE - 1);
    expect(fetched).not.toHaveBeenCalled();
    await pass(1);
    expect(fetched).toHaveBeenCalledTimes(1);
    fetched.mockRejectedValueOnce(failure(503));
    await pass(5 * MINUTE);
    expect(fetched).toHaveBeenCalledTimes(2);
    await pass(5 * MINUTE);
    expect(fetched).toHaveBeenCalledTimes(3);
    show("hidden");
    await pass(MINUTE);
    show("visible");
    await flushPromises();
    expect(fetched).toHaveBeenCalledTimes(4);
  });

  it("is followed as usual from an hour before the kitchen starts", async () => {
    // past midnight: 01:00 on Sunday, the kitchen starts at 00:00
    const order = later(60, "2026-11-22");
    fetched.mockImplementation(async () => order);
    await followed(order);
    await pass(4 * 60 * MINUTE);
    const slow = fetched.mock.calls.length;
    expect(slow).toBeLessThanOrEqual(48);
    await pass(65 * MINUTE);
    fetched.mockClear();
    await pass(MINUTE);
    expect(fetched.mock.calls.length).toBeGreaterThanOrEqual(3);
  });
});
