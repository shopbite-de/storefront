import { flushPromises } from "@vue/test-utils";
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ref, type Ref } from "vue";
import { forgetShopTime, noteShopTime, readClocks } from "~/utils/shopClock";
import DeliveryTimeSelect from "~/components/Checkout/DeliveryTimeSelect.vue";
import Summary from "~/components/Checkout/Summary.vue";
import { eur } from "../support/dishes";

/**
 * The checkout with orders for later days (#694), with its real time field.
 * 19 November 2026 is a Thursday. "Asks": no day or no time is chosen, the
 * button waits. No order ever moves to another day without the guest choosing
 * that: a choice that loses its day is asked for again, also after a reload
 * of the page that asks, until the guest chooses.
 *
 * | state                          | day        | time              | button |
 * | ------------------------------ | ---------- | ----------------- | ------ |
 * | A page opened                                                             |
 * | before or in an opening        | today      | the earliest      | orders |
 * | last night's still runs        | tonight    | the earliest      | orders |
 * | nothing left today, a holiday, | none       | none              | a day  |
 * | a closing day                  |            |                   |        |
 * | ordering is paused             | as above   | as above          | paused |
 * | no day has a time (lead time)  | no choice  | none              | closed |
 * | B the guest chooses                                                       |
 * | another day                    | that       | its first         | orders |
 * | another opening of it          | that       | first of that     | orders |
 * | a time in it, not in it        | that       | that              | orders, a time |
 * | C the choice is another day's, and then                                   |
 * | the page is reloaded           | stays      | stays             | orders |
 * | the clock moves on             | stays      | stays             | orders |
 * | midnight passes                | now "today"| stays             | orders |
 * | another method, still possible | stays      | stays             | orders |
 * | another method, too early now  | stays      | the first possible| orders |
 * | another method, not that day   | none       | none, asked again | a day/time |
 * | reloaded once that day is over | none       | none, asked again | a day  |
 * | the same, only in the opening  | none       | none, asked again | a day  |
 * | chosen today, and it is over   |            |                   |        |
 * | the limit is below it (a poll, | none       | none, asked again | a day  |
 * | a reload)                      |            |                   |        |
 * | no days ahead any more (a poll,| no choice: | none, asked again:| a time |
 * | a reload, with or without the  | "only for  | a time is for     |        |
 * | method known)                  | today"     | today, and says so|        |
 * | the same, nothing left today   | the same   | none              | closed |
 * | days ahead again               | stays      | stays             | orders |
 * | no day has a time any more     | no choice, | none              | closed |
 * | (holidays, a method; a reload) | says which |                   |        |
 * |                                | day is gone|                   |        |
 * | the same, and it has again     | stays      | stays             | orders |
 * | D the choice is today's, and then                                         |
 * | its last opening ends          | none       | none, asked again | a day  |
 * | midnight passes over it        | none       | none, asked again | a day  |
 * | E the press                                                               |
 * | all as shown                   | ordered with the day's date              |
 * | the same time of another day   | told, nothing ordered                    |
 * | is picked meanwhile            |                                          |
 * | a holiday entered meanwhile    | told why, the day is gone, asked again   |
 * | the limit is below it now      | "too far", whoever finds out: the page   |
 * |                                | at the press or the server               |
 * | no days ahead any more         | "only for today", nothing ordered        |
 * | closed, over                   | told why; the earliest time has its day, |
 * |                                | also when that is "heute"                |
 * | paused meanwhile               | told so                                  |
 * | the shop's time says that      | nothing ordered, asked again: "heute"    |
 * | "today" is another day (a      | was the choice, not that date            |
 * | wrong device clock)            |                                          |
 * | the answer was lost            | "not confirmed", the choice stays        |
 * | refused, and then the choice   | the message about the time goes          |
 * | is possible again              |                                          |
 * | refused, no day has a time     | told that its day is gone, by its name   |
 * | F no days ahead                | no choice of a day, the page as it was   |
 *
 * Two tabs do not share the choice (sessionStorage); the cart they share is
 * ordered once (`orderPlacement.spec.ts`).
 */
const { state, mocks } = vi.hoisted(() => ({
  state: {
    schedule: null as null | Ref<unknown>,
    lead: null as null | Record<string, Ref<unknown>>,
  },
  mocks: {
    placeOrder: vi.fn(),
    checkAcceptsOrders: vi.fn(),
    refreshShopData: vi.fn(),
  },
}));

