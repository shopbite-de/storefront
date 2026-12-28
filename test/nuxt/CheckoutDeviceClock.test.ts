import { flushPromises } from "@vue/test-utils";
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ref, type Ref } from "vue";
import Summary from "~/components/Checkout/Summary.vue";
import StoreStatus from "~/components/Footer/StoreStatus.vue";
import { forgetShopTime, noteShopTime, readClocks } from "~/utils/shopClock";

/**
 * The checkout on a device with a wrong clock (#682), with its real time
 * field. The hours may be in the page before the first live answer tells the
 * shop's time, so the form can show what the device believes for a moment.
 *
 * | state                                 | what the guest gets                |
 * | ------------------------------------- | ---------------------------------- |
 * | clock wrong, the time arrives         | the shop's earliest time, orders   |
 * | the time arrives only with the press  | orders, or is told once (#653 on)  |
 * | open for hours, or back from a sleep  | the current earliest time          |
 * | clock put right on the open page      | nothing changes                    |
 * | about a minute off, answers vary      | one time, not two in turn (#685)   |
 * | the shop's midnight passes            | the shop's new day                 |
 * | the shop is closed                    | no order, whatever the device says |
 * | a time remembered for the evening     | stays, nothing is asked again      |
 * | a time chosen on this page            | stays as long as it is possible    |
 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const { state, mocks } = vi.hoisted(() => ({
  state: { schedule: null as unknown, now: null as null | Ref<unknown> },
  mocks: { placeOrder: vi.fn(), checkAcceptsOrders: vi.fn() },
}));

mockNuxtImport("useServiceSchedule", () => () => ({
  schedule: (state.now ??= ref(state.schedule)),
}));
mockNuxtImport("useOpeningHoursData", () => () => ({
  isLoaded: ref(true),
  isLoading: ref(false),
  hasFailed: ref(false),
  retry: vi.fn(),
}));
mockNuxtImport("useShippingLeadTime", () => () => ({
  fulfillment: ref("delivery"),
  shownFulfillment: ref("delivery"),
  leadTime: ref(30),
  isMethodKnown: ref(true),
}));
mockNuxtImport("useCheckoutMethods", () => () => ({
  selection: ref({ shippingMethodId: "sm1", paymentMethodId: "pm1" }),
  selectedShippingMethod: ref({ id: "sm1", name: "Lieferung" }),
  confirmSelection: vi.fn().mockResolvedValue(true),
  selectedPaymentMethod: ref(null),
  paymentReplacement: ref(null),
  forgetPaymentReplacement: vi.fn(),
  refreshSelection: vi.fn().mockResolvedValue(undefined),
  followShown: () => () => ({
    shippingMethodId: "sm1",
    paymentMethodId: "pm1",
  }),
}));
mockNuxtImport("useCheckoutOrderer", () => () => ({
  orderer: ref({ customer: { guest: true } }),
  refresh: vi.fn().mockResolvedValue(undefined),
}));
mockNuxtImport("usePlaceOrder", () => () => ({ placeOrder: mocks.placeOrder }));
mockNuxtImport("useCartData", () => () => ({
  cart: ref(null),
  total: ref({ amountMinor: 1200, currency: "EUR" }),
  isEmpty: ref(false),
  isUnsure: ref(false),
  refresh: vi.fn().mockResolvedValue(undefined),
}));
mockNuxtImport("useCustomer", () => () => ({ isLoggedIn: ref(false) }));
mockNuxtImport("useShopConfig", () => () => ({
  acceptsOrders: ref(true),
  config: ref({ acceptsOrders: true }),
  timeZone: ref("Europe/Berlin"),
  refresh: vi.fn(),
  checkAcceptsOrders: mocks.checkAcceptsOrders,
}));
mockNuxtImport("navigateTo", () => vi.fn());
mockNuxtImport("useTrackEvent", () => () => ({ trackOrder: vi.fn() }));
mockNuxtImport("useCheckoutMethodGuard", () => () => ({
  isShippingMethodBlocked: ref(false),
  isPaymentMethodBlocked: ref(false),
  ensureAvailableCheckoutMethods: vi.fn().mockResolvedValue(true),
}));

const open = (...hours: [number, number][]) => ({
  timeZone: "Europe/Berlin",
  openingHours: {
    intervals: [1, 2, 3, 4, 5, 6, 7].flatMap((weekday) =>
      hours.map(([opens, closes]) => ({
        weekday,
        interval: { opens: { minutes: opens }, closes: { minutes: closes } },
      })),
    ),
  },
  holidays: [],
});
const ONCE = open([660, 1320]);
const TWICE = open([690, 870], [1050, 1380]);
const NIGHT = open([0, 120], [1080, 1440]);

/** The shop's time, how wrong the device is, the clock nobody can set. */
let real = 0;
let wrong = 0;
let steady = 0;
const setClocks = () => vi.setSystemTime(real + wrong);
/** Time goes on; in its last minute the page's timers run. */
async function pass(ms: number) {
  real += ms - MINUTE;
  steady += ms - MINUTE;
  setClocks();
  vi.advanceTimersByTime(MINUTE);
  real += MINUTE;
  steady += MINUTE;
  await flushPromises();
}
const screen = vi.spyOn(document, "visibilityState", "get");
function show(state: "hidden" | "visible") {
  screen.mockReturnValue(state);
  document.dispatchEvent(new Event("visibilitychange"));
}
/** The phone is locked: no timer runs, the steady clock may stand still. */
async function sleep(ms: number) {
  show("hidden");
  real += ms;
  setClocks();
  show("visible");
  await flushPromises();
}
async function answer() {
  noteShopTime(new Date(real).toUTCString(), readClocks());
  await flushPromises();
}

