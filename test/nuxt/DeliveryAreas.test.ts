import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  mockNuxtImport,
  mountSuspended,
  registerEndpoint,
} from "@nuxt/test-utils/runtime";
import { flushPromises } from "@vue/test-utils";
import { defineComponent, h, onMounted, ref } from "vue";
import CartQuickView from "~/components/Cart/QuickView.vue";
import DeliveryAreaNotice from "~/components/Checkout/DeliveryArea.vue";
import Summary from "~/components/Checkout/Summary.vue";
import type {
  Cart,
  Customer,
  DeliveryArea,
  DeliveryRefusal,
  Orderer,
  ShippingMethod,
} from "../../shared/domain";
import { cart, cartLine } from "../support/cart";
import { eur } from "../support/dishes";

/**
 * Delivery areas in cart and checkout: what the guest reads for the cart
 * the backend answers, and that nothing shows or is asked without areas.
 */
const { answers, asked, mocks } = vi.hoisted(() => ({
  answers: {
    cart: undefined as unknown,
    area: undefined as unknown,
    areaReady: Promise.resolve() as Promise<void>,
    /** How long each of the next cart answers takes. */
    cartDelays: [] as Promise<void>[],
    /** The orderer a changed address answers. */
    changed: undefined as unknown,
  },
  asked: [] as string[],
  mocks: { placeOrder: vi.fn() },
}));

registerEndpoint("/api/cart", async () => {
  asked.push("cart");
  // the cart as the backend has it when it is asked, however late it answers
  const now = answers.cart as Cart;
  await answers.cartDelays.shift();
  return now;
});
registerEndpoint("/api/checkout/delivery-area", async () => {
  asked.push("area");
  await answers.areaReady;
  return { area: answers.area as DeliveryArea | null };
});
registerEndpoint("/api/checkout/orderer", () => ({ orderer: ORDERER }));
registerEndpoint("/api/checkout/orderer/addresses/a", {
  method: "PATCH",
  handler: () => answers.changed,
});
registerEndpoint("/api/checkout/selection", {
  method: "POST",
  handler: () => {
    // the pickup needs no area
    answers.cart = cartWith({ shippingMethodId: "pickup" });
    return { shippingMethodId: "pickup", paymentMethodId: "cash" };
  },
});

mockNuxtImport("usePlaceOrder", () => () => ({ placeOrder: mocks.placeOrder }));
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
  checkAcceptsOrders: vi.fn().mockResolvedValue(true),
}));