mockNuxtImport("useServiceSchedule", () => () => ({
  schedule: state.schedule,
}));
mockNuxtImport("refreshShopData", () => mocks.refreshShopData);
mockNuxtImport("useOpeningHoursData", () => () => ({
  isLoaded: ref(true),
  isLoading: ref(false),
  hasFailed: ref(false),
  retry: vi.fn(),
}));
mockNuxtImport("useShippingLeadTime", () => () => state.lead);
const METHODS = { shippingMethodId: "sm1", paymentMethodId: "pm1" };
mockNuxtImport("useCheckoutMethods", () => () => ({
  selection: ref(METHODS),
  selectedShippingMethod: ref({ id: "sm1", name: "Lieferung" }),
  confirmSelection: vi.fn().mockResolvedValue(true),
  selectedPaymentMethod: ref(null),
  paymentReplacement: ref(null),
  forgetPaymentReplacement: vi.fn(),
  refreshSelection: vi.fn().mockResolvedValue(undefined),
  followShown: () => () => METHODS,
}));
mockNuxtImport("useCheckoutOrderer", () => () => ({
  orderer: ref({ customer: { guest: true } }),
  refresh: vi.fn().mockResolvedValue(undefined),
}));
mockNuxtImport("usePlaceOrder", () => () => ({
  placeOrder: mocks.placeOrder,
}));
mockNuxtImport("useCartData", () => () => ({
  cart: ref(null),
  total: ref(eur(1200)),
  isEmpty: ref(false),
  isUnsure: ref(false),
  refresh: vi.fn().mockResolvedValue(undefined),
}));
mockNuxtImport("useCustomer", () => () => ({ isLoggedIn: ref(false) }));
mockNuxtImport("useShopConfig", () => () => ({
  acceptsOrders: computed(() => shop().acceptsOrders),
  timeZone: ref("Europe/Berlin"),
  refresh: vi.fn(),
  checkAcceptsOrders: mocks.checkAcceptsOrders,
}));
mockNuxtImport("useRulesFollower", () => vi.fn());
mockNuxtImport("navigateTo", () => vi.fn());
mockNuxtImport("useTrackEvent", () => () => ({ trackOrder: vi.fn() }));
mockNuxtImport("useCheckoutMethodGuard", () => () => ({
  isShippingMethodBlocked: ref(false),
  isPaymentMethodBlocked: ref(false),
  ensureAvailableCheckoutMethods: vi.fn().mockResolvedValue(true),
}));

type Shop = { acceptsOrders: boolean; preorderDays?: number };
const config = () => useNuxtData<Shop>("shop-config").data;
const shop = () => config().value!;

const open = (weekdays: number[], ...hours: [number, number][]) =>
  weekdays.flatMap((weekday) =>
    hours.map(([opens, closes]) => ({
      weekday,
      interval: { opens: { minutes: opens }, closes: { minutes: closes } },
    })),
  );
const LUNCH: [number, number] = [690, 870];
const DINNER: [number, number] = [1050, 1380];
/** Thursday to Saturday twice, Sunday once, closed until Thursday. */
const HOURS = [...open([4, 5, 6], LUNCH, DINNER), ...open([7], [720, 1260])];
/** Every day 17:00 to 01:00, split at midnight as the domain keeps it. */
const NIGHTS = open([1, 2, 3, 4, 5, 6, 7], [0, 60], [1020, 1440]);

const scheduled = (intervals: unknown[], ...freeDays: string[]) => ({
  timeZone: "Europe/Berlin",
  openingHours: { intervals },
  holidays: freeDays.map((day) => ({ id: day, firstDay: day, lastDay: day })),
});

const setTime = (time: string) =>
  vi.setSystemTime(new Date(`2026-11-${time}:20+01:00`));