async function checkout(options: {
  at: string;
  wrong: number;
  schedule: unknown;
  laterToday?: boolean;
}) {
  forgetShopTime();
  real = Date.parse(`2026-11-19T${options.at}:20+01:00`);
  wrong = options.wrong;
  setClocks();
  state.schedule = options.schedule;
  state.now = null;
  useNuxtApp().payload.data["shop-config"] = {
    acceptsOrders: true,
    ...(options.laterToday && { laterToday: true }),
  };
  const page = await mountSuspended(Summary, {
    global: {
      stubs: {
        UserDetail: true,
        CheckoutLoginOrRegister: true,
        CheckoutPaymentAndDelivery: true,
        CheckoutVoucherInput: true,
        QuickView: true,
      },
    },
  });
  await flushPromises();
  return page;
}
type Checkout = Awaited<ReturnType<typeof checkout>>;

const field = (page: Checkout) =>
  page.get<HTMLInputElement>('input[type="time"]').element;
const button = (page: Checkout) =>
  page
    .findAll("button")
    .find((one) => one.text() === "Zahlungspflichtig bestellen");
const press = async (page: Checkout) => {
  await button(page)!.trigger("click");
  await flushPromises();
};
const ordered = () =>
  mocks.placeOrder.mock.calls.map(([order]) => order.wishedTime);

beforeEach(() => {
  sessionStorage.clear();
  mocks.placeOrder.mockReset().mockResolvedValue({ order: { id: "1" } });
  mocks.checkAcceptsOrders.mockReset().mockResolvedValue(true);
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.spyOn(performance, "now").mockImplementation(
    // the timers move the device's clock too
    () => steady + Date.now() - real - wrong,
  );
  show("visible");
});
afterEach(() => {
  vi.useRealTimers();
  vi.mocked(performance.now).mockRestore();
  forgetShopTime();
  useNuxtApp().payload.data["shop-config"] = undefined;
});

