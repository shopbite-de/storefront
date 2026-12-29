import { afterEach, describe, it, expect, vi, beforeEach } from "vitest";
import { mountSuspended, mockNuxtImport } from "@nuxt/test-utils/runtime";
import { defineComponent, h, onMounted, ref } from "vue";
import Summary from "~/components/Checkout/Summary.vue";
import { canBePressed } from "../support/buttons";
import { todayOnly } from "../support/todayOnly";

const { state, mocks } = vi.hoisted(() => ({
  mocks: {
    placeOrder: vi.fn(),
    checkAcceptsOrders: vi.fn(),
    navigateTo: vi.fn(),
  },
  state: {
    isLoading: true,
    hasFailed: false,
    validTime: false,
    shippingBlocked: false,
    customer: true,
    fulfillment: "delivery" as "delivery" | "pickup",
    /** Orders for later today (#653): the times left are over at the press. */
    isTimeOver: false,
    opensAgain: false,
    /** An opening of today is left: the shop is not closed. */
    hasOpeningLeft: true,
  },
}));

mockNuxtImport("useShippingLeadTime", () => () => ({
  fulfillment: ref(state.fulfillment),
  shownFulfillment: ref(state.fulfillment),
  leadTime: ref(30),
  isMethodKnown: ref(true),
}));

mockNuxtImport("useOpeningHoursData", () => () => ({
  isLoading: ref(state.isLoading),
  hasFailed: ref(state.hasFailed),
}));

// the checkout behind the BFF (ADR 0001, step 5)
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
  orderer: ref(state.customer ? { customer: { guest: true } } : null),
  refresh: vi.fn().mockResolvedValue(undefined),
}));

mockNuxtImport("usePlaceOrder", () => () => ({
  placeOrder: mocks.placeOrder,
}));

mockNuxtImport("useDeliveryTime", () => () => ({
  ...todayOnly(),
  wishedTimeFor: (time: string) =>
    state.isTimeOver ? null : { date: "2026-11-21", time },
  opensAgain: ref(state.opensAgain),
  openings: ref(state.hasOpeningLeft ? [{ key: 1 }] : []),
  openingOf: () => ({ key: 1 }),
  describeTime: () => "heute Abend",
  earliestLeft: ref("17:30"),
}));

mockNuxtImport("useCartData", () => () => ({
  cart: ref(null),
  total: ref({ amountMinor: 1200, currency: "EUR" }),
  isEmpty: ref(false),
  isUnsure: ref(false),
  refresh: vi.fn().mockResolvedValue(undefined),
}));

mockNuxtImport("useCustomer", () => () => ({
  isLoggedIn: ref(false),
}));

mockNuxtImport("useShopConfig", () => () => ({
  acceptsOrders: ref(true),
  refresh: vi.fn(),
  checkAcceptsOrders: mocks.checkAcceptsOrders,
}));

// A successful order navigates to the confirmation page; loading that
// route after the test environment is torn down is an unhandled error.
mockNuxtImport("navigateTo", () => mocks.navigateTo);

mockNuxtImport("useTrackEvent", () => () => ({
  trackOrder: vi.fn(),
}));

mockNuxtImport("useCheckoutMethodGuard", () => () => ({
  isShippingMethodBlocked: ref(state.shippingBlocked),
  isPaymentMethodBlocked: ref(false),
  ensureAvailableCheckoutMethods: vi.fn().mockResolvedValue(true),
}));

// Reports the time as DeliveryTimeSelect does once a time is selected.
const DeliveryTimeSelectStub = defineComponent({
  emits: ["update:valid", "update:modelValue"],
  setup(_, { emit }) {
    onMounted(() => {
      emit("update:modelValue", "19:15");
      emit("update:valid", state.validTime);
    });
    return () => h("div");
  },
});