const mountPage = () =>
  mountSuspended(Summary, {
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
let page: Awaited<ReturnType<typeof mountPage>>;
async function load() {
  page = await mountPage();
  await flushPromises();
}
async function openedAt(time: string, intervals = HOURS, ...free: string[]) {
  setTime(time);
  state.schedule = ref(scheduled(intervals, ...free));
  await load();
}
const reload = () => {
  page.unmount();
  return load();
};
/** The clock of the open page moves on. */
async function pass(time: string) {
  setTime(time);
  vi.advanceTimersByTime(60_000);
  setTime(time);
  vi.advanceTimersByTime(10_000);
  await flushPromises();
}
async function switchTo(minutes: number) {
  state.lead!.leadTime!.value = minutes;
  state.lead!.kitchenTime!.value = minutes;
  await flushPromises();
}

const select = () => page.get<HTMLSelectElement>("#delivery-day");
const field = () => page.get<HTMLInputElement>('input[type="time"]');
/** This DOM empties a field with a time out of its range, no browser does. */
const type = async (time: string) => {
  Object.defineProperty(field().element, "value", {
    value: time,
    writable: true,
  });
  await field().trigger("input");
};
const pickDay = async (label: string) => {
  const option = select()
    .findAll("option")
    .find((one) => one.text().includes(label))!;
  await select().setValue(option.element.value);
};
const cards = () => page.findAll('[role="radio"]').filter(isSeen);
const isSeen = (one: { element: Element }) => !one.element.closest("[inert]");
const button = () => page.findAll("button").at(-1)!.text();

/** Day, time and button, as the guest sees them. */
const shown = () => {
  const { element } = select();
  return [
    element.selectedOptions[0]?.textContent?.trim(),
    field().element.value,
    button(),
  ];
};
const ORDERS = "Zahlungspflichtig bestellen";
const A_DAY = "Bitte einen Tag wählen";
const A_TIME = "Bitte eine Zeit wählen";
const NONE = "Bitte wählen";
const alerts = () => page.findAll('[role="alert"]').map((one) => one.text());
const isAsked = () =>
  alerts().some((text) =>
    /Die gewählte Zeit ist nicht mehr möglich\. Bitte wählen Sie|Der gewählte Tag ist nicht mehr möglich\./.test(
      text,
    ),
  );
const ONLY_TODAY =
  "Bestellungen für einen anderen Tag sind nicht mehr möglich. Bitte wählen Sie eine Zeit für heute.";
const SATURDAY = "Samstag, 21. November";
const SUNDAY = "Sonntag, 22. November";

const press = async () => {
  await page
    .findAll("button")
    .find((one) => one.text() === ORDERS)!
    .trigger("click");
  await flushPromises();
};
const orderedFor = () =>
  mocks.placeOrder.mock.calls.map(([order]) => order.wishedTime);
const refuse = (code: string, reason?: string) =>
  mocks.placeOrder.mockRejectedValueOnce(
    Object.assign(new Error("409"), {
      statusCode: 409,
      data: { data: { code, details: { reason } } },
    }),
  );

describe("the checkout with orders for later days (#694)", () => {
  beforeEach(() => {
    sessionStorage.clear();
    useNuxtApp().payload.data["shop-config"] = {
      acceptsOrders: true,
      preorderDays: 7,
    };
    state.lead = {
      fulfillment: ref("delivery"),
      shownFulfillment: ref("delivery"),
      leadTime: ref(30),
      kitchenTime: ref(30),
      isMethodKnown: ref(true),
    };
    mocks.placeOrder.mockReset().mockResolvedValue({ order: { id: "1" } });
    mocks.checkAcceptsOrders.mockReset().mockResolvedValue(true);
    mocks.refreshShopData.mockReset().mockResolvedValue(undefined);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  });
  afterEach(() => {
    page.unmount();
    forgetShopTime();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("A: a page opened", () => {
    it.each([
      ["before the opening", "19T09:00", HOURS, ["Heute", "11:30", ORDERS]],
      ["in an opening", "19T12:00", HOURS, ["Heute", "12:30", ORDERS]],
      [
        "while last night's runs",
        "20T00:20",
        NIGHTS,
        ["Heute Nacht", "00:50", ORDERS],
      ],
      ["with nothing left today", "19T22:45", HOURS, [NONE, "", A_DAY]],
      ["on a closing day", "23T12:00", HOURS, [NONE, "", A_DAY]],
    ])("%s", async (_, time, intervals, expected) => {
      await openedAt(time, intervals);
      expect(shown()).toEqual(expected);
      expect(isAsked()).toBe(false);
    });

    it("on a holiday", async () => {
      await openedAt("19T12:00", HOURS, "2026-11-19");
      expect(shown()).toEqual([NONE, "", A_DAY]);
      expect(page.text()).not.toContain("Betriebsferien");
      expect(page.text()).toContain("Bitte wählen Sie einen anderen Tag.");
      expect(field().element.disabled).toBe(true);
    });

    it("offers only days with a time, by their names", async () => {
      await openedAt("19T12:00", HOURS, "2026-11-20");
      expect(
        select()
          .findAll("option:not([disabled])")
          .map((one) => one.text()),
      ).toEqual([
        "Heute",
        SATURDAY,
        "Sonntag, 22. November",
        "Donnerstag, 26. November",
      ]);
      state.schedule!.value = scheduled(HOURS);
      await flushPromises();
      expect(select().text()).toContain("Morgen, Freitag, 20. November");
    });

    it("while ordering is paused", async () => {
      shop().acceptsOrders = false;
      await openedAt("19T22:45");
      expect(button()).toBe(
        "Es werden aktuell keine weiteren Bestellungen mehr aufgenommen",
      );
    });

    it("with a method that takes a whole day", async () => {
      state.lead!.leadTime!.value = null;
      state.lead!.kitchenTime!.value = 1440;
      await openedAt("19T12:00");
      expect(page.find("#delivery-day").exists()).toBe(false);
      expect(field().element.disabled).toBe(true);
      expect(button()).toBe("Wir haben aktuell leider geschlossen");
    });
  });

  describe("B: the guest chooses", () => {
    it("another day, another opening of it and a time", async () => {
      await openedAt("19T12:00");
      await pickDay(SATURDAY);
      expect(shown()).toEqual([SATURDAY, "12:00", ORDERS]);
      expect(cards().map((card) => card.text())).toEqual([
        "Mittag12:00 bis 14:30 Uhr",
        "Abend18:00 bis 23:00 Uhr",
      ]);
      expect(page.get("#kasse-gewaehlte-zeit").text()).toContain(
        "Lieferung am Samstag, 21. November, 12:00 Uhr",
      );
      expect(page.get('[role="status"].sr-only').text()).toBe(
        "am Samstag, 21. November, 12:00 Uhr",
      );
      await cards()[1]!.trigger("click");
      expect(shown()).toEqual([SATURDAY, "18:00", ORDERS]);
      await field().setValue("19:15");
      expect(shown()).toEqual([SATURDAY, "19:15", ORDERS]);
      await press();
      expect(orderedFor()).toEqual([{ date: "2026-11-21", time: "19:15" }]);
    });

    it("a time that is not possible", async () => {
      await openedAt("19T12:00");
      await pickDay(SATURDAY);
      await type("11:45");
      expect(shown()).toEqual([SATURDAY, "11:45", A_TIME]);
      expect(page.text()).toContain("Frühestens ab 12:00.");
    });

    it("a time after midnight, on the day after", async () => {
      await openedAt("19T12:00", NIGHTS);
      await pickDay(SATURDAY);
      await type("00:30");
      expect(page.get("#kasse-gewaehlte-zeit").text()).toContain(
        "in der Nacht auf Sonntag, 22. November, 00:30 Uhr",
      );
      await press();
      expect(orderedFor()).toEqual([{ date: "2026-11-22", time: "00:30" }]);
    });

    it("a day while today has nothing left: the hint asks no more", async () => {
      await openedAt("19T22:45");
      const hint = () => page.get("#delivery-day-hint");
      const seen = () =>
        hint()
          .findAll("span:not(.invisible)")
          .map((one) => one.text())
          .join(" ");
      const NOTHING = "Für heute nehmen wir keine Bestellungen mehr an.";
      const ASKS = "Bitte wählen Sie einen anderen Tag.";
      expect(seen()).toBe(`${NOTHING} ${ASKS}`);
      await pickDay(SATURDAY);
      expect(seen()).toBe(NOTHING);
      // its room stays
      expect(hint().get(".invisible").text()).toBe(ASKS);
      expect(hint().get(".invisible").attributes("aria-hidden")).toBe("true");
    });

    it("today again", async () => {
      await openedAt("19T12:00");
      await pickDay(SATURDAY);
      await pickDay("Heute");
      expect(shown()).toEqual(["Heute", "12:30", ORDERS]);
      // and goes on with the clock
      await pass("19T12:12");
      expect(field().element.value).toBe("12:45");
    });
  });

  describe("C: after another day was chosen", () => {
    beforeEach(async () => {
      await openedAt("19T22:45");
      await pickDay("Freitag");
      await cards()[1]!.trigger("click");
      expect(shown()).toEqual([
        "Morgen, Freitag, 20. November",
        "18:00",
        ORDERS,
      ]);
    });

    it("a reload keeps it, filled in or typed", async () => {
      await reload();
      expect(shown()[1]).toBe("18:00");
      await field().setValue("20:15");
      await reload();
      expect(shown()).toEqual([
        "Morgen, Freitag, 20. November",
        "20:15",
        ORDERS,
      ]);
    });

    it("the clock and midnight leave it", async () => {
      await pass("19T23:10");
      expect(shown()[1]).toBe("18:00");
      await pass("20T00:05");
      expect(shown()).toEqual(["Heute", "18:00", ORDERS]);
      expect(isAsked()).toBe(false);
      await press();
      expect(orderedFor()).toEqual([{ date: "2026-11-20", time: "18:00" }]);
    });

    it("another method moves only a time that is too early", async () => {
      await switchTo(15);
      expect(shown()[1]).toBe("18:00");
      await switchTo(90);
      expect(shown()).toEqual([
        "Morgen, Freitag, 20. November",
        "19:00",
        ORDERS,
      ]);
    });

    it("asks again when the method takes too long for it", async () => {
      await switchTo(400);
      expect(isAsked()).toBe(true);
      expect(shown()).toEqual([NONE, "", A_DAY]);
      // possible again: the guest changed the method back
      await switchTo(30);
      expect(shown()).toEqual([
        "Morgen, Freitag, 20. November",
        "18:00",
        ORDERS,
      ]);
    });

    it("a reload after that day asks again", async () => {
      setTime("21T09:00");
      await reload();
      expect(shown()).toEqual([NONE, "", A_DAY]);
      expect(isAsked()).toBe(true);
    });

    it("a reload of the page that asks asks once more", async () => {
      await switchTo(400);
      await reload();
      expect(shown()).toEqual([NONE, "", A_DAY]);
      expect(isAsked()).toBe(true);
      await pickDay(SUNDAY);
      expect(isAsked()).toBe(false);
      await reload();
      expect(shown()[0]).toBe(SUNDAY);
    });

    it("an emptied time keeps the day over a reload", async () => {
      await field().setValue("");
      await reload();
      expect(shown()).toEqual([
        "Morgen, Freitag, 20. November",
        "18:00",
        ORDERS,
      ]);
    });

    it("asks again when that day is a holiday after a reload", async () => {
      state.schedule = ref(scheduled(HOURS, "2026-11-20"));
      await reload();
      expect(shown()).toEqual([NONE, "", A_DAY]);
      expect(isAsked()).toBe(true);
    });
  });

  describe("C: no day at all is left for the chosen one (#698)", () => {
    const GONE =
      "Der gewählte Tag (Samstag, 21. November) ist nicht mehr möglich, und zurzeit auch kein anderer.";
    /** Closed today and on every day ahead; today's hours may be left. */
    const close = async () => {
      state.schedule!.value = {
        ...scheduled(HOURS),
        holidays: [{ id: "h", firstDay: "2026-11-19", lastDay: "2026-11-30" }],
      };
      await flushPromises();
    };
    beforeEach(async () => {
      await openedAt("19T12:00");
      await pickDay(SATURDAY);
      await cards()[1]!.trigger("click");
      await field().setValue("19:15");
    });

    it.each(["on the open page", "after a reload"])(
      "names the lost day when the shop closes, %s",
      async (when) => {
        await close();
        if (when === "after a reload") await reload();
        expect(alerts()).toEqual([expect.stringContaining(GONE)]);
        expect(page.text()).toContain("Wir haben Betriebsferien");
        expect(button()).toBe("Wir haben aktuell leider geschlossen");
      },
    );

    it("names it when the shipping method takes too long for every day", async () => {
      state.lead!.leadTime!.value = null;
      state.lead!.kitchenTime!.value = 1440;
      await flushPromises();
      expect(alerts()).toEqual([expect.stringContaining(GONE)]);
      expect(field().element.disabled).toBe(true);
      expect(page.text()).not.toContain("Bitte zuerst einen Tag wählen.");
    });

    it("has the day and the time again when they are possible again", async () => {
      await close();
      state.schedule!.value = scheduled(HOURS);
      await flushPromises();
      expect(shown()).toEqual([SATURDAY, "19:15", ORDERS]);
      expect(alerts()).toEqual([]);
    });

    it.each(["holiday", "too_far", "past"])(
      "names it at the press the server refuses: %s",
      async (reason) => {
        refuse("outside_ordering_window", reason);
        mocks.refreshShopData.mockImplementationOnce(close);
        await press();
        await flushPromises();
        expect(alerts().at(-1)).toContain("wurde noch nicht aufgegeben");
        expect(alerts().at(-1)).toContain(GONE);
        expect(alerts().at(-1)).not.toContain("Bitte wählen Sie");
      },
    );

    it("does not speak of a day when today's time was the choice", async () => {
      await pickDay("Heute");
      await close();
      expect(alerts()).toEqual([]);
    });
  });

  describe("C: the shop takes fewer days ahead than the chosen one", () => {
    /** What the poll of the open page, or a reload, finds. */
    const setDays = async (preorderDays: number) => {
      const { preorderDays: _, ...rest } = shop();
      config().value = preorderDays ? { ...rest, preorderDays } : rest;
      await flushPromises();
    };
    beforeEach(async () => {
      await openedAt("19T12:40");
      await pickDay(SATURDAY);
      await cards()[1]!.trigger("click");
      await field().setValue("18:30");
      expect(shown()).toEqual([SATURDAY, "18:30", ORDERS]);
    });
    const isForNoOtherDay = () => {
      expect(page.find("#delivery-day").exists()).toBe(false);
      expect(alerts()).toEqual([expect.stringContaining(ONLY_TODAY)]);
      expect(field().element.value).toBe("");
      expect(button()).toBe(A_TIME);
    };

    it.each(["on the open page", "after a reload", "after two reloads"])(
      "asks for a time of today when it takes none any more, %s",
      async (when) => {
        await setDays(0);
        if (when !== "on the open page") await reload();
        if (when === "after two reloads") await reload();
        isForNoOtherDay();
        await type("18:30");
        expect(alerts()).toEqual([]);
        expect(page.text()).toContain(
          "Bestellungen für einen anderen Tag sind nicht mehr möglich. Sie bestellen für heute.",
        );
        expect(page.get("#kasse-gewaehlte-zeit").text()).toContain(
          "Lieferung heute Abend, 18:30 Uhr",
        );
        await press();
        expect(orderedFor()).toEqual([{ date: "2026-11-19", time: "18:30" }]);
      },
    );

    it("names today above the button in a shop that opens once a day", async () => {
      await setDays(0);
      state.schedule!.value = scheduled(
        open([1, 2, 3, 4, 5, 6, 7], [600, 1380]),
      );
      await reload();
      isForNoOtherDay();
      await field().setValue("18:30");
      expect(page.get("#kasse-gewaehlte-zeit").text()).toContain(
        "Lieferung heute Abend, 18:30 Uhr",
      );
    });

    it("asks before the shipping method is known", async () => {
      await setDays(0);
      state.lead!.isMethodKnown!.value = false;
      await reload();
      isForNoOtherDay();
    });

    it("asks after a reload once that day is over", async () => {
      await setDays(0);
      setTime("26T09:00");
      await reload();
      isForNoOtherDay();
    });

    it("says so when today has nothing left either", async () => {
      setTime("19T22:45");
      await setDays(0);
      await reload();
      expect(alerts()).toEqual([
        expect.stringMatching(/anderen Tag sind nicht mehr möglich\.$/),
      ]);
      expect(field().element.value).toBe("");
      expect(button()).toBe("Wir haben aktuell leider geschlossen");
    });

    it("has the choice again when it takes them again", async () => {
      await setDays(0);
      isForNoOtherDay();
      await setDays(7);
      expect(shown()).toEqual([SATURDAY, "18:30", ORDERS]);
      expect(alerts()).toEqual([]);
    });

    it("asks for no choice of today that was made before", async () => {
      await pickDay("Heute");
      await setDays(0);
      await reload();
      expect(alerts()).toEqual([]);
      expect(field().element.value).toBe("13:10");
      expect(button()).toBe(ORDERS);
    });

    it.each(["on the open page", "after a reload"])(
      "asks for a day when the limit is below it, %s",
      async (when) => {
        await setDays(1);
        if (when === "after a reload") await reload();
        expect(shown()).toEqual([NONE, "", A_DAY]);
        expect(alerts()).toEqual([
          expect.stringContaining(
            "Der gewählte Tag ist nicht mehr möglich. Bitte wählen Sie einen anderen.",
          ),
        ]);
      },
    );

    it.each([
      ["the page", 0],
      ["the page", 1],
      ["the server", 0],
      ["the server", 1],
    ])("orders nothing when %s finds out at the press: %i", async (who, to) => {
      if (who === "the page") {
        mocks.checkAcceptsOrders.mockImplementationOnce(async () => {
          await setDays(to);
          return true;
        });
      } else {
        refuse("outside_ordering_window", to ? "too_far" : undefined);
        mocks.refreshShopData.mockImplementationOnce(() => setDays(to));
      }
      await press();
      await flushPromises();
      expect(mocks.placeOrder).toHaveBeenCalledTimes(
        who === "the page" ? 0 : 1,
      );
      const told = alerts().at(-1);
      expect(told).toContain("wurde noch nicht aufgegeben");
      expect(told).toContain(
        to
          ? "Für diesen Tag nehmen wir noch keine Bestellungen an."
          : "Bestellungen für einen anderen Tag sind nicht mehr möglich. Frühestens möglich ist jetzt heute, 13:10 Uhr.",
      );
      expect(field().element.value).toBe("");
      expect(button()).toBe(to ? A_DAY : A_TIME);
      // the message stays right while the clock goes on
      await pass("19T12:50");
      expect(alerts().at(-1)).toContain(
        to ? "Für diesen Tag" : "jetzt heute, 13:20 Uhr",
      );
    });
  });

  describe("D: after a time of today was shown", () => {
    it("asks for a day when the last opening ends", async () => {
      await openedAt("19T22:20");
      expect(shown()).toEqual(["Heute", "22:50", ORDERS]);
      await pass("19T22:45");
      expect(isAsked()).toBe(true);
      expect(shown()).toEqual([NONE, "", A_DAY]);
      await pickDay(SATURDAY);
      expect(isAsked()).toBe(false);
      expect(shown()).toEqual([SATURDAY, "12:00", ORDERS]);
    });

    it("never moves it to the next day's opening at midnight", async () => {
      await openedAt("19T18:00");
      expect(shown()).toEqual(["Heute", "18:30", ORDERS]);
      await pass("20T00:05");
      expect(isAsked()).toBe(true);
      expect(shown()).toEqual([NONE, "", A_DAY]);
    });

    it("asks after a reload too when the guest had chosen it", async () => {
      await openedAt("19T18:00");
      await field().setValue("20:00");
      await pass("20T00:05");
      expect(isAsked()).toBe(true);
      await reload();
      expect(shown()).toEqual([NONE, "", A_DAY]);
      expect(alerts()).toEqual([
        expect.stringContaining("Bitte wählen Sie einen Tag."),
      ]);
    });
  });

  describe("E: the press", () => {
    beforeEach(async () => {
      await openedAt("19T12:00");
      await pickDay(SATURDAY);
    });

    it("says that the day has changed when it did meanwhile", async () => {
      mocks.checkAcceptsOrders.mockImplementationOnce(async () => {
        await pickDay("Freitag");
        return true;
      });
      expect(field().element.value).toBe("12:00");
      await press();
      expect(field().element.value).toBe("12:00");
      expect(mocks.placeOrder).not.toHaveBeenCalled();
      expect(page.text()).toContain("Die Zeit hat sich geändert");
    });

    it("tells of a holiday entered meanwhile and asks for a day", async () => {
      refuse("outside_ordering_window", "holiday");
      mocks.refreshShopData.mockImplementationOnce(async () => {
        state.schedule!.value = scheduled(HOURS, "2026-11-21");
      });
      await press();
      expect(page.text()).toContain("An diesem Tag haben wir geschlossen.");
      expect(shown()).toEqual([NONE, "", A_DAY]);
      expect(isAsked()).toBe(true);
      await pickDay("Freitag");
      expect(page.text()).not.toContain("An diesem Tag");
      await press();
      expect(orderedFor().at(-1)).toEqual({
        date: "2026-11-20",
        time: "12:00",
      });
    });

    it.each([
      ["a holiday", "holiday", () => scheduled(HOURS, "2026-11-21"), 7],
      ["a lower limit", "too_far", () => scheduled(HOURS), 1],
      ["no days ahead", undefined, () => scheduled(HOURS), 0],
    ])(
      "takes its message back once the choice is possible again: %s (#698)",
      async (_, reason, schedule, days) => {
        const set = (hours: unknown, preorderDays: number) => {
          state.schedule!.value = hours;
          config().value = { acceptsOrders: true, preorderDays };
        };
        refuse("outside_ordering_window", reason);
        mocks.refreshShopData.mockImplementationOnce(async () =>
          set(schedule(), days),
        );
        await press();
        expect(alerts().at(-1)).toContain("wurde noch nicht aufgegeben");
        set(scheduled(HOURS), 7);
        await flushPromises();
        expect(shown()).toEqual([SATURDAY, "12:00", ORDERS]);
        expect(alerts()).toEqual([]);
        await press();
        expect(orderedFor().at(-1)).toEqual({
          date: "2026-11-21",
          time: "12:00",
        });
      },
    );

    it("keeps its message while the page finds nothing wrong", async () => {
      refuse("outside_ordering_window", "closed");
      await press();
      await pass("19T12:20");
      expect(shown()).toEqual([SATURDAY, "12:00", ORDERS]);
      expect(alerts().at(-1)).toContain("Zu dieser Zeit haben wir geschlossen");
    });

    it.each([
      ["too_far", "Für diesen Tag nehmen wir noch keine Bestellungen an."],
      ["closed", "Zu dieser Zeit haben wir geschlossen"],
      ["past", "Frühestens möglich ist jetzt heute, 12:30 Uhr"],
      ["too_soon", "Frühestens möglich ist jetzt heute, 12:30 Uhr"],
      ["something", "Frühestens möglich ist jetzt heute, 12:30 Uhr"],
    ])("tells the reason %s", async (reason, words) => {
      refuse("outside_ordering_window", reason);
      await press();
      expect(page.text()).toContain(words);
      expect(page.text()).toContain("wurde noch nicht aufgegeben");
    });

    it("names the day of the earliest time when none is left today", async () => {
      setTime("19T22:45");
      refuse("outside_ordering_window", "past");
      await press();
      expect(page.text()).toContain(
        "Frühestens möglich ist jetzt Freitag, 20. November, 12:00 Uhr",
      );
    });

    it.each([false, true])(
      'does not order a "today" that is another day by the shop\'s time, chosen: %s',
      async (isChosen) => {
        // Friday 12:00 by the device, Thursday by the shop
        page.unmount();
        sessionStorage.clear();
        await openedAt("20T12:00");
        if (isChosen) await field().setValue("13:00");
        expect(shown()[0]).toBe("Heute");
        mocks.checkAcceptsOrders.mockImplementationOnce(async () => {
          noteShopTime("Thu, 19 Nov 2026 11:00:20 GMT", readClocks());
          return true;
        });
        await press();
        expect(mocks.placeOrder).not.toHaveBeenCalled();
        expect(alerts().at(-1)).toContain("jetzt heute, 12:30 Uhr");
        if (isChosen) {
          expect(shown()).toEqual([NONE, "", A_DAY]);
          // no time before the day (#698)
          expect(field().element.disabled).toBe(true);
          expect(page.get("#delivery-time-hint").text()).toBe(
            "Bitte zuerst einen Tag wählen.",
          );
          await pickDay("Heute");
          expect(field().element.disabled).toBe(false);
          return;
        } else {
          // (this DOM loses the select's choice when a day comes in before it)
          expect(page.get("#kasse-gewaehlte-zeit").text()).toContain(
            "heute Mittag, 12:30 Uhr",
          );
          expect(button()).toBe(ORDERS);
        }
        // a reload keeps nothing of the wrong date
        await reload();
        expect(shown()).toEqual(["Heute", "12:30", ORDERS]);
      },
    );

    it("tells of a pause", async () => {
      refuse("ordering_closed");
      await press();
      expect(page.text()).toContain("Bestellung nicht möglich");
      expect(shown()[0]).toBe(SATURDAY);
    });

    it("keeps the choice when the answer was lost", async () => {
      refuse("order_status_unknown");
      await press();
      expect(page.text()).toContain("Bestellung nicht bestätigt");
      expect(shown()).toEqual([SATURDAY, "12:00", ORDERS]);
    });
  });

  it("puts nothing but its own attributes into the page (#698)", async () => {
    await openedAt("19T12:00");
    await pickDay(SATURDAY);
    const own = page.getComponent(DeliveryTimeSelect).attributes();
    expect(Object.keys(own)).toEqual(["class"]);
  });

  describe("F: without days ahead", () => {
    it("has no choice of a day", async () => {
      delete shop().preorderDays;
      await openedAt("19T12:00");
      expect(page.find("#delivery-day").exists()).toBe(false);
      expect(page.findAll('[role="radio"]')).toHaveLength(2);
      await press();
      expect(orderedFor()).toEqual([{ date: "2026-11-19", time: "12:30" }]);
      page.unmount();
      await openedAt("19T22:45");
      expect(button()).toBe("Wir haben aktuell leider geschlossen");
    });
  });
});