const TOWN: DeliveryArea = {
  id: "town",
  name: "Stadtgebiet",
  minimumOrderValue: eur(1500),
  deliveryFee: eur(250),
};
const VILLAGE: DeliveryArea = {
  id: "village",
  name: "Musterdorf",
  minimumOrderValue: eur(0),
  deliveryFee: eur(0),
};
const method = (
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
const DELIVERY = method("delivery", "Lieferung", "delivery");
const PICKUP = method("pickup", "Abholung", "pickup");

const ORDERER = {
  customer: { id: "c", guest: true, email: "max@example.com" },
  billingAddress: { id: "a", postalCode: "12345", city: "Musterstadt" },
  deliveryAddress: { id: "a", postalCode: "12345", city: "Musterstadt" },
} as unknown as Orderer;

const cartWith = (fields: Partial<Cart> = {}): Cart =>
  cart({
    lines: [cartLine({ totalPrice: eur(1200) })],
    subtotal: eur(1200),
    total: eur(1200),
    shippingMethodId: "delivery",
    paymentMethodId: "cash",
    ...fields,
  });
const refusedCart = (minimum: DeliveryRefusal["minimum"]) =>
  cartWith({
    messages: [
      {
        code: minimum ? "minimum_order_value" : "delivery_area_outside",
        severity: "error",
        text: "the backend's text",
        subjectId: null,
        delivery: { postalCode: "12345", city: "Musterstadt", minimum },
      },
    ],
  });
const BELOW_MINIMUM = refusedCart({
  areaName: "Stadtgebiet",
  value: eur(1500),
  missing: eur(300),
});
const OUTSIDE = refusedCart(null);

function given(options: {
  areas?: DeliveryArea[];
  cart?: Cart;
  known?: boolean;
  methods?: ShippingMethod[];
}) {
  const { payload } = useNuxtApp();
  payload.data["shop-config"] = {
    acceptsOrders: true,
    currency: "EUR",
    ...(options.areas && { deliveryAreas: options.areas }),
  };
  payload.data["shipping-methods"] = options.methods ?? [DELIVERY, PICKUP];
  useNuxtData("shop-config").data.value = payload.data["shop-config"];
  useNuxtData("shipping-methods").data.value = payload.data["shipping-methods"];
  answers.cart = options.cart ?? cartWith();
  useCartData().setCart(answers.cart as Cart);
  useState<Customer | null>("customer").value = options.known
    ? ORDERER.customer
    : null;
  useState("checkout-orderer").value = options.known ? ORDERER : null;
  useState("checkout-delivery-area").value = null;
  useState("checkout-order-message").value = null;
  useState("checkout-selection").value = {
    shippingMethodId: "delivery",
    paymentMethodId: "cash",
  };
}

const words = (text: string) => text.replace(/\s+/g, " ").trim();

beforeEach(() => {
  asked.length = 0;
  answers.cartDelays.length = 0;
  answers.areaReady = Promise.resolve();
  answers.area = TOWN;
  mocks.placeOrder.mockReset();
});

describe("the cart", () => {
  it("lists the areas while the address is unknown, without a request", async () => {
    given({ areas: [TOWN, VILLAGE] });
    const wrapper = await mountSuspended(CartQuickView);
    expect(wrapper.findAll("details li").map((li) => words(li.text()))).toEqual(
      [
        "Stadtgebietab 15,00 € · Lieferkosten 2,50 €",
        "Musterdorf Lieferung kostenlos",
      ],
    );
    expect(wrapper.get("details").attributes("open")).toBeDefined();
    // the fee is not known yet, so nothing promises a free delivery
    expect(words(wrapper.get("dl").text())).toContain(
      "Lieferungje nach Adresse",
    );
    expect(asked).toEqual([]);
  });

  it("folds a long list", async () => {
    given({
      areas: [1, 2, 3, 4].map((n) => ({ ...TOWN, id: `${n}`, name: `G${n}` })),
    });
    const wrapper = await mountSuspended(CartQuickView);
    expect(wrapper.get("details").attributes("open")).toBeUndefined();
  });

  it("lists no areas for a pickup or a known address", async () => {
    given({ areas: [TOWN], cart: cartWith({ shippingMethodId: "pickup" }) });
    const pickup = await mountSuspended(CartQuickView);
    expect(pickup.find("details").exists()).toBe(false);
    expect(pickup.get("dl").text()).toContain("kostenlos");

    given({ areas: [TOWN], known: true });
    const known = await mountSuspended(CartQuickView);
    expect(known.find("details").exists()).toBe(false);
  });

  it("announces how much is missing", async () => {
    given({ areas: [TOWN], cart: BELOW_MINIMUM, known: true });
    const wrapper = await mountSuspended(CartQuickView);
    expect(words(wrapper.get('[role="status"]').text())).toBe(
      "!Es fehlen noch 3,00 € bis zum Mindestbestellwert. Im Liefergebiet Stadtgebiet liefern wir ab 15,00 €.",
    );
  });

  it.each([
    ["free", eur(0), eur(1200)],
    ["priced", eur(190), eur(1390)],
  ])(
    "names no fee and a total without it for a %s method and no area",
    async (_, shippingCosts, total) => {
      const priced = { shippingCosts, total };
      for (const [cart, known] of [
        [cartWith(priced), false],
        [{ ...OUTSIDE, ...priced }, true],
      ] as const) {
        given({ areas: [TOWN], cart, known });
        const wrapper = await mountSuspended(CartQuickView);
        expect(words(wrapper.get("dl").text())).toBe(
          "Lieferungje nach AdresseGesamt ohne Lieferung12,00 €",
        );
      }
    },
  );

  it("keeps the price of a pickup", async () => {
    given({
      areas: [TOWN],
      cart: cartWith({
        shippingMethodId: "pickup",
        shippingCosts: eur(190),
        total: eur(1390),
      }),
    });
    const wrapper = await mountSuspended(CartQuickView);
    expect(words(wrapper.get("dl").text())).toBe(
      "Lieferung1,90 €Gesamt13,90 €",
    );
  });

  it("shows nothing without areas, whatever the backend says", async () => {
    given({ cart: BELOW_MINIMUM });
    const wrapper = await mountSuspended(CartQuickView);
    expect(wrapper.text()).not.toMatch(/Mindestbestellwert|je nach Adresse/);
    expect(wrapper.find("details").exists()).toBe(false);
    expect(wrapper.get("dl").text()).toContain("kostenlos");
  });
});

describe("the notice below the address", () => {
  it("names area, minimum and the cart's delivery costs", async () => {
    // the fee is the cart's, not the area's: e.g. a voucher for delivery
    given({
      areas: [TOWN],
      cart: cartWith({ shippingCosts: eur(100) }),
      known: true,
    });
    useState("checkout-delivery-area").value = TOWN;
    const wrapper = await mountSuspended(DeliveryAreaNotice);
    expect(words(wrapper.text())).toBe(
      "Wir liefern zu Ihnen: Liefergebiet StadtgebietMindestbestellwert 15,00 € · Lieferkosten 1,00 €",
    );
  });

  it("offers the pickup outside every area and keeps the focus", async () => {
    given({ areas: [TOWN], cart: OUTSIDE, known: true });
    const wrapper = await mountSuspended(DeliveryAreaNotice, {
      attachTo: document.body,
    });
    expect(wrapper.text()).toContain(
      "Wir liefern leider nicht nach 12345 Musterstadt.",
    );
    await wrapper.get("button").trigger("click");
    await vi.waitFor(() =>
      expect(wrapper.text()).toBe("Sie holen Ihre Bestellung bei uns ab."),
    );
    expect(document.activeElement).toBe(wrapper.element);
    wrapper.unmount();
  });

  it("asks for another address when the shop has no pickup", async () => {
    given({
      areas: [TOWN],
      cart: OUTSIDE,
      known: true,
      methods: [DELIVERY],
    });
    const wrapper = await mountSuspended(DeliveryAreaNotice);
    expect(wrapper.find("button").exists()).toBe(false);
    expect(wrapper.text()).toContain("Bitte geben Sie eine andere Adresse an.");
  });

  it("leads back to the menu below the minimum", async () => {
    given({ areas: [TOWN], cart: BELOW_MINIMUM, known: true });
    const wrapper = await mountSuspended(DeliveryAreaNotice);
    expect(wrapper.get("a").attributes("href")).toMatch(/speisekarte/i);
    expect(words(wrapper.text())).toContain("Es fehlen noch 3,00 €");
  });
});

/** A promise the test resolves by hand. */
function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
}