async function mountSummary() {
  const wrapper = await mountSuspended(Summary, {
    global: {
      stubs: {
        UserDetail: true,
        CheckoutLoginOrRegister: true,
        CheckoutPaymentAndDelivery: true,
        CheckoutDeliveryTimeSelect: DeliveryTimeSelectStub,
        CheckoutVoucherInput: true,
        QuickView: true,
      },
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  // The order button is the only button besides the stubbed children.
  return wrapper.get("button");
}

describe("Checkout Summary order button", () => {
  beforeEach(() => {
    state.isLoading = true;
    state.hasFailed = false;
    state.validTime = false;
    state.shippingBlocked = false;
    state.customer = true;
    state.fulfillment = "delivery";
    state.hasOpeningLeft = true;
    mocks.placeOrder.mockReset();
    mocks.checkAcceptsOrders.mockReset();
    mocks.navigateTo.mockReset();
  });

  it("shows a loading state while the opening hours are not loaded", async () => {
    const button = await mountSummary();

    expect(button.text()).toBe("Lade Öffnungszeiten …");
    expect(canBePressed(button)).toBe(false);
    expect(button.attributes("aria-busy")).toBe("true");
  });

  it("says the opening hours could not be loaded when loading failed", async () => {
    state.isLoading = false;
    state.hasFailed = true;

    const button = await mountSummary();

    expect(button.text()).toBe("Öffnungszeiten konnten nicht geladen werden");
    expect(button.attributes("disabled")).toBeDefined();
    expect(button.attributes("aria-busy")).toBeUndefined();
  });

  it("asks for a time while an opening is left and the time is not valid", async () => {
    state.isLoading = false;

    const button = await mountSummary();

    expect(button.text()).toBe("Bitte eine Zeit wählen");
    expect(button.attributes("disabled")).toBeDefined();
  });

  it("says the shop is closed once loaded without an opening left", async () => {
    state.isLoading = false;
    state.hasOpeningLeft = false;

    const button = await mountSummary();

    expect(button.text()).toBe("Wir haben aktuell leider geschlossen");
    expect(button.attributes("disabled")).toBeDefined();
    expect(button.attributes("aria-busy")).toBeUndefined();
  });

  it("allows ordering once loaded with a valid time", async () => {
    state.isLoading = false;
    state.validTime = true;

    const button = await mountSummary();

    expect(button.text()).toBe("Zahlungspflichtig bestellen");
    expect(canBePressed(button)).toBe(true);
  });

  // e.g. "Lieferung" needs a shipping city in the delivery area
  it("says delivery is not possible once the address is known", async () => {
    state.isLoading = false;
    state.validTime = true;
    state.shippingBlocked = true;

    const button = await mountSummary();
    const page = button.element.closest(".grid")!;

    expect(button.text()).toBe("Lieferung ist hier nicht möglich");
    expect(button.attributes("disabled")).toBeDefined();
    expect(page.textContent).toContain(
      "Lieferung ist für Ihre Adresse oder Ihren Warenkorb leider nicht möglich",
    );
  });

  it("only hints at the address check before the guest entered one", async () => {
    state.isLoading = false;
    state.validTime = true;
    state.shippingBlocked = true;
    state.customer = false;

    const button = await mountSummary();
    const page = button.element.closest(".grid")!;

    expect(button.text()).toBe("Bitte zuerst Ihre Angaben speichern");
    expect(page.textContent).toContain(
      "Ob Lieferung an Ihre Adresse möglich ist",
    );
    expect(page.querySelector('[role="alert"]')).toBeNull();
  });

  it("does not order when Shopware says the checkout was switched off", async () => {
    state.isLoading = false;
    state.validTime = true;
    mocks.checkAcceptsOrders.mockResolvedValue(false);

    const button = await mountSummary();
    await button.trigger("click");
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mocks.checkAcceptsOrders).toHaveBeenCalled();
    expect(mocks.placeOrder).not.toHaveBeenCalled();
    expect(button.element.closest(".grid")!.textContent).toContain(
      "Es werden aktuell keine weiteren Bestellungen mehr aufgenommen",
    );
  });

  it("does not order when the checkout switch cannot be checked", async () => {
    state.isLoading = false;
    state.validTime = true;
    mocks.checkAcceptsOrders.mockResolvedValue(null);

    const button = await mountSummary();
    await button.trigger("click");
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mocks.placeOrder).not.toHaveBeenCalled();
    expect(button.element.closest(".grid")!.textContent).toContain(
      "konnte nicht geprüft werden",
    );
  });

  const order = { id: "order-1", number: "10001", lines: [], total: {} };

  it("places the order with the wished time and its service date", async () => {
    state.isLoading = false;
    state.validTime = true;
    mocks.checkAcceptsOrders.mockResolvedValue(true);
    mocks.placeOrder.mockResolvedValue({
      order,
      redirectUrl: null,
      paymentFailed: false,
    });

    const button = await mountSummary();
    await button.trigger("click");
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mocks.placeOrder).toHaveBeenCalledWith({
      wishedTime: { date: "2026-11-21", time: "19:15" },
      shown: {
        total: { amountMinor: 1200, currency: "EUR" },
        lines: expect.any(Array),
        shippingMethodId: "sm1",
        paymentMethodId: "pm1",
      },
    });
    // by route name, at the German path
    expect(useRouter().resolve(mocks.navigateTo.mock.calls[0]![0]).path).toBe(
      "/bestellung/order-1/erfolg",
    );
  });

  it("sends the guest to the payment on another site", async () => {
    state.isLoading = false;
    state.validTime = true;
    mocks.checkAcceptsOrders.mockResolvedValue(true);
    mocks.placeOrder.mockResolvedValue({
      order,
      redirectUrl: "https://pay.example/1",
      paymentFailed: false,
    });

    const button = await mountSummary();
    await button.trigger("click");
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mocks.navigateTo).toHaveBeenCalledWith("https://pay.example/1", {
      external: true,
    });
  });

  it("sends the guest to the payment retry when the payment did not start", async () => {
    state.isLoading = false;
    state.validTime = true;
    mocks.checkAcceptsOrders.mockResolvedValue(true);
    mocks.placeOrder.mockResolvedValue({
      order,
      redirectUrl: null,
      paymentFailed: true,
    });

    const button = await mountSummary();
    await button.trigger("click");
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(useRouter().resolve(mocks.navigateTo.mock.calls[0]![0]).path).toBe(
      "/bestellung/order-1/fehler",
    );
  });

  it("tells the guest to call before ordering again when the outcome is unknown", async () => {
    state.isLoading = false;
    state.validTime = true;
    mocks.checkAcceptsOrders.mockResolvedValue(true);
    mocks.placeOrder.mockRejectedValue(
      Object.assign(new Error("409"), {
        statusCode: 409,
        data: { data: { code: "order_status_unknown" } },
      }),
    );

    const button = await mountSummary();
    await button.trigger("click");
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mocks.placeOrder).toHaveBeenCalledTimes(1);
    expect(mocks.navigateTo).not.toHaveBeenCalled();
    expect(button.element.closest(".grid")!.textContent).toContain(
      "Wir konnten nicht feststellen, ob Ihre Bestellung eingegangen ist. Bitte rufen Sie uns an, bevor Sie erneut bestellen.",
    );
  });

  it("points to the order an earlier press already placed", async () => {
    state.isLoading = false;
    state.validTime = true;
    mocks.checkAcceptsOrders.mockResolvedValue(true);
    mocks.placeOrder.mockRejectedValue(
      Object.assign(new Error("409"), {
        statusCode: 409,
        data: {
          data: { code: "order_already_placed", details: { orderId: "o-7" } },
        },
      }),
    );

    const button = await mountSummary();
    await button.trigger("click");
    await new Promise((resolve) => setTimeout(resolve, 0));

    const page = button.element.closest(".grid")!;
    expect(page.textContent).toContain(
      "Ihre Bestellung ist bereits eingegangen.",
    );
    expect(page.textContent).not.toContain("Bestellung fehlgeschlagen");
    expect(page.querySelector('[role="alert"] a')?.getAttribute("href")).toBe(
      "/bestellung/o-7",
    );
    expect(mocks.navigateTo).not.toHaveBeenCalled();
  });

  // in the flow it pushed the footer down, whenever the answer came (#660)
  it("gives its answer out of the flow and brings it into sight", async () => {
    state.isLoading = false;
    state.validTime = true;
    mocks.checkAcceptsOrders.mockResolvedValue(false);
    const scroll = vi
      .spyOn(Element.prototype, "scrollIntoView")
      .mockImplementation(() => {});

    // of the test before
    useCheckoutOrderMessage().message.value = null;
    const button = await mountSummary();
    await button.trigger("click");
    const alert = () =>
      button.element.closest("section")!.querySelector('[role="alert"]');
    await vi.waitFor(() => expect(alert()).not.toBeNull());

    const place = alert()!.parentElement!;
    expect(place.classList).toContain("absolute");
    // the pages of the tests before share the message
    await vi.waitFor(() => expect(scroll.mock.contexts).toContain(place));
    expect(scroll).toHaveBeenCalledWith({
      block: "nearest",
      behavior: "instant",
    });
    scroll.mockRestore();
  });

  it("says the order failed when the backend refused it", async () => {
    state.isLoading = false;
    state.validTime = true;
    mocks.checkAcceptsOrders.mockResolvedValue(true);
    mocks.placeOrder.mockRejectedValue(
      Object.assign(new Error("409"), {
        statusCode: 409,
        data: { data: { code: "ordering_closed" } },
      }),
    );

    const button = await mountSummary();
    await button.trigger("click");
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mocks.navigateTo).not.toHaveBeenCalled();
    expect(button.element.closest(".grid")!.textContent).toContain(
      "Ihre Bestellung konnte nicht aufgegeben werden",
    );
  });
});

