import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  mockNuxtImport,
  mountSuspended,
  registerEndpoint,
} from "@nuxt/test-utils/runtime";
import { flushPromises } from "@vue/test-utils";
import { defineComponent, h, onMounted, ref } from "vue";
import Summary from "~/components/Checkout/Summary.vue";
import type {
  Cart,
  Orderer,
  PaymentMethod,
  ShippingMethod,
} from "../../shared/domain";
import { cart, cartLine } from "../support/cart";
import { eur } from "../support/dishes";

/**
 * The order button orders only at the total the guest saw when pressing it
 * (#598): the real cart, method choice and method guard, with the answers
 * of the BFF.
 */
const { answers, mocks } = vi.hoisted(() => ({
  answers: {
    /** The cart as the backend has it. */
    cart: undefined as unknown,
    cartFails: false,
    selection: undefined as unknown,
    /** The backend saves a chosen method only then. */
    selectionReady: Promise.resolve() as Promise<void>,
    /** The backend's cart once a method was chosen. */
    cartAfterSelection: undefined as unknown,
    paymentMethods: [] as unknown[],
    selected: [] as unknown[],
  },
  mocks: { placeOrder: vi.fn(), checkAcceptsOrders: vi.fn() },
}));

registerEndpoint("/api/cart", () => {
  if (answers.cartFails) throw Object.assign(new Error(), { statusCode: 503 });
  return answers.cart as Cart;
});
registerEndpoint("/api/checkout/orderer", () => ({ orderer: ORDERER }));
registerEndpoint(
  "/api/checkout/payment-methods",
  () => answers.paymentMethods as PaymentMethod[],
);
registerEndpoint("/api/checkout/selection", {
  method: "POST",
  handler: async () => {
    await answers.selectionReady;
    answers.selected.push(answers.selection);
    answers.cart = answers.cartAfterSelection;
    return answers.selection;
  },
});

mockNuxtImport("usePlaceOrder", () => () => ({ placeOrder: mocks.placeOrder }));
mockNuxtImport("navigateTo", () => vi.fn());
mockNuxtImport("useTrackEvent", () => () => ({ trackOrder: vi.fn() }));
mockNuxtImport("useOpeningHoursData", () => () => ({
  isLoading: ref(false),
  hasFailed: ref(false),
}));
mockNuxtImport("useDeliveryTime", () => () => ({
  wishedTimeFor: (time: string) => ({ date: "2026-12-22", time }),
}));
mockNuxtImport("useShopConfig", () => () => ({
  acceptsOrders: ref(true),
  refresh: vi.fn(),
  checkAcceptsOrders: mocks.checkAcceptsOrders,
}));

const ORDERER = {
  customer: { id: "c", guest: true, email: "max@example.com" },
  billingAddress: { id: "a", postalCode: "12345", city: "Musterstadt" },
  deliveryAddress: { id: "a", postalCode: "12345", city: "Musterstadt" },
} as unknown as Orderer;

const shipping = (
  id: string,
  name: string,
  fulfillment: ShippingMethod["fulfillment"],
): ShippingMethod => ({
  id,
  name,
  fulfillment,
  description: null,
  leadTime: null,
  media: null,
});
const payment = (id: string, name: string): PaymentMethod => ({
  id,
  name,
  description: null,
  media: null,
  redirects: false,
  preferred: false,
});

const PICKUP_CART = cart({
  lines: [cartLine({ totalPrice: eur(1200) })],
  subtotal: eur(1200),
  total: eur(1200),
  shippingMethodId: "pickup",
  paymentMethodId: "cash",
});
/** The same dishes with delivery costs. */
const DELIVERY_CART: Cart = {
  ...PICKUP_CART,
  shippingMethodId: "delivery",
  shippingCosts: eur(250),
  total: eur(1450),
};
const TOTAL_CHANGED = "Die Gesamtsumme hat sich geändert";

function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open: () => open() };
}

const ValidTime = defineComponent({
  emits: ["update:valid", "update:modelValue"],
  setup(_, { emit }) {
    onMounted(() => {
      emit("update:modelValue", "19:15");
      emit("update:valid", true);
    });
    return () => h("div");
  },
});

/** The checkout with the pickup cart, ready to order. */
async function mountCheckout() {
  const wrapper = await mountSuspended(Summary, {
    global: {
      stubs: {
        UserDetail: true,
        CheckoutLoginOrRegister: true,
        CheckoutDeliveryTimeSelect: ValidTime,
        CheckoutVoucherInput: true,
        CartUpsell: true,
        LazyCartUpsell: true,
      },
    },
  });
  await flushPromises();
  const button = () => wrapper.findAll("button").at(-1)!;
  const isReady = () =>
    vi.waitFor(() => {
      expect(button().text()).toBe("Zahlungspflichtig bestellen");
      expect(button().attributes("disabled")).toBeUndefined();
    });
  await isReady();
  // the checks of the mounted page are done
  await new Promise((resolve) => setTimeout(resolve, 50));
  return {
    button,
    isReady,
    text: () => wrapper.text().replace(/\s+/g, " "),
    total: () => wrapper.get("dl").text().replace(/\s+/g, " "),
    chooseDelivery: () =>
      wrapper.get('[role="radio"][value="delivery"]').trigger("click"),
  };
}

