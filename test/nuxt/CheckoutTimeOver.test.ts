import { flushPromises } from "@vue/test-utils";
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import Summary from "~/components/Checkout/Summary.vue";

// The checkout with its real time field (#653): what the guest is told at
// the press depends on what the field does with the new clock.
const { state, mocks } = vi.hoisted(() => ({
  state: {
    schedule: null as unknown,
    lead: null as null | Record<
      "fulfillment" | "shownFulfillment" | "leadTime",
      { value: unknown }
    >,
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
  cart: ref(null),
  total: ref({ amountMinor: 1200, currency: "EUR" }),
  isEmpty: ref(false),
  isUnsure: ref(false),
  refresh: vi.fn().mockResolvedValue(undefined),
}));
mockNuxtImport("useCustomer", () => () => ({ isLoggedIn: ref(false) }));
mockNuxtImport("useShopConfig", () => () => ({
  acceptsOrders: ref(true),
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

const setTime = (time: string) =>
  vi.setSystemTime(new Date(`2026-11-19T${time}:20+01:00`));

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
const press = async (page: Checkout) => {
  await page
    .findAll("button")
    .find((button) => button.text() === "Zahlungspflichtig bestellen")!
    .trigger("click");
  await flushPromises();
};
const isTold = (page: Checkout) =>
  page.text().includes("Ihre Bestellung wurde noch nicht aufgegeben");

describe("the press on a checkout from the background (#653)", () => {
  beforeEach(() => {
    sessionStorage.clear();
    useNuxtApp().payload.data["shop-config"] = {
      laterToday: true,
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
    useNuxtApp().payload.data["shop-config"] = undefined;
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

  it("takes the message back once the guest chooses", async () => {
    state.schedule = ONCE;
    const page = await checkoutAt("12:00");
    setTime("12:12");
    await press(page);
    await field(page).setValue("13:30");
    expect(isTold(page)).toBe(false);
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

  it("orders no other time than the one shown at the press", async () => {
    state.schedule = TWICE;
    const page = await checkoutAt("12:00");
    during(() => {
      setTime("12:45");
      vi.advanceTimersByTime(10_000);
    });
    await press(page);
    expect(mocks.placeOrder).not.toHaveBeenCalled();
    expect(page.text()).toContain("Frühestens möglich ist jetzt 13:15 Uhr");
    await press(page);
    expect(mocks.placeOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        wishedTime: { date: "2026-11-19", time: "13:15" },
      }),
    );
  });

  it("orders no other time when a change of the method is saved after the press", async () => {
    state.schedule = TWICE;
    const page = await checkoutAt("12:00");
    // picked, not saved yet
    state.lead!.shownFulfillment.value = "pickup";
    await flushPromises();
    expect(page.get("#kasse-gewaehlte-zeit").text()).toBe(
      "Abholung heute Mittag, 12:30 Uhr",
    );
    during(() => {
      state.lead!.fulfillment.value = "pickup";
      state.lead!.leadTime.value = 15;
    });
    await press(page);
    expect(mocks.placeOrder).not.toHaveBeenCalled();
    expect(page.text()).toContain("Die Zeit hat sich geändert");
    expect(page.get("#kasse-gewaehlte-zeit").text()).toBe(
      "Abholung heute Mittag, 12:15 Uhr",
    );
    await press(page);
    expect(mocks.placeOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        wishedTime: { date: "2026-11-19", time: "12:15" },
      }),
    );
  });

  it("orders nothing when the method changes during the press", async () => {
    state.schedule = TWICE;
    const page = await checkoutAt("12:00");
    await field(page).setValue("13:30");
    during(() => {
      state.lead!.shownFulfillment.value = "pickup";
      state.lead!.fulfillment.value = "pickup";
    });
    await press(page);
    expect(mocks.placeOrder).not.toHaveBeenCalled();
    expect(page.text()).toContain("Die Zeit hat sich geändert");
  });

  it("orders the time of the moment as before while the feature is off", async () => {
    useNuxtApp().payload.data["shop-config"] = {};
    state.schedule = TWICE;
    const page = await checkoutAt("12:00");
    during(() => {
      setTime("12:45");
      vi.advanceTimersByTime(60_000);
    });
    await press(page);
    expect(mocks.placeOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        wishedTime: expect.objectContaining({ time: "13:20" }),
      }),
    );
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
    useNuxtApp().payload.data["shop-config"] = { laterToday: true };
    mocks.placeOrder.mockReset();
    mocks.placeOrder.mockResolvedValue({ order: { id: "1" } });
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  });
  afterEach(() => {
    vi.useRealTimers();
    useNuxtApp().payload.data["shop-config"] = undefined;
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

  it("is there only on a day with several openings, with the feature on", async () => {
    state.schedule = ONCE;
    expect(line(await checkoutAt("12:00")).exists()).toBe(false);
    state.schedule = TWICE;
    useNuxtApp().payload.data["shop-config"] = {};
    expect(line(await checkoutAt("12:00")).exists()).toBe(false);
  });
});
