import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  mockNuxtImport,
  mountSuspended,
  registerEndpoint,
} from "@nuxt/test-utils/runtime";
import { createError, readBody, type H3Event } from "h3";
import type { VueWrapper } from "@vue/test-utils";
import { defineComponent, h, onMounted, ref } from "vue";
import Summary from "~/components/Checkout/Summary.vue";
import type { Address, Cart, GuestDetails, Orderer } from "../../shared/domain";
import { cart, cartLine } from "../support/cart";
import { eur } from "../support/dishes";
import { canBePressed } from "../support/buttons";
import { todayOnly } from "../support/todayOnly";

/**
 * The checkout after an address was saved, without a reload: the cart (its
 * total, delivery costs and blocked methods) and the payment methods are
 * the new address's. The real composables with a backend that delivers to
 * 12347 only, takes cash in 12345 only and asks 1,00 more elsewhere.
 */
const { backend } = vi.hoisted(() => ({
  backend: {
    postalCode: null as string | null,
    billingPostalCode: null as string | null,
    paymentMethodId: "card",
    cartFails: false,
    cartLoads: 0,
    /** How long each of the next carts takes, once it is made. */
    carts: [] as Promise<void>[],
    listLoads: 0,
    listFails: false,
    /** The next save lands, its answer does not. */
    answerLost: false,
    /** The next save lands, but the backend did not say so in time. */
    unavailable: false,
    placeOrder: vi.fn(),
  },
}));

const takesCash = () => backend.postalCode === "12345";

const theCart = (): Cart => {
  const shippingCosts = backend.postalCode === "12345" ? 250 : 350;
  return cart({
    lines: [cartLine({ totalPrice: eur(1200) })],
    subtotal: eur(1200),
    shippingCosts: eur(shippingCosts),
    total: eur(1200 + shippingCosts),
    shippingMethodId: "delivery",
    paymentMethodId: backend.paymentMethodId,
    messages: [
      ...(backend.postalCode === "12347"
        ? []
        : [
            {
              code: "shipping_method_blocked" as const,
              severity: "error" as const,
              text: "",
              subjectId: "delivery",
            },
          ]),
      ...(backend.paymentMethodId === "cash" && !takesCash()
        ? [
            {
              code: "payment_method_blocked" as const,
              severity: "error" as const,
              text: "",
              subjectId: "cash",
              subjectName: "Bar",
            },
          ]
        : []),
    ],
  });
};

const address = (id: string, postalCode: string) =>
  ({ id, postalCode, city: "Musterstadt" }) as Address;

const theOrderer = (): Orderer | null =>
  backend.postalCode === null
    ? null
    : ({
        customer: { id: "c", guest: true, email: "max@example.com" },
        billingAddress: address(
          "billing",
          backend.billingPostalCode ?? backend.postalCode,
        ),
        deliveryAddress: address("delivery", backend.postalCode),
      } as unknown as Orderer);

async function saved(change: () => void) {
  change();
  if (backend.answerLost) {
    backend.answerLost = false;
    throw createError({ statusCode: 502 });
  }
  if (backend.unavailable) {
    backend.unavailable = false;
    throw createError({
      statusCode: 503,
      data: { code: "backend_unavailable" },
    });
  }
  return theOrderer();
}