describe("Checkout Summary with orders for later today (#653)", () => {
  beforeEach(() => {
    state.isLoading = false;
    state.hasFailed = false;
    state.validTime = true;
    state.shippingBlocked = false;
    state.customer = true;
    state.isTimeOver = false;
    state.opensAgain = true;
    mocks.placeOrder.mockReset();
    mocks.navigateTo.mockReset();
    mocks.checkAcceptsOrders.mockReset();
    mocks.checkAcceptsOrders.mockResolvedValue(true);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    state.isTimeOver = false;
    state.opensAgain = false;
    vi.restoreAllMocks();
  });

  const press = async () => {
    const button = await mountSummary();
    await button.trigger("click");
    await new Promise((resolve) => setTimeout(resolve, 0));
    return button.element.closest(".grid")!.textContent!;
  };

  it("asks for a new time when the chosen one is over at the press", async () => {
    state.isTimeOver = true;
    expect(await press()).toContain("Die gewählte Zeit ist nicht mehr möglich");
    expect(mocks.placeOrder).not.toHaveBeenCalled();
  });

  it("asks for a new time when the server refuses it", async () => {
    mocks.placeOrder.mockRejectedValue(
      Object.assign(new Error("422"), {
        statusCode: 422,
        data: { data: { code: "outside_ordering_window" } },
      }),
    );
    const text = await press();
    expect(text).toContain("Bitte wählen Sie eine neue Zeit");
    expect(text).not.toContain("Bestellung fehlgeschlagen");
  });

  it("asks for a time on the button, not says it is closed", async () => {
    state.validTime = false;
    expect((await mountSummary()).text()).toBe("Bitte eine Zeit wählen");
  });
});