describe.each([
  ["with orders for later today", true],
  ["without", false],
])("a checkout on a device with a wrong clock, %s", (_, laterToday) => {
  const CLOCKS = [
    ["right", 0],
    ["10 minutes slow", -10 * MINUTE],
    ["10 minutes fast", 10 * MINUTE],
    ["3 hours slow", -3 * HOUR],
    ["3 hours fast", 3 * HOUR],
    ["12 hours fast", 12 * HOUR],
  ] as const;

  it.each(CLOCKS)("orders for the shop's earliest time: %s", async (_, off) => {
    const page = await checkout({
      at: "12:00",
      wrong: off,
      schedule: TWICE,
      laterToday,
    });
    await answer();
    expect(field(page).value).toBe("12:30");
    expect(page.text()).toContain("ab 12:30");
    expect(page.text()).not.toContain("wählen Sie eine neue");
    if (laterToday) {
      expect(page.get("#kasse-gewaehlte-zeit").text()).toBe(
        "Lieferung heute Mittag, 12:30 Uhr",
      );
      expect(page.findAll('[role="radio"][aria-checked="true"]')).toHaveLength(
        1,
      );
    }
    await press(page);
    expect(ordered()).toEqual([{ date: "2026-11-19", time: "12:30" }]);
  });

  it.each(CLOCKS)(
    "orders with the second press at the latest when only the press learns the time: %s",
    async (_, off) => {
      const page = await checkout({
        at: "12:00",
        wrong: off,
        schedule: ONCE,
        laterToday,
      });
      mocks.checkAcceptsOrders.mockImplementation(async () => {
        await answer();
        return true;
      });
      // 12 hours fast the device believes in the day after
      await press(page);
      if (laterToday && off) {
        expect(ordered()).toEqual([]);
        expect(field(page).value).toBe("12:30");
        expect(page.text()).toMatch(
          /Frühestens möglich ist jetzt 12:30 Uhr|Die Zeit hat sich geändert/,
        );
        await press(page);
      }
      expect(ordered()).toEqual([{ date: "2026-11-19", time: "12:30" }]);
    },
  );

  it.each(CLOCKS)("shows current times after hours: %s", async (_, off) => {
    const page = await checkout({
      at: "12:00",
      wrong: off,
      schedule: ONCE,
      laterToday,
    });
    await answer();
    await pass(4 * HOUR);
    expect(field(page).value).toBe("16:30");
  });

  it.each(CLOCKS)("shows current times after a sleep: %s", async (_, off) => {
    const page = await checkout({
      at: "12:00",
      wrong: off,
      schedule: ONCE,
      laterToday,
    });
    await answer();
    await sleep(2 * HOUR);
    expect(field(page).value).toBe("14:30");
  });

  it("changes nothing when the clock is put right on the open page", async () => {
    const page = await checkout({
      at: "12:00",
      wrong: -3 * HOUR,
      schedule: TWICE,
      laterToday,
    });
    await answer();
    wrong = 0;
    await pass(MINUTE);
    expect(field(page).value).toBe("12:35");
    await answer();
    await press(page);
    expect(ordered()).toEqual([{ date: "2026-11-19", time: "12:35" }]);
  });

  it.each([
    ["slow", -MINUTE, "12:01", "12:35"],
    ["fast", MINUTE, "12:00", "12:30"],
  ])("keeps to one time with a clock a minute %s", async (_, off, at, time) => {
    const page = await checkout({
      at,
      wrong: off,
      schedule: ONCE,
      laterToday,
    });
    const shown = [field(page).value];
    for (let index = 0; index < 8; index++) {
      const late = index % 2 ? 1_000 : -1_000;
      noteShopTime(new Date(real + late).toUTCString(), readClocks());
      // the checkout looks at the clock every 10 seconds
      real += 1_000;
      steady += 1_000;
      setClocks();
      vi.advanceTimersByTime(0);
      show("visible");
      await flushPromises();
      shown.push(field(page).value);
    }
    const changes = shown.filter((time, at) => at && time !== shown[at - 1]);
    expect(changes).toEqual([time]);
  });

  it.each(CLOCKS)(
    "orders for the shop's day at midnight: %s",
    async (_, off) => {
      const page = await checkout({
        at: "23:20",
        wrong: off,
        schedule: NIGHT,
        laterToday,
      });
      await answer();
      await pass(50 * MINUTE);
      await answer();
      expect(field(page).value).toBe("00:40");
      await press(page);
      expect(ordered()).toEqual([{ date: "2026-11-20", time: "00:40" }]);
    },
  );

  it.each([
    ["3 hours slow", -3 * HOUR],
    ["12 hours slow", -12 * HOUR],
    ["12 hours fast", 12 * HOUR],
  ])("takes no order when the shop is closed: %s", async (_, off) => {
    const page = await checkout({
      at: "23:10",
      wrong: off,
      schedule: TWICE,
      laterToday,
    });
    await answer();
    expect(field(page).value).toBe("");
    expect(button(page)).toBeUndefined();
  });
});

describe("a time the guest chose, on a device with a wrong clock", () => {
  it.each([
    ["10 minutes slow", -10 * MINUTE],
    ["3 hours slow", -3 * HOUR],
    ["12 hours fast", 12 * HOUR],
    ["a day slow", -24 * HOUR],
  ])("is taken up after a reload: %s", async (_, off) => {
    const first = await checkout({
      at: "12:00",
      wrong: off,
      schedule: TWICE,
      laterToday: true,
    });
    await answer();
    await first.findAll('[role="radio"]')[1]!.trigger("click");
    await first.get('input[type="time"]').setValue("19:15");
    first.unmount();
    const kept = { ...sessionStorage };

    const page = await checkout({
      at: "12:01",
      wrong: off,
      schedule: TWICE,
      laterToday: true,
    });
    await answer();
    expect(field(page).value).toBe("19:15");
    expect(page.get("#kasse-gewaehlte-zeit").text()).toBe(
      "Lieferung heute Abend, 19:15 Uhr",
    );
    // and after the next one
    expect({ ...sessionStorage }).toEqual(kept);
  });

  it("stays when the shop's time arrives after it", async () => {
    const page = await checkout({
      at: "12:00",
      wrong: -10 * MINUTE,
      schedule: TWICE,
      laterToday: true,
    });
    await page.get('input[type="time"]').setValue("13:30");
    await answer();
    expect(field(page).value).toBe("13:30");
  });
});

describe("the opening state on a device with a wrong clock", () => {
  it.each([
    ["3 hours slow", -3 * HOUR],
    ["3 hours fast", 3 * HOUR],
    ["12 hours fast", 12 * HOUR],
  ])("is the shop's: %s", async (_, off) => {
    forgetShopTime();
    state.now = null;
    state.schedule = TWICE;
    real = Date.parse("2026-11-19T12:00:20+01:00");
    wrong = off;
    setClocks();
    const footer = await mountSuspended(StoreStatus);
    expect(footer.text()).not.toContain("14:30");
    await answer();
    expect(footer.text()).toContain("14:30");
    await pass(3 * HOUR);
    expect(footer.text()).toContain("17:30");
  });
});