registerEndpoint("/api/cart", async () => {
  backend.cartLoads++;
  if (backend.cartFails) throw createError({ statusCode: 503 });
  const now = theCart();
  await backend.carts.shift();
  return now;
});
registerEndpoint("/api/checkout/payment-methods", () => {
  backend.listLoads++;
  if (backend.listFails) throw createError({ statusCode: 503 });
  return (takesCash() ? ["cash", "card"] : ["card"]).map((id) => ({
    id,
    name: id === "cash" ? "Bar" : "Karte",
    description: null,
    media: null,
    redirects: false,
    preferred: false,
  }));
});
registerEndpoint("/api/checkout/orderer", () => ({ orderer: theOrderer() }));
registerEndpoint("/api/checkout/guest", {
  method: "POST",
  handler: async (event: H3Event) => {
    const body = await readBody<GuestDetails>(event);
    return saved(() => {
      backend.billingPostalCode = body.billingAddress.postalCode;
      backend.postalCode = (
        body.deliveryAddress ?? body.billingAddress
      ).postalCode;
    });
  },
});
registerEndpoint("/api/checkout/orderer/addresses/delivery", {
  method: "PATCH",
  handler: async (event: H3Event) => {
    const { postalCode } = await readBody<Address>(event);
    return saved(() => (backend.postalCode = postalCode));
  },
});
const theSelection = () => ({
  shippingMethodId: "delivery",
  paymentMethodId: backend.paymentMethodId,
});
registerEndpoint("/api/checkout/selection", {
  method: "GET",
  handler: theSelection,
});
registerEndpoint("/api/checkout/selection", {
  method: "POST",
  handler: async (event: H3Event) => {
    Object.assign(backend, await readBody(event));
    return theSelection();
  },
});

mockNuxtImport("usePlaceOrder", () => () => ({
  placeOrder: backend.placeOrder,
}));
mockNuxtImport("navigateTo", () => vi.fn());
mockNuxtImport("useTrackEvent", () => () => ({ trackOrder: vi.fn() }));
mockNuxtImport("useOpeningHoursData", () => () => ({
  isLoading: ref(false),
  hasFailed: ref(false),
}));
mockNuxtImport("useDeliveryTime", () => () => ({
  ...todayOnly(),
  wishedTimeFor: (time: string) => ({ date: "2026-12-22", time }),
  opensAgain: ref(false),
  openings: ref([]),
  openingOf: () => ({ key: 1 }),
  describeTime: () => null,
  earliestLeft: ref(null),
}));
mockNuxtImport("useShopConfig", () => () => ({
  acceptsOrders: ref(true),
  refresh: vi.fn(),
  checkAcceptsOrders: async () => true,
}));

const SHIPPING_METHODS = [
  {
    id: "delivery",
    name: "Lieferung",
    fulfillment: "delivery",
    description: null,
    leadTime: null,
    media: null,
  },
];
registerEndpoint("/api/checkout/shipping-methods", () => SHIPPING_METHODS);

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

const ORDER = "Zahlungspflichtig bestellen";
const wait = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));

let wrapper: VueWrapper | undefined;

/** The checkout of a guest at `postalCode` (null: no details yet). */
async function open(
  postalCode: string | null,
  stubs: Record<string, boolean> = {},
) {
  backend.postalCode = postalCode;
  useCartData().setCart(theCart());
  useState("checkout-orderer").value = undefined;
  wrapper = await mountSuspended(Summary, {
    global: {
      stubs: {
        UserDetail: true,
        CheckoutLoginOrRegister: true,
        CheckoutDeliveryTimeSelect: ValidTime,
        CheckoutVoucherInput: true,
        LazyCartUpsell: true,
        ...stubs,
      },
    },
  });
  await wait();
  const page = wrapper;
  const button = () => page.findAll("button").at(-1)!;
  return {
    button: () => button().text(),
    isFree: () => canBePressed(button()),
    press: () => button().trigger("click"),
    pickDelivery: () =>
      page.get('[role="radio"][value="delivery"]').trigger("click"),
    text: () => page.text().replace(/\s+/g, " "),
    total: () => page.get("dl").text().replace(/\s+/g, " "),
    alerts: () => page.findAll('[role="alert"]').map((node) => node.text()),
    payments: () =>
      ["cash", "card"].filter((id) =>
        page.find(`[role="radio"][value="${id}"]`).exists(),
      ),
  };
}

const moveTo = (postalCode: string) =>
  useCheckoutOrderer().updateAddress(address("delivery", postalCode));

const guest = (billing: string, delivery?: string) =>
  ({
    email: "max@example.com",
    billingAddress: { postalCode: billing },
    deliveryAddress: delivery ? { postalCode: delivery } : null,
  }) as unknown as GuestDetails;

