import { flushPromises } from "@vue/test-utils";
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computed, ref } from "vue";
import Summary from "~/components/Checkout/Summary.vue";
import { shownLines } from "~/utils/shownLines";
import type { Cart } from "../../shared/domain";
import { cart, cartLine } from "../support/cart";
import { eur } from "../support/dishes";

// The checkout with its real time field (#653): what the guest is told at
// the press depends on what the field does with the new clock.
const { state, mocks } = vi.hoisted(() => ({
  state: {
    schedule: null as unknown,
    lead: null as null | Record<
      "fulfillment" | "shownFulfillment" | "leadTime",
      { value: unknown }
    >,
    cart: null as null | { value: unknown },
    acceptsOrders: true,
  },
  mocks: {
    placeOrder: vi.fn(),
    navigateTo: vi.fn(),
    checkAcceptsOrders: vi.fn(),
  },
}));

mockNuxtImport("useServiceSchedule", () => () => ({
  schedule: ref(state.schedule),
}));
mockNuxtImport("useOpeningHoursData", () => () => ({
  isLoaded: ref(true),
  isLoading: ref(false),
  hasFailed: ref(false),
  retry: vi.fn(),
}));
// one method for the page and its time field
mockNuxtImport("useShippingLeadTime", () => () => {
  state.lead ??= {
    fulfillment: ref("delivery"),
    shownFulfillment: ref("delivery"),
    leadTime: ref(30),
  };
  return { ...state.lead, isMethodKnown: ref(true) };
});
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
mockNuxtImport("usePlaceOrder", () => () => ({
  placeOrder: mocks.placeOrder,
}));
mockNuxtImport("useCartData", () => () => ({
  cart: (state.cart ??= ref(null)),
  total: computed(
    () =>
      (state.cart!.value as Cart | null)?.total ?? {
        amountMinor: 1200,
        currency: "EUR",
      },
  ),
  isEmpty: ref(false),
  isUnsure: ref(false),
  refresh: vi.fn().mockResolvedValue(undefined),
}));
mockNuxtImport("useCustomer", () => () => ({ isLoggedIn: ref(false) }));
mockNuxtImport("useShopConfig", () => () => ({
  acceptsOrders: ref(state.acceptsOrders),
  timeZone: ref("Europe/Berlin"),
  refresh: vi.fn(),
  checkAcceptsOrders: mocks.checkAcceptsOrders,
}));
mockNuxtImport("navigateTo", () => mocks.navigateTo);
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

/** 17:00 to 01:00, split at midnight as the domain keeps it. */
const NIGHT = open([0, 60], [1020, 1440]);

const HOLIDAY = { id: "h", firstDay: "2026-11-19", lastDay: "2026-11-19" };

/** On 19 November, or `20T00:32` on the day after. */
const setTime = (time: string) =>
  vi.setSystemTime(
    new Date(`2026-11-${time.includes("T") ? time : `19T${time}`}:20+01:00`),
  );