describe("a new address", () => {
  it("shows at once and does not wait for its area", async () => {
    given({ areas: [TOWN] });
    const area = gate();
    answers.areaReady = area.opened;
    useState("checkout-orderer").value = undefined;
    const { refresh, orderer } = useCheckoutOrderer();
    await refresh();
    expect(orderer.value).toMatchObject({ customer: { id: "c" } });

    const notice = await mountSuspended(DeliveryAreaNotice);
    expect(notice.text()).toBe("Liefergebiet wird geprüft …");
    area.open();
    await vi.waitFor(() =>
      expect(notice.text()).toContain("Liefergebiet Stadtgebiet"),
    );
  });

  it("asks for the area once and shows the cart's fee without an answer", async () => {
    given({
      areas: [TOWN],
      cart: cartWith({ shippingCosts: eur(250), total: eur(1450) }),
    });
    answers.area = undefined;
    answers.areaReady = Promise.reject(new Error("503"));
    answers.areaReady.catch(() => {});
    await useCheckoutOrderer().refresh();
    const notice = await mountSuspended(DeliveryAreaNotice);
    await vi.waitFor(() =>
      expect(words(notice.text())).toBe("Lieferkosten 2,50 €"),
    );
    expect(asked.filter((entry) => entry === "area")).toHaveLength(1);
  });

  it("stays when the check of the address before it answers late", async () => {
    given({ areas: [TOWN] });
    const late = gate();
    answers.areaReady = late.opened;
    useState("checkout-orderer").value = undefined;
    const { refresh, updateAddress, orderer } = useCheckoutOrderer();
    const loading = refresh();
    await vi.waitFor(() => expect(asked).toContain("area"));

    const moved = { ...ORDERER.billingAddress, city: "Musterdorf" };
    answers.changed = {
      ...ORDERER,
      billingAddress: moved,
      deliveryAddress: moved,
    };
    answers.area = VILLAGE;
    answers.areaReady = Promise.resolve();
    await updateAddress(moved);
    await vi.waitFor(() =>
      expect(useDeliveryAreas().addressArea.value).toEqual(VILLAGE),
    );

    late.open();
    await loading;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(orderer.value?.deliveryAddress.city).toBe("Musterdorf");
    expect(useDeliveryAreas().addressArea.value).toEqual(VILLAGE);
  });

  it("promises no fee until the cart knows it", async () => {
    given({
      areas: [TOWN],
      cart: cartWith({ shippingCosts: eur(190), total: eur(1390) }),
      known: true,
    });
    answers.changed = ORDERER;
    const cart = gate();
    answers.cartDelays = [cart.opened];
    const wrapper = await mountSuspended(CartQuickView);
    await useCheckoutOrderer().updateAddress(ORDERER.billingAddress);
    await vi.waitFor(() =>
      expect(wrapper.get("dl").text()).toContain("je nach Adresse"),
    );
    cart.open();
    await vi.waitFor(() =>
      expect(words(wrapper.get("dl").text())).toContain("1,90 €"),
    );
  });

  it("asks nothing more without areas", async () => {
    given({});
    await useCheckoutOrderer().refresh();
    answers.changed = ORDERER;
    await useCheckoutOrderer().updateAddress(ORDERER.billingAddress);
    expect(asked).toEqual([]);
  });
});