beforeEach(() => {
  Object.assign(backend, {
    billingPostalCode: null,
    paymentMethodId: "card",
    cartFails: false,
    listFails: false,
    carts: [],
    answerLost: false,
    unavailable: false,
  });
  backend.placeOrder.mockReset().mockReturnValue(new Promise(() => {}));
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { payload } = useNuxtApp();
  payload.data["shipping-methods"] = SHIPPING_METHODS;
  useNuxtData("shipping-methods").data.value = SHIPPING_METHODS;
  useState("checkout-payment-replacement").value = null;
  useState("checkout-order-message").value = null;
  useState("checkout-selection").value = theSelection();
});

afterEach(() => {
  wrapper?.unmount();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the checkout after an address was saved", () => {
  it("frees the order button for a corrected address and blocks it for one outside", async () => {
    const page = await open("99999");
    expect(page.button()).toBe("Lieferung ist hier nicht möglich");
    expect(page.alerts()).toHaveLength(1);

    await moveTo("12347");
    await vi.waitFor(() => expect(page.isFree()).toBe(true));
    expect(page.button()).toBe(ORDER);
    expect(page.alerts()).toEqual([]);

    await moveTo("99999");
    await vi.waitFor(() => expect(page.isFree()).toBe(false));
    expect(page.alerts().join()).toContain("Lieferung ist für Ihre Adresse");
  });

  it("shows the total and the payment methods of the new address", async () => {
    const page = await open("12345");
    expect(page.total()).toContain("14,50");
    expect(page.payments()).toEqual(["cash", "card"]);

    await moveTo("12347");
    await vi.waitFor(() => expect(page.total()).toContain("15,50"));
    await vi.waitFor(() => expect(page.payments()).toEqual(["card"]));
  });

  it("shows those of a guest's first details, with a delivery address of its own", async () => {
    const page = await open(null);
    expect(page.payments()).toEqual(["card"]);

    await useCheckoutOrderer().registerGuest(guest("12347", "12345"));
    await vi.waitFor(() => expect(page.payments()).toEqual(["cash", "card"]));
    await vi.waitFor(() => expect(page.total()).toContain("14,50"));
    expect(page.button()).toBe("Lieferung ist hier nicht möglich");
  });

  it("shows those of a customer who logs in on the page", async () => {
    const page = await open(null);
    expect(page.payments()).toEqual(["card"]);

    backend.postalCode = "12345";
    await useCheckoutOrderer().refresh();
    await vi.waitFor(() => expect(page.payments()).toEqual(["cash", "card"]));
  });

  it("replaces a payment method the address rules out, with the notice", async () => {
    const page = await open("12345");
    await useCheckoutMethods().selectPaymentMethod("cash");
    await useCartData().refresh();

    await moveTo("12347");
    await vi.waitFor(() =>
      expect(page.text()).toContain("Zahlungsart geändert: Karte statt Bar"),
    );
    await vi.waitFor(() => expect(page.isFree()).toBe(true));
    expect(backend.paymentMethodId).toBe("card");
  });

  it("shows the last of two addresses, also when the cart of the first is late", async () => {
    const page = await open("12347");
    let release = () => {};
    backend.carts.push(new Promise((resolve) => (release = resolve)));
    await moveTo("99999");
    await vi.waitFor(() => expect(backend.carts).toHaveLength(0));
    const { cartLoads } = backend;
    await moveTo("12347");
    release();
    await vi.waitFor(() => {
      expect(backend.cartLoads).toBeGreaterThan(cartLoads);
      expect(page.isFree()).toBe(true);
    });
    // and it stays free
    await wait(150);
    expect(page.isFree()).toBe(true);
    expect(page.alerts()).toEqual([]);

    backend.carts.push(new Promise((resolve) => (release = resolve)));
    await moveTo("12347");
    await vi.waitFor(() => expect(backend.carts).toHaveLength(0));
    await moveTo("99999");
    release();
    await vi.waitFor(() => expect(page.isFree()).toBe(false));
  });

  it("loads the cart again after an address whose answer was lost", async () => {
    const page = await open("99999");
    backend.answerLost = true;
    await expect(moveTo("12347")).rejects.toThrow();
    await vi.waitFor(() => expect(page.isFree()).toBe(true));
  });

  it("loads the cart again when the backend did not confirm the address", async () => {
    const page = await open("99999");
    backend.unavailable = true;
    await expect(moveTo("12347")).rejects.toThrow();
    await vi.waitFor(() => expect(page.isFree()).toBe(true));
  });

  it("follows also with a shipping section of the shop's own", async () => {
    const page = await open(null, { CheckoutPaymentAndDelivery: true });
    const { cartLoads, listLoads } = backend;
    await useCheckoutOrderer().registerGuest(guest("12347"));
    await vi.waitFor(() => expect(page.isFree()).toBe(true));
    await moveTo("99999");
    await vi.waitFor(() => expect(page.isFree()).toBe(false));
    await wait(100);
    expect(backend.cartLoads).toBe(cartLoads + 2);
    expect(backend.listLoads).toBe(listLoads + 2);
  });

  it("asks nothing more once the cart and the payment methods are there", async () => {
    await open("99999");
    const { cartLoads, listLoads } = backend;
    await moveTo("12347");
    await wait(200);
    expect(backend.cartLoads).toBe(cartLoads + 1);
    expect(backend.listLoads).toBe(listLoads + 1);
  });
});