beforeEach(() => {
  answers.cart = PICKUP_CART;
  answers.cartFails = false;
  answers.selection = {
    shippingMethodId: "delivery",
    paymentMethodId: "cash",
  };
  answers.selectionReady = Promise.resolve();
  answers.cartAfterSelection = DELIVERY_CART;
  answers.paymentMethods = [payment("cash", "Bar"), payment("card", "Karte")];
  answers.selected.length = 0;
  mocks.checkAcceptsOrders.mockReset().mockResolvedValue(true);
  mocks.placeOrder.mockReset().mockResolvedValue({
    order: { id: "o-1", number: "10001", lines: [], total: eur(1200) },
    redirectUrl: null,
    paymentFailed: false,
  });

  const { payload } = useNuxtApp();
  payload.data["shipping-methods"] = [
    shipping("pickup", "Abholung", "pickup"),
    shipping("delivery", "Lieferung", "delivery"),
  ];
  useNuxtData("shipping-methods").data.value = payload.data["shipping-methods"];
  useCartData().setCart(PICKUP_CART);
  useState("checkout-orderer").value = ORDERER;
  useState("checkout-order-message").value = null;
  useState("checkout-selection").value = {
    shippingMethodId: "pickup",
    paymentMethodId: "cash",
  };
});

describe("the total when the order button is pressed", () => {
  it("does not order at another total, says so and orders on the next press", async () => {
    const page = await mountCheckout();
    // e.g. a price changed in the backend
    answers.cart = { ...PICKUP_CART, subtotal: eur(1300), total: eur(1300) };

    await page.button().trigger("click");
    await vi.waitFor(() => expect(page.text()).toContain(TOTAL_CHANGED));
    expect(mocks.placeOrder).not.toHaveBeenCalled();
    expect(page.total()).toContain("13,00");

    await page.isReady();
    await page.button().trigger("click");
    await vi.waitFor(() => expect(mocks.placeOrder).toHaveBeenCalledOnce());
    expect(page.text()).not.toContain(TOTAL_CHANGED);
  });

  it("orders with one press at the same total", async () => {
    const page = await mountCheckout();
    await page.button().trigger("click");
    await vi.waitFor(() => expect(mocks.placeOrder).toHaveBeenCalledOnce());
    expect(page.text()).not.toContain(TOTAL_CHANGED);
  });

  it("does not order after a method switch whose cart did not arrive", async () => {
    const page = await mountCheckout();
    answers.cartFails = true;
    await page.chooseDelivery();
    await vi.waitFor(() => expect(answers.selected).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(page.total()).toContain("12,00");

    answers.cartFails = false;
    await page.button().trigger("click");
    await vi.waitFor(() => expect(page.text()).toContain(TOTAL_CHANGED));
    expect(mocks.placeOrder).not.toHaveBeenCalled();
    expect(page.total()).toContain("14,50");
  });

  it("does not order while a method switch is still being saved", async () => {
    const page = await mountCheckout();
    const saved = gate();
    answers.selectionReady = saved.opened;
    await page.chooseDelivery();
    await page.button().trigger("click");
    // long enough for a check that does not wait for the switch
    await new Promise((resolve) => setTimeout(resolve, 100));
    saved.open();

    await vi.waitFor(() => expect(page.text()).toContain(TOTAL_CHANGED));
    expect(mocks.placeOrder).not.toHaveBeenCalled();
    expect(page.total()).toContain("14,50");
  });

  it("compares with the total at the press, not with a cart that came during the checks", async () => {
    const page = await mountCheckout();
    const accepts = gate();
    mocks.checkAcceptsOrders.mockImplementation(async () => {
      await accepts.opened;
      return true;
    });
    await page.button().trigger("click");
    answers.cart = DELIVERY_CART;
    await useCartData().refresh();
    accepts.open();

    await vi.waitFor(() => expect(page.text()).toContain(TOTAL_CHANGED));
    expect(mocks.placeOrder).not.toHaveBeenCalled();
  });

  it("orders with one press when a blocked payment method is replaced at the same total", async () => {
    const page = await mountCheckout();
    answers.cart = {
      ...PICKUP_CART,
      messages: [
        {
          code: "payment_method_blocked",
          severity: "warning",
          text: "the backend's text",
          subjectId: null,
        },
      ],
    };
    answers.selection = { shippingMethodId: "pickup", paymentMethodId: "card" };
    answers.cartAfterSelection = { ...PICKUP_CART, paymentMethodId: "card" };

    await page.button().trigger("click");
    await vi.waitFor(() => expect(mocks.placeOrder).toHaveBeenCalledOnce());
    expect(answers.selected).toEqual([answers.selection]);
    expect(page.text()).not.toContain(TOTAL_CHANGED);
  });

  // the backend then names the order already placed
  it("leaves a cart another tab has ordered to the backend's answer", async () => {
    const page = await mountCheckout();
    answers.cart = cart({ lines: [], subtotal: eur(0), total: eur(0) });
    await page.button().trigger("click");
    await vi.waitFor(() => expect(mocks.placeOrder).toHaveBeenCalledOnce());
    expect(page.text()).not.toContain(TOTAL_CHANGED);
  });
});