describe("a late cart", () => {
  it("does not bring a refusal back after a newer cart", async () => {
    given({ areas: [TOWN], cart: OUTSIDE, known: true });
    const late = gate();
    answers.cartDelays = [late.opened];
    const { refresh } = useCartData();
    const delivery = refresh();
    await vi.waitFor(() => expect(asked).toEqual(["cart"]));
    answers.cart = cartWith({ shippingMethodId: "pickup" });
    await refresh();
    expect(useDeliveryAreas().refusal.value).toBeNull();
    late.open();
    // the late caller gets the cart as it is known now
    expect((await delivery).shippingMethodId).toBe("pickup");
    expect(useDeliveryAreas().refusal.value).toBeNull();
  });

  it("does not undo a write that was answered meanwhile", async () => {
    const quantity = (count: number) =>
      cartWith({ lines: [cartLine({ quantity: count })] });
    given({ areas: [TOWN], cart: quantity(2), known: true });
    const late = gate();
    answers.cartDelays = [late.opened];
    const { refresh, setCart, count } = useCartData();
    const loading = refresh();
    await vi.waitFor(() => expect(asked).toEqual(["cart"]));
    setCart(quantity(3));
    late.open();
    await loading;
    expect(count.value).toBe(3);
  });
});

describe("the order button", () => {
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
  async function mountSummary() {
    const wrapper = await mountSuspended(Summary, {
      global: {
        stubs: {
          UserDetail: true,
          CheckoutLoginOrRegister: true,
          CheckoutPaymentAndDelivery: true,
          CheckoutDeliveryTimeSelect: ValidTime,
          CheckoutVoucherInput: true,
          CartUpsell: true,
          LazyCartUpsell: true,
        },
      },
    });
    await flushPromises();
    return { wrapper, button: () => wrapper.findAll("button").at(-1)! };
  }

  it("cannot be pressed while the backend would refuse, and says why", async () => {
    given({ areas: [TOWN], cart: BELOW_MINIMUM, known: true });
    const { button } = await mountSummary();
    expect(words(button().text())).toBe(
      "Noch 3,00 € bis zum Mindestbestellwert",
    );
    expect(button().attributes("disabled")).toBeDefined();
  });

  it("names the refusal of an order the page thought fine", async () => {
    given({ areas: [TOWN], known: true });
    mocks.placeOrder.mockImplementation(async () => {
      answers.cart = OUTSIDE;
      throw Object.assign(new Error("409"), {
        data: { data: { code: "delivery_area_outside" } },
      });
    });
    const { wrapper, button } = await mountSummary();
    await vi.waitFor(() =>
      expect(button().attributes("disabled")).toBeUndefined(),
    );
    await button().trigger("click");
    await vi.waitFor(() =>
      expect(wrapper.get('[role="status"]').text()).toContain(
        "Wir liefern leider nicht nach 12345 Musterstadt.",
      ),
    );
    expect(mocks.placeOrder).toHaveBeenCalledOnce();
    expect(wrapper.text()).not.toContain("Bestellung fehlgeschlagen");
    expect(button().text()).toBe("Lieferung an diese Adresse nicht möglich");
  });

  it("sends no order when the cart loaded before it is refused", async () => {
    given({ areas: [TOWN], known: true });
    const { button } = await mountSummary();
    await vi.waitFor(() =>
      expect(button().attributes("disabled")).toBeUndefined(),
    );
    answers.cart = OUTSIDE;
    await button().trigger("click");
    await vi.waitFor(() =>
      expect(button().text()).toBe("Lieferung an diese Adresse nicht möglich"),
    );
    expect(mocks.placeOrder).not.toHaveBeenCalled();
  });

  it("keeps the generic failure with the storefront's switch off", async () => {
    given({ cart: OUTSIDE, known: true });
    mocks.placeOrder.mockRejectedValue(
      Object.assign(new Error("409"), {
        data: { data: { code: "delivery_area_outside" } },
      }),
    );
    const { wrapper, button } = await mountSummary();
    expect(button().text()).toBe("Zahlungspflichtig bestellen");
    await button().trigger("click");
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain("Bestellung fehlgeschlagen"),
    );
    expect(asked).not.toContain("area");
  });
});