async function checkoutAt(time: string) {
  state.lead = null;
  mocks.checkAcceptsOrders.mockReset().mockResolvedValue(true);
  setTime(time);
  const wrapper = await mountSuspended(Summary, {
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
  return wrapper;
}
type Checkout = Awaited<ReturnType<typeof checkoutAt>>;

const field = (page: Checkout) =>
  page.get<HTMLInputElement>('input[type="time"]');
/** Lunch is chosen, a time in it typed or not, and the page reloaded. */
async function reloadedAt(time: string, typed: string | null) {
  const before = await checkoutAt(time);
  for (const index of [1, 0]) {
    await before.findAll('[role="radio"]')[index]!.trigger("click");
  }
  if (typed) await field(before).setValue(typed);
  before.unmount();
  return checkoutAt(time);
}
const press = async (page: Checkout) => {
  await page
    .findAll("button")
    .find((button) => button.text() === "Zahlungspflichtig bestellen")!
    .trigger("click");
  await flushPromises();
};
const orderedFor = () =>
  mocks.placeOrder.mock.calls.map(([order]) => order.wishedTime);
const isTold = (page: Checkout) =>
  page.text().includes("Ihre Bestellung wurde noch nicht aufgegeben");

/**
 * A press orders the time shown, or nothing (#687). "Holds": the server
 * takes it, i.e. it is in the same opening and not before now plus the lead
 * time, with 5 minutes of grace. With one opening a day and with several.
 *
 * | event                   | before the press  | during its checks | after, the order is out |
 * | ----------------------- | ----------------- | ----------------- | ----------------------- |
 * | the clock moves on, the | ordered           | ordered           | ordered                 |
 * | time shown holds        |                   |                   |                         |
 * | the clock moves on, it  | told, the field   | told, the field   | the server refuses:     |
 * | holds no longer         | has the earliest  | has the earliest  | told                    |
 * | the same, the guest     | told, it stays    | told, it stays    | the server refuses:     |
 * | typed it (#708)         | and says why      | and says why      | told, the same          |
 * | its opening is over     | asked, no press   | told and asked    | the server refuses:     |
 * |                         | (unseen: told)    |                   | told and asked          |
 * | another method, it      | ordered           | ordered           | ordered                 |
 * | holds                   |                   |                   |                         |
 * | another method, it      | the field has the | told, the field   | the server refuses:     |
 * | holds no longer         | earliest, ordered | has the earliest  | told                    |
 * | the same, typed (#708)  | it stays and says | told, it stays    | the server refuses:     |
 * |                         | why, no press     | and says why      | told, the same          |
 * | the guest's change      | the new one is    | told, nothing     | the one pressed for is  |
 * |                         | ordered           | ordered           | ordered                 |
 */
describe("the press on a checkout from the background (#653)", () => {
  beforeEach(() => {
    sessionStorage.clear();
    useNuxtApp().payload.data["shop-config"] = {
      acceptsOrders: true,
    };
    mocks.placeOrder.mockReset();
    mocks.placeOrder.mockResolvedValue({ order: { id: "1" } });
    mocks.navigateTo.mockReset();
    // the timers of a tab in the background stand still
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["one opening a day", ONCE],
    ["two openings", TWICE],
  ])("says that the time has moved on, with %s", async (_, schedule) => {
    state.schedule = schedule;
    const page = await checkoutAt("12:00");
    expect(field(page).element.value).toBe("12:30");
    setTime("12:12");
    await press(page);
    expect(mocks.placeOrder).not.toHaveBeenCalled();
    expect(field(page).element.value).toBe("12:45");
    expect(isTold(page)).toBe(true);
    expect(page.text()).toContain("Frühestens möglich ist jetzt 12:45 Uhr");

    // the next press orders for the time shown
    await press(page);
    expect(isTold(page)).toBe(false);
    expect(mocks.placeOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        wishedTime: { date: "2026-11-19", time: "12:45" },
      }),
    );
  });

  it.each([
    ["filled in", null],
    ["typed", "12:30"],
  ])(
    "goes on after a refusal for the time on a reloaded page: %s (#692)",
    async (_, typed) => {
      state.schedule = TWICE;
      const page = await reloadedAt("12:00", typed);
      setTime("12:12");
      await press(page);
      expect(mocks.placeOrder).not.toHaveBeenCalled();
      expect(page.text()).toContain("Frühestens möglich ist jetzt 12:45 Uhr");
      if (typed) {
        // the guest's own stays until they choose another one (#708)
        expect(page.text()).toContain("Zu früh. Frühestens ab 12:42.");
        expect(label(page)).toContain(ASKED);
        await field(page).setValue("12:45");
      }
      expect(field(page).element.value).toBe("12:45");
      expect(isTold(page)).toBe(!typed);
      await press(page);
      expect(mocks.placeOrder).toHaveBeenCalledOnce();
      expect(orderedFor()[0].time).toBe("12:45");
      // ordered: nothing of it is left for the next one
      expect(sessionStorage).toHaveLength(0);
    },
  );

  /**
   * A time typed with one opening a day, on the page after a reload (#716):
   *
   * | event                        | the field      | kept for the tab |
   * | ---------------------------- | -------------- | ---------------- |
   * | order placed                 | -              | nothing          |
   * | the next order               | the earliest   | nothing          |
   * | order refused, a new reload  | the typed one  | the typed one    |
   * | order already placed         | -              | nothing          |
   */
  describe("a time typed before a reload with one opening a day (#716)", () => {
    const typedAndReloaded = async () => {
      state.schedule = ONCE;
      const before = await checkoutAt("12:00");
      await field(before).setValue("13:00");
      before.unmount();
      return checkoutAt("12:02");
    };

    it("is ordered, and nothing is left for the next order", async () => {
      const page = await typedAndReloaded();
      await press(page);
      expect(orderedFor()).toEqual([{ date: "2026-11-19", time: "13:00" }]);
      expect(sessionStorage).toHaveLength(0);
      page.unmount();
      expect(field(await checkoutAt("12:04")).element.value).toBe("12:35");
    });

    it("stays when the order is refused, also after a reload", async () => {
      const page = await typedAndReloaded();
      setTime("12:42");
      await press(page);
      expect(isTold(page)).toBe(true);
      expect(mocks.placeOrder).not.toHaveBeenCalled();
      page.unmount();
      const again = await checkoutAt("12:42");
      // this DOM empties a field with a time out of its range, no browser does
      expect(sessionStorage.getItem("shopbite-wished-time")).toContain("13:00");
      expect(again.text()).toContain("Zu früh. Frühestens ab 13:12.");
      expect(label(again)).toContain(ASKED);
    });

    it("is gone once the order turns out to be placed already", async () => {
      const page = await typedAndReloaded();
      mocks.placeOrder.mockRejectedValueOnce({
        data: { data: { code: "order_already_placed" } },
      });
      await press(page);
      expect(mocks.placeOrder).toHaveBeenCalledOnce();
      expect(sessionStorage).toHaveLength(0);
      page.unmount();
      expect(field(await checkoutAt("12:04")).element.value).toBe("12:35");
    });
  });

  it("takes the message back once the guest chooses", async () => {
    state.schedule = ONCE;
    const page = await checkoutAt("12:00");
    setTime("12:12");
    await press(page);
    await field(page).setValue("13:30");
    expect(isTold(page)).toBe(false);
  });

  it.each([
    ["one opening a day", ONCE],
    ["two openings", TWICE],
  ])(
    "takes the message back when another method makes the time possible, with %s",
    async (_, schedule) => {
      state.schedule = schedule;
      const page = await checkoutAt("12:00");
      await field(page).setValue("12:35");
      setTime("12:12");
      await press(page);
      expect(isTold(page)).toBe(true);
      expect(mocks.placeOrder).not.toHaveBeenCalled();
      switchTo("pickup", 15);
      await flushPromises();
      expect(isTold(page)).toBe(false);
      await press(page);
      expect(orderedFor()).toEqual([{ date: "2026-11-19", time: "12:35" }]);
    },
  );

  // the server refused what this page holds possible: only a choice helps
  it("keeps the message when only the server refused the time", async () => {
    state.schedule = ONCE;
    mocks.placeOrder.mockRejectedValueOnce({
      data: { data: { code: "outside_ordering_window" } },
    });
    const page = await checkoutAt("12:00");
    await field(page).setValue("12:35");
    await press(page);
    expect(isTold(page)).toBe(true);
    switchTo("pickup", 15);
    await flushPromises();
    switchTo("delivery", 45);
    await flushPromises();
    switchTo("pickup", 15);
    await flushPromises();
    expect(isTold(page)).toBe(true);
  });

  it("names the earliest time of the moment while the message stands", async () => {
    state.schedule = TWICE;
    const page = await checkoutAt("12:00");
    setTime("12:12");
    await press(page);
    setTime("12:27");
    vi.advanceTimersByTime(10_000);
    await flushPromises();
    expect(field(page).element.value).toBe("13:00");
    expect(page.text()).toContain("Frühestens möglich ist jetzt 13:00 Uhr");
  });

  /** The answer to the press's first question takes this long. */
  const during = (change: () => void) =>
    mocks.checkAcceptsOrders.mockImplementationOnce(async () => {
      change();
      await flushPromises();
      return true;
    });

  /** The clock of the open page moves on to this time. */
  const pass = async (time: string) => {
    setTime(time);
    vi.advanceTimersByTime(10_000);
    await flushPromises();
  };
  const TODAY = "2026-11-19";
  const switchTo = (fulfillment: "delivery" | "pickup", minutes: number) => {
    state.lead!.shownFulfillment.value = fulfillment;
    state.lead!.fulfillment.value = fulfillment;
    state.lead!.leadTime.value = minutes;
  };

  describe.each([
    ["one opening a day", ONCE],
    ["two openings", TWICE],
  ])("with %s", (_, schedule) => {
    beforeEach(() => {
      state.schedule = schedule;
    });

    it.each([
      ["12:01", "12:30"],
      ["12:05", "12:30"],
    ])("orders the time shown when it holds at %s", async (now, time) => {
      // unseen before the press
      const page = await checkoutAt("12:00");
      setTime(now);
      await press(page);
      expect(orderedFor()).toEqual([{ date: TODAY, time }]);

      // the field's preselection moves on during the checks
      mocks.placeOrder.mockClear();
      const other = await checkoutAt("12:00");
      during(() => {
        setTime(now);
        vi.advanceTimersByTime(10_000);
      });
      await press(other);
      expect(orderedFor()).toEqual([{ date: TODAY, time }]);
    });

    it("orders no other time when the one shown is over during the checks", async () => {
      const page = await checkoutAt("12:00");
      during(() => {
        setTime("12:45");
        vi.advanceTimersByTime(10_000);
      });
      await press(page);
      expect(mocks.placeOrder).not.toHaveBeenCalled();
      expect(page.text()).toContain("Frühestens möglich ist jetzt 13:15 Uhr");
      await press(page);
      expect(orderedFor()).toEqual([{ date: TODAY, time: "13:15" }]);
    });

    it("orders the time shown by a method picked meanwhile that is fast enough", async () => {
      const page = await checkoutAt("12:00");
      // the save lands during the checks, and pickup would be possible sooner
      during(() => switchTo("pickup", 15));
      await press(page);
      expect(orderedFor()).toEqual([{ date: TODAY, time: "12:30" }]);
    });

    it("tells when a method picked meanwhile takes too long for it", async () => {
      const page = await checkoutAt("12:00");
      switchTo("pickup", 15);
      await flushPromises();
      expect(field(page).element.value).toBe("12:15");
      during(() => switchTo("delivery", 30));
      await press(page);
      expect(mocks.placeOrder).not.toHaveBeenCalled();
      expect(page.text()).toContain("Frühestens möglich ist jetzt 12:30 Uhr");
      await press(page);
      expect(orderedFor()).toEqual([{ date: TODAY, time: "12:30" }]);
    });

    it("orders the earliest time of a method picked before the press", async () => {
      const page = await checkoutAt("12:00");
      switchTo("pickup", 15);
      await flushPromises();
      await press(page);
      expect(orderedFor()).toEqual([{ date: TODAY, time: "12:15" }]);
    });

    it("orders nothing when the guest changes the time during the checks", async () => {
      const page = await checkoutAt("12:00");
      const input = field(page);
      during(() => void input.setValue("13:30"));
      await press(page);
      expect(mocks.placeOrder).not.toHaveBeenCalled();
      expect(page.text()).toContain("Die Zeit hat sich geändert");
      await press(page);
      expect(orderedFor()).toEqual([{ date: TODAY, time: "13:30" }]);
    });

    it("leaves the guest's new time alone when the clock moves on too", async () => {
      const page = await checkoutAt("11:50");
      const input = field(page);
      during(() => {
        void input.setValue("12:30");
        setTime("12:01");
      });
      await press(page);
      expect(page.text()).toContain("Die Zeit hat sich geändert");
      expect(input.element.value).toBe("12:30");
      await press(page);
      expect(orderedFor()).toEqual([{ date: TODAY, time: "12:30" }]);
    });

    it("orders the time pressed for when the guest changes it after that", async () => {
      const page = await checkoutAt("12:00");
      const input = field(page);
      mocks.placeOrder.mockImplementationOnce(async () => {
        await input.setValue("13:30");
        return { order: { id: "1" } };
      });
      await press(page);
      expect(orderedFor()).toEqual([{ date: TODAY, time: "12:30" }]);
      expect(mocks.navigateTo).toHaveBeenCalled();
    });
  });

  const label = (page: Checkout) =>
    page.findAll("button").map((button) => button.text());
  const ASKED = "Bitte eine Zeit wählen";
  const CLOSED = "Wir haben aktuell leider geschlossen";
  const isAsked = (page: Checkout) =>
    page.text().includes("Bitte wählen Sie eine neue.");

  describe("when the opening of the time shown is over", () => {
    it.each([
      ["last night's, preselected", NIGHT, "20T00:20", null, "20T00:32"],
      ["last night's, typed", NIGHT, "20T00:20", "00:55", "20T00:32"],
      ["a day's, on the day after", ONCE, "18:00", "19:15", "20T09:00"],
      ["lunch", TWICE, "13:50", null, "14:05"],
    ])(
      "asks on an open page and waits: %s",
      async (_, schedule, opened, typed, now) => {
        state.schedule = schedule;
        const page = await checkoutAt(opened);
        if (typed) await field(page).setValue(typed);
        await pass(now);
        expect(isAsked(page)).toBe(true);
        expect(field(page).element.value).toBe("");
        expect(label(page)).toContain(ASKED);
        expect(label(page)).not.toContain(CLOSED);
        expect(label(page)).not.toContain("Zahlungspflichtig bestellen");

        // still asked while the time typed is none
        await field(page).setValue("16:00");
        if (schedule !== ONCE) expect(label(page)).toContain(ASKED);
        await field(page).setValue("18:30");
        await press(page);
        expect(orderedFor()).toEqual([
          { date: `2026-11-${now.includes("T") ? 20 : 19}`, time: "18:30" },
        ]);
      },
    );

    it.each([
      ["last night's", NIGHT, "20T00:20", null, "20T00:32", "17:00"],
      // the same time is today's again: another evening
      [
        "last night's, an hour later",
        NIGHT,
        "20T00:20",
        null,
        "20T01:30",
        "17:00",
      ],
      [
        "a day's, on the day after",
        ONCE,
        "18:00",
        "19:15",
        "20T12:00",
        "12:30",
      ],
      ["lunch", TWICE, "13:50", null, "14:05", "17:30"],
    ])(
      "orders nothing at the press and asks: %s",
      async (_, schedule, opened, typed, now, earliest) => {
        state.schedule = schedule;
        // unseen before the press, and during its checks
        for (const isDuring of [false, true]) {
          mocks.placeOrder.mockClear();
          const page = await checkoutAt(opened);
          if (typed) await field(page).setValue(typed);
          if (isDuring) during(() => setTime(now));
          else setTime(now);
          await press(page);
          expect(mocks.placeOrder).not.toHaveBeenCalled();
          expect(page.text()).toContain(
            `Frühestens möglich ist jetzt ${earliest} Uhr`,
          );
          expect(isAsked(page)).toBe(true);
          expect(field(page).element.value).toBe("");
          expect(label(page)).toContain(ASKED);
        }
      },
    );

    it("asks when only the server knew", async () => {
      state.schedule = NIGHT;
      const page = await checkoutAt("20T00:20");
      mocks.placeOrder.mockImplementationOnce(async () => {
        setTime("20T00:32");
        throw Object.assign(new Error("409"), {
          statusCode: 409,
          data: { data: { code: "outside_ordering_window" } },
        });
      });
      vi.spyOn(console, "error").mockImplementationOnce(() => {});
      await press(page);
      expect(page.text()).toContain("Frühestens möglich ist jetzt 17:00 Uhr");
      expect(isAsked(page)).toBe(true);
      expect(label(page)).toContain(ASKED);
    });

    it("preselects the next opening on a page opened then", async () => {
      state.schedule = NIGHT;
      const page = await checkoutAt("20T00:32");
      expect(isAsked(page)).toBe(false);
      expect(field(page).element.value).toBe("17:00");
      await press(page);
      expect(orderedFor()).toEqual([{ date: "2026-11-20", time: "17:00" }]);
    });

    it("says that it is closed when none is left", async () => {
      state.schedule = ONCE;
      const page = await checkoutAt("21:20");
      await pass("21:40");
      expect(isAsked(page)).toBe(false);
      expect(label(page)).toContain(CLOSED);
    });
  });

  /**
   * The button without a valid time (#692): "closed" only when it is.
   *
   * | the shop                  | the time                | the button      |
   * | ------------------------- | ----------------------- | --------------- |
   * | an opening is left        | typed, not possible     | choose a time   |
   * | the same, another method  | the same                | choose a time   |
   * | an opening is left        | the field was emptied   | choose a time   |
   * | the last one has ended    | none, or a typed one    | closed          |
   * | a holiday, a day off      | none                    | closed          |
   * | paused, an opening left   | none, or a typed one    | takes no orders |
   */
  describe("the button without a valid time", () => {
    /** This DOM empties a field with a time out of its range, no browser does. */
    const type = async (page: Checkout, time: string) => {
      Object.defineProperty(field(page).element, "value", {
        value: time,
        writable: true,
      });
      await field(page).trigger("input");
    };
    const says = (page: Checkout, text: string) => {
      expect(label(page)).toContain(text);
      expect(label(page)).not.toContain(text === ASKED ? CLOSED : ASKED);
      expect(label(page)).not.toContain("Zahlungspflichtig bestellen");
    };

    it.each([
      ["one opening", ONCE, "23:00"],
      ["one opening, too early", ONCE, "12:05"],
      ["two openings", TWICE, "16:00"],
      ["one opening, emptied", ONCE, ""],
    ])("asks for a time while open: %s", async (_, schedule, time) => {
      state.schedule = schedule;
      const page = await checkoutAt("12:00");
      await type(page, time);
      says(page, ASKED);
    });

    it("still asks after another method, until the time is possible", async () => {
      state.schedule = ONCE;
      const page = await checkoutAt("12:00");
      await type(page, "23:00");
      switchTo("pickup", 15);
      await flushPromises();
      expect(field(page).element.value).toBe("23:00");
      says(page, ASKED);
      await type(page, "13:00");
      expect(label(page)).toContain("Zahlungspflichtig bestellen");
    });

    it("says closed once the last opening ends with a wrong time", async () => {
      state.schedule = ONCE;
      const page = await checkoutAt("21:20");
      await type(page, "23:00");
      says(page, ASKED);
      await pass("21:50");
      says(page, CLOSED);
    });

    it.each([
      ["after the last opening", ONCE, "22:30"],
      ["on a day off", { ...ONCE, openingHours: { intervals: [] } }, "12:00"],
      ["on a holiday", { ...ONCE, holidays: [HOLIDAY] }, "12:00"],
    ])("says closed %s", async (_, schedule, now) => {
      state.schedule = schedule;
      says(await checkoutAt(now), CLOSED);
    });

    it("asks for no time while ordering is paused (#692)", async () => {
      state.schedule = ONCE;
      state.acceptsOrders = false;
      try {
        const page = await checkoutAt("12:00");
        await type(page, "23:00");
        says(
          page,
          "Es werden aktuell keine weiteren Bestellungen mehr aufgenommen",
        );
        expect(label(page)).not.toContain(ASKED);
      } finally {
        state.acceptsOrders = true;
      }
    });
  });

  /**
   * The shop changed the cart as well (#660). The answer is one, the cart's.
   * The time field goes on with the clock at once only where nobody chose
   * the time or its opening is over: a time the guest chose is never changed
   * by a press that says nothing of it. "Holds" as above, with the grace.
   *
   * | the time, at the press or   | the time field   | the next press       |
   * | during it                   |                  |                      |
   * | --------------------------- | ---------------- | -------------------- |
   * | the guest's, it holds       | as it was        | orders both as shown |
   * | the guest's, it holds no    | as it was        | says so, the field   |
   * | longer                      |                  | too, and keeps it    |
   * | preselected, the clock      | has the earliest | orders both as shown |
   * | moves on                    |                  |                      |
   * | the guest changes it        | the guest's new  | orders both as shown |
   * | its opening is over         | asks, the button | orders both as shown |
   * |                             | waits for a time |                      |
   * | none is left today: the answer is that, the change is at the dish      |
   *
   * The field's own look at the clock moves a time too early on when nobody
   * chose it, with and without a press; the guest's stays and says why (#708).
   */
  describe("when the cart changed as well", () => {
    const [soup, cake] = [
      cartLine({ id: "soup", name: "Suppe", totalPrice: eur(600) }),
      cartLine({ id: "cake", name: "Kuchen", totalPrice: eur(600) }),
    ];
    const BEFORE = cart({ lines: [soup!, cake!], total: eur(1200) });
    const changes = () => useState<unknown[]>("cart-changes", () => []);
    const isGone = {
      code: "dish_unavailable",
      subjectId: "cake",
      subjectName: "Kuchen",
    };
    const CART_TOLD = "Bitte prüfen Sie Ihren Warenkorb";
    const NONE_LEFT = "Für heute nehmen wir keine Bestellungen mehr an";
    const TOTAL_TOLD = "Bitte prüfen Sie die neue Gesamtsumme";

    /** What the page has after its next load of the cart. */
    type Change = { told: unknown[]; total: number; answer: string };
    const sure: Change = { told: [isGone], total: 600, answer: "„Kuchen“" };
    const unsure: Change = { told: [], total: 1200, answer: CART_TOLD };
    const otherTotal: Change = { told: [], total: 600, answer: TOTAL_TOLD };
    const load = ({ told, total }: Change) => {
      state.cart!.value = cart({ lines: [soup!], total: eur(total) });
      changes().value = told;
    };

    beforeEach(() => {
      (state.cart ??= ref<unknown>(null)).value = BEFORE;
      changes().value = [];
    });
    afterEach(() => {
      state.cart!.value = null;
      changes().value = [];
    });

    const refuse = (differs: string[], change: () => void) =>
      mocks.placeOrder.mockImplementationOnce(async () => {
        change();
        throw Object.assign(new Error("409"), {
          statusCode: 409,
          data: { data: { code: "order_not_as_shown", details: { differs } } },
        });
      });

    describe.each([
      ["the page's own check", false],
      ["the server", true],
    ])("and %s finds it", (_, isRefused) => {
      describe.each([
        ["a dish is gone", sure],
        ["who changed it is not certain", unsure],
        ["only the total tells", otherTotal],
      ])("%s", (_, change) => {
        const pressMeanwhile = async (
          page: Checkout,
          now: string,
          choose = () => {},
          answer = change.answer,
        ) => {
          const happen = () => {
            load(change);
            setTime(now);
            choose();
          };
          if (isRefused) {
            vi.spyOn(console, "error").mockImplementationOnce(() => {});
            const isOtherTotal = change.total !== 1200;
            refuse(isOtherTotal ? ["total", "lines"] : ["lines"], happen);
          } else during(happen);
          await press(page);
          expect(mocks.placeOrder).toHaveBeenCalledTimes(isRefused ? 1 : 0);
          mocks.placeOrder.mockClear();
          // one answer, and it is the cart's
          expect(
            page.text().split("Ihre Bestellung wurde noch nicht aufgegeben"),
          ).toHaveLength(2);
          expect(page.text()).toContain(answer);
        };
        const orders = async (page: Checkout, date: string, time: string) => {
          await press(page);
          expect(mocks.placeOrder).toHaveBeenCalledOnce();
          expect(mocks.placeOrder).toHaveBeenCalledWith({
            wishedTime: { date, time },
            shown: expect.objectContaining({
              total: eur(change.total),
              lines: shownLines([soup!]),
            }),
          });
        };

        it.each([
          ["the guest's time holds", "13:00", "12:12", "13:00", ONCE],
          ["the guest's time holds", "13:00", "12:12", "13:00", TWICE],
          ["the guest's time just holds", "12:30", "12:01", "12:30", ONCE],
          ["the guest's time just holds", "12:30", "12:04", "12:30", ONCE],
          ["the guest's time just holds", "12:30", "12:04", "12:30", TWICE],
          ["the time has moved on", null, "12:12", "12:45", ONCE],
          ["the time has moved on", null, "12:12", "12:45", TWICE],
        ])(
          "and %s: orders both on the next press (%s, %s, %s)",
          async (_, typed, now, time, schedule) => {
            state.schedule = schedule;
            const page = await checkoutAt("12:00");
            if (typed) await field(page).setValue(typed);
            await pressMeanwhile(page, now);
            expect(field(page).element.value).toBe(time);
            await orders(page, TODAY, time);
          },
        );

        // the states of the time after a reload: DeliveryTimeSelect.test.ts
        it.each([
          ["filled in, it has moved on", null, "12:45"],
          ["typed, it holds", "13:00", "13:00"],
        ])(
          "after a reload: orders both on the next press (%s)",
          async (_, typed, time) => {
            state.schedule = TWICE;
            const page = await reloadedAt("12:00", typed);
            await pressMeanwhile(page, "12:12");
            expect(field(page).element.value).toBe(time);
            await orders(page, TODAY, time);
          },
        );

        it.each([
          ["one opening", ONCE],
          ["two openings", TWICE],
        ])(
          "and the guest's time holds no longer: the next press says so (%s)",
          async (_, schedule) => {
            state.schedule = schedule;
            const page = await checkoutAt("12:00");
            await field(page).setValue("12:30");
            await pressMeanwhile(page, "12:12");
            expect(field(page).element.value).toBe("12:30");
            await press(page);
            expect(mocks.placeOrder).not.toHaveBeenCalled();
            expect(page.text()).toContain(
              "Frühestens möglich ist jetzt 12:45 Uhr",
            );
            // it stays the guest's, with the reason (#708)
            expect(page.text()).toContain("Zu früh. Frühestens ab 12:42.");
            expect(label(page)).toContain(ASKED);
            await field(page).setValue("12:45");
            await orders(page, TODAY, "12:45");
          },
        );

        it("and none is left today: says that instead of asking to order again", async () => {
          state.schedule = ONCE;
          const page = await checkoutAt("21:20");
          await pressMeanwhile(page, "21:50", undefined, NONE_LEFT);
          expect(page.text()).not.toContain("bestellen Sie dann erneut");
          expect(label(page)).toContain(CLOSED);
        });

        it("and the guest changes the time: orders both on the next press", async () => {
          state.schedule = TWICE;
          const page = await checkoutAt("12:00");
          const input = field(page);
          const choose = () => void input.setValue("13:30");
          await pressMeanwhile(page, "12:12", choose);
          expect(input.element.value).toBe("13:30");
          await orders(page, TODAY, "13:30");
        });

        it.each([
          ["lunch", TWICE, "13:50", null, "14:05"],
          ["the day's only one", ONCE, "18:00", "19:15", "20T09:00"],
        ])(
          "and its opening is over: asks for a time, then orders both (%s)",
          async (_, schedule, opened, typed, now) => {
            state.schedule = schedule;
            const page = await checkoutAt(opened);
            if (typed) await field(page).setValue(typed);
            await pressMeanwhile(page, now);
            expect(isAsked(page)).toBe(true);
            expect(field(page).element.value).toBe("");
            expect(label(page)).toContain(ASKED);
            expect(label(page)).not.toContain("Zahlungspflichtig bestellen");
            await field(page).setValue("18:30");
            const date = `2026-11-${now.includes("T") ? 20 : 19}`;
            await orders(page, date, "18:30");
          },
        );
      });
    });
  });

  it("does not scroll again when only the time in its message goes on", async () => {
    state.schedule = TWICE;
    const page = await checkoutAt("12:00");
    during(() => {
      setTime("12:45");
      vi.advanceTimersByTime(10_000);
    });
    const scroll = vi
      .spyOn(Element.prototype, "scrollIntoView")
      .mockImplementation(() => {});
    vi.stubGlobal("requestAnimationFrame", (run: () => void) => run());
    await press(page);
    expect(page.text()).toContain("Frühestens möglich ist jetzt 13:15 Uhr");
    expect(scroll).toHaveBeenCalled();
    scroll.mockClear();
    setTime("13:00");
    vi.advanceTimersByTime(10_000);
    await flushPromises();
    expect(page.text()).toContain("Frühestens möglich ist jetzt 13:30 Uhr");
    expect(scroll).not.toHaveBeenCalled();
    scroll.mockRestore();
    vi.unstubAllGlobals();
  });

  it("does not ask for a time when none is left", async () => {
    state.schedule = TWICE;
    const page = await checkoutAt("22:20");
    setTime("22:50");
    await press(page);
    expect(isTold(page)).toBe(true);
    expect(page.text()).toContain("nehmen wir keine Bestellungen mehr an");
    expect(page.text()).not.toContain("neue Zeit");
  });
});