describe("payment methods that do not load after an address", () => {
  it("are asked for again by a click on the shown shipping method", async () => {
    const page = await open("12347");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    backend.listFails = true;
    const { listLoads } = backend;
    await moveTo("12345");
    for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(1_000);
    vi.useRealTimers();
    // four tries, and the browser asks twice for a load that failed
    await vi.waitFor(() => expect(backend.listLoads).toBe(listLoads + 8));
    expect(page.total()).toContain("14,50");
    expect(page.payments()).toEqual(["card"]);

    backend.listFails = false;
    await page.pickDelivery();
    await vi.waitFor(() => expect(page.payments()).toEqual(["cash", "card"]));

    // nothing is missing any more: the next click asks for nothing
    const { cartLoads, listLoads: loaded } = backend;
    await page.pickDelivery();
    await wait();
    expect(backend.cartLoads).toBe(cartLoads);
    expect(backend.listLoads).toBe(loaded);
  });
});

describe("a cart that does not load after a corrected address", () => {
  it("is loaded again on its own", async () => {
    const page = await open("99999");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    backend.cartFails = true;
    const { cartLoads } = backend;
    await moveTo("12347");
    // the browser asks twice for a load that failed
    await vi.waitFor(() => expect(backend.cartLoads).toBe(cartLoads + 2));
    backend.cartFails = false;
    await vi.advanceTimersByTimeAsync(2_000);
    await vi.waitFor(() => expect(page.total()).toContain("15,50"));
    expect(page.isFree()).toBe(true);
  });

  it("never blocks the order button for good: the press loads and decides", async () => {
    const page = await open("99999");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    backend.cartFails = true;
    await moveTo("12347");
    for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(1_000);
    vi.useRealTimers();
    await vi.waitFor(() => expect(page.isFree()).toBe(true));
    const { cartLoads } = backend;
    await wait();
    expect(backend.cartLoads).toBe(cartLoads);

    // still outside after all: nothing is ordered
    backend.cartFails = false;
    backend.postalCode = "99999";
    await page.press();
    await vi.waitFor(() =>
      expect(page.text()).toContain("Lieferung ist nicht möglich"),
    );
    expect(page.isFree()).toBe(false);
    expect(backend.placeOrder).not.toHaveBeenCalled();

    // the message goes with the address it was about
    await moveTo("12347");
    await vi.waitFor(() => expect(page.isFree()).toBe(true));
    expect(page.alerts()).toEqual([]);
    await page.press();
    await vi.waitFor(() => expect(backend.placeOrder).toHaveBeenCalledOnce());
  });
});