describe("the chosen time above the order button (#653)", () => {
  const line = (page: Checkout) => page.find("#kasse-gewaehlte-zeit");

  beforeEach(() => {
    sessionStorage.clear();
    state.schedule = TWICE;
    mocks.placeOrder.mockReset();
    mocks.placeOrder.mockResolvedValue({ order: { id: "1" } });
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("follows the choice, is read with the button and is forgotten after the order", async () => {
    const page = await checkoutAt("12:00");
    expect(line(page).text()).toBe("Lieferung heute Mittag, 12:30 Uhr");
    await page.findAll('[role="radio"]')[1]!.trigger("click");
    await field(page).setValue("19:15");
    expect(line(page).text()).toBe("Lieferung heute Abend, 19:15 Uhr");
    expect(
      page
        .findAll("button")
        .find((button) => button.text() === "Zahlungspflichtig bestellen")!
        .attributes("aria-describedby"),
    ).toBe("kasse-gewaehlte-zeit");
    expect(sessionStorage).toHaveLength(1);
    await press(page);
    expect(mocks.placeOrder).toHaveBeenCalled();
    expect(sessionStorage).toHaveLength(0);
  });

  it("says when no valid time is chosen", async () => {
    const page = await checkoutAt("12:00");
    await field(page).setValue("16:00");
    expect(line(page).text()).toBe("Noch keine gültige Zeit gewählt");
  });

  it("is there only on a day with several openings", async () => {
    state.schedule = ONCE;
    expect(line(await checkoutAt("12:00")).exists()).toBe(false);
  });
});
