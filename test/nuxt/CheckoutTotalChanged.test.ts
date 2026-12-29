import { shownLines } from "~/utils/shownLines";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  mockNuxtImport,
  mountSuspended,
  registerEndpoint,
} from "@nuxt/test-utils/runtime";
import { getQuery, type H3Event } from "h3";
import { flushPromises } from "@vue/test-utils";
import { defineComponent, h, onMounted, ref } from "vue";
import Summary from "~/components/Checkout/Summary.vue";
import type {
  Cart,
  CheckoutSelection,
  Orderer,
  PaymentMethod,
  ShippingMethod,
} from "../../shared/domain";
import { cart, cartLine } from "../support/cart";
import { eur } from "../support/dishes";
import { canBePressed } from "../support/buttons";
import { todayOnly } from "../support/todayOnly";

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
    /** How long each of the next cart answers takes. */
    cartDelays: [] as Promise<void>[],
    cartsAsked: 0,
    selectionsAsked: 0,
    selection: undefined as unknown,
    /** The backend saves a method, quantity or voucher only then. */
    writeReady: Promise.resolve() as Promise<void>,
    /** The next writes: refused, or without an answer. */
    writes: [] as ("refused" | "never" | "lost" | "late")[],
    /** What a "late" write waits for on the server. */
    turn: Promise.resolve() as Promise<void>,
    /** The selection as the backend has it; undefined: it does not answer. */
    savedSelection: undefined as unknown,
    /** The backend's cart once a method was chosen. */
    cartAfterSelection: undefined as unknown,
    paymentMethods: [] as unknown[],
    selected: [] as unknown[],
  },
  mocks: { placeOrder: vi.fn(), checkAcceptsOrders: vi.fn() },
}));

/** The page's requests under way, and those a test holds back. */
const noRequests = () => ({ running: 0, held: 0 });
/** Of the running test; one left over from the test before counts there. */
let requests = noRequests();

/** What a request waits for until the test lets it go on. */
async function heldBy(gate: Promise<void> | undefined) {
  const ofTest = requests;
  ofTest.held++;
  await gate;
  ofTest.held--;
}

// the real one, also while a test fakes the timers
const startTimeout = globalThis.setTimeout;
const nextTurn = () => new Promise((resolve) => startTimeout(resolve, 20));

/**
 * Waits until `check` passes. The patience is counted in turns of the event
 * loop the page works in, not in milliseconds: a busy machine slows both
 * down alike (`vi.waitFor` gave up after a second in which the page had
 * hardly run).
 */
async function until<T>(check: () => T): Promise<T> {
  for (let turns = 1; ; turns++) {
    try {
      return check();
    } catch (error) {
      if (turns === 100) throw error;
    }
    if (vi.isFakeTimers()) vi.advanceTimersByTime(50);
    await nextTurn();
  }
}

/**
 * Waits until the page has done all it can: every request is answered or
 * held back by the test, and the answers have been worked on.
 */
async function atRest() {
  for (let quiet = 0; quiet < 3;) {
    await nextTurn();
    await flushPromises();
    quiet = requests.running === requests.held ? quiet + 1 : 0;
  }
}

/** What becomes of a write before the backend saves it. */
async function writeOutcome() {
  await heldBy(answers.writeReady);
  const outcome = answers.writes.shift();
  if (outcome === "late") await heldBy(answers.turn);
  if (outcome === "never") await heldBy(new Promise(() => {}));
  if (outcome === "refused") {
    throw Object.assign(new Error(), { statusCode: 503 });
  }
  return outcome;
}

registerEndpoint("/api/cart", async () => {
  answers.cartsAsked++;
  // the cart as the backend has it when it is asked, however late it answers
  const now = answers.cart as Cart;
  if (answers.cartFails) throw Object.assign(new Error(), { statusCode: 503 });
  await heldBy(answers.cartDelays.shift());
  return now;
});
registerEndpoint("/api/cart/lines/line-1", {
  method: "PATCH",
  handler: async () => {
    await writeOutcome();
    return (answers.cart = TWO_CART);
  },
});
registerEndpoint("/api/cart/vouchers", {
  method: "POST",
  handler: async () => {
    await heldBy(answers.writeReady);
    return (answers.cart = VOUCHER_CART);
  },
});
registerEndpoint("/api/checkout/shipping-methods", () => SHIPPING_METHODS);
registerEndpoint("/api/checkout/orderer", () => ({ orderer: ORDERER }));
registerEndpoint(
  "/api/checkout/payment-methods",
  () => answers.paymentMethods as PaymentMethod[],
);
registerEndpoint("/api/checkout/selection", {
  method: "POST",
  handler: async () => {
    const outcome = await writeOutcome();
    answers.selected.push(answers.selection);
    answers.cart = answers.cartAfterSelection;
    if (outcome === "lost") {
      throw Object.assign(new Error(), { statusCode: 502 });
    }
    return answers.selection;
  },
});

registerEndpoint("/api/checkout/selection", {
  method: "GET",
  handler: async (event: H3Event) => {
    answers.selectionsAsked++;
    if (getQuery(event).settled === "1") await heldBy(answers.turn);
    if (answers.savedSelection) return answers.savedSelection;
    throw Object.assign(new Error(), { statusCode: 503 });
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
  ...todayOnly(),
  wishedTimeFor: (time: string) => ({ date: "2026-12-22", time }),
  opensAgain: ref(false),
  openings: ref([{ key: 1 }]),
  openingOf: () => ({ key: 1 }),
  describeTime: () => null,
  earliestLeft: ref(null),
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
const SHIPPING_METHODS = [
  shipping("pickup", "Abholung", "pickup"),
  shipping("delivery", "Lieferung", "delivery"),
];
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
const TWO_CART: Cart = {
  ...PICKUP_CART,
  lines: [cartLine({ quantity: 2, totalPrice: eur(2400) })],
  subtotal: eur(2400),
  total: eur(2400),
};
const VOUCHER_CART: Cart = {
  ...PICKUP_CART,
  discounts: [{ code: "MINUS2", name: "Gutschein", amount: eur(-200) }],
  subtotal: eur(1000),
  total: eur(1000),
};
const NOT_SAVED = "Eine Änderung wurde eventuell nicht gespeichert";
const PAYMENT_REPLACED = "Die Zahlungsart hat sich geändert";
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
  // the last one, but for the one that says the change was read (#660)
  const button = () =>
    wrapper
      .findAll("button")
      .filter((entry) => entry.text() !== "Verstanden")
      .at(-1)!;
  const isReady = () =>
    until(() => {
      expect(button().text()).toBe("Zahlungspflichtig bestellen");
      expect(canBePressed(button())).toBe(true);
    });
  await isReady();
  // the checks of the mounted page are done
  await atRest();
  return {
    wrapper,
    button,
    isReady,
    text: () => wrapper.text().replace(/\s+/g, " "),
    statuses: () =>
      wrapper.findAll('[role="status"]').map((node) => node.text()),
    status: () => wrapper.get('p[role="status"]'),
    total: () => wrapper.get("dl").text().replace(/\s+/g, " "),
    radio: (id: string) => wrapper.get(`[role="radio"][value="${id}"]`),
    choose: (id: "delivery" | "pickup") =>
      wrapper.get(`[role="radio"][value="${id}"]`).trigger("click"),
  };
}

type Checkout = Awaited<ReturnType<typeof mountCheckout>>;

// only ends a test that hangs: on a busy machine the longest take over 5 s
vi.setConfig({ testTimeout: 30_000 });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  const ofTest = (requests = noRequests());
  const send = globalThis.fetch;
  vi.stubGlobal("fetch", async (...args: Parameters<typeof send>) => {
    ofTest.running++;
    try {
      return await send(...args);
    } finally {
      ofTest.running--;
    }
  });
  useState("checkout-selection-unsure").value = false;
  answers.cart = PICKUP_CART;
  answers.cartFails = false;
  answers.cartDelays.length = 0;
  answers.cartsAsked = 0;
  answers.selectionsAsked = 0;
  answers.selection = {
    shippingMethodId: "delivery",
    paymentMethodId: "cash",
  };
  answers.writeReady = Promise.resolve();
  answers.writes.length = 0;
  answers.turn = Promise.resolve();
  answers.savedSelection = {
    shippingMethodId: "pickup",
    paymentMethodId: "cash",
  };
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
  payload.data["shipping-methods"] = SHIPPING_METHODS;
  useNuxtData("shipping-methods").data.value = payload.data["shipping-methods"];
  useCartData().setCart(PICKUP_CART);
  localStorage.clear();
  useState("cart-changes").value = [];
  useState("checkout-payment-replacement").value = null;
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
    await until(() => expect(page.text()).toContain(TOTAL_CHANGED));
    expect(mocks.placeOrder).not.toHaveBeenCalled();
    expect(page.total()).toContain("13,00");

    await page.isReady();
    await page.button().trigger("click");
    await until(() => expect(mocks.placeOrder).toHaveBeenCalledOnce());
    expect(page.text()).not.toContain(TOTAL_CHANGED);
  });

  it("does not order when a free extra sold out: same total, another cart (#660)", async () => {
    const extra = { id: "dip", name: "Dip", unitPrice: eur(0) };
    const [dish] = PICKUP_CART.lines;
    const revision = { revision: "r1", follows: "r1" };
    answers.cart = {
      ...PICKUP_CART,
      ...revision,
      lines: [{ ...dish!, extras: [extra] }],
    };
    await useCartData().refresh();
    const page = await mountCheckout();
    answers.cart = { ...PICKUP_CART, ...revision };

    await page.button().trigger("click");
    await vi.waitFor(() =>
      expect(page.text()).toContain("„Dip“ ist leider nicht mehr verfügbar"),
    );
    await page.isReady();
    expect(page.text()).toContain("Ihre Bestellung wurde noch nicht");
    // read out once, at the button, and seen at the dish as well
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(page.wrapper.get(".cart-item").text()).toContain("„Dip“");
    const regions = page.wrapper.findAll('[role="status"], [role="alert"]');
    expect(
      regions.filter((region) => region.text().includes("„Dip“")),
    ).toHaveLength(1);
    expect(mocks.placeOrder).not.toHaveBeenCalled();

    await page.button().trigger("click");
    await vi.waitFor(() => expect(mocks.placeOrder).toHaveBeenCalledOnce());
    expect(
      page.wrapper
        .findAll('[role="status"]')
        .some((region) => region.text().includes("„Dip“")),
    ).toBe(false);
  });

  it("orders with one press at the same total", async () => {
    const page = await mountCheckout();
    await page.button().trigger("click");
    await until(() => expect(mocks.placeOrder).toHaveBeenCalledOnce());
    expect(page.text()).not.toContain(TOTAL_CHANGED);
  });

  it("does not order after a method switch whose cart did not arrive", async () => {
    const page = await mountCheckout();
    answers.cartFails = true;
    await page.choose("delivery");
    await until(() => expect(answers.selected).toHaveLength(1));
    await atRest();
    expect(page.total()).toContain("12,00");

    answers.cartFails = false;
    await page.button().trigger("click");
    await until(() => expect(page.text()).toContain(TOTAL_CHANGED));
    expect(mocks.placeOrder).not.toHaveBeenCalled();
    expect(page.total()).toContain("14,50");
  });

  it("does not order while a method switch is still being saved", async () => {
    const page = await mountCheckout();
    const saved = gate();
    answers.writeReady = saved.opened;
    await page.choose("delivery");
    await page.button().trigger("click");
    // what a check does that does not wait for the switch
    await atRest();
    saved.open();

    await until(() => expect(page.text()).toContain(TOTAL_CHANGED));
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

    await until(() => expect(page.text()).toContain(TOTAL_CHANGED));
    expect(mocks.placeOrder).not.toHaveBeenCalled();
  });

  it("does not order by a method that replaced a blocked one, says so and orders on the next press", async () => {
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

    // always there: a screen reader announces only its new text
    const status = page.status();
    expect(status.text()).toBe("");
    expect(page.text()).toContain("Zahlungsart: Bar");

    await page.button().trigger("click");
    await until(() => expect(page.text()).toContain(PAYMENT_REPLACED));
    expect(status.text()).toBe("Zahlungsart geändert: Karte statt Bar");
    // at the shipping method too, but announced once
    expect(page.text().split("Zahlungsart geändert:")).toHaveLength(3);
    expect(page.statuses().join().split("geändert")).toHaveLength(2);
    expect(mocks.placeOrder).not.toHaveBeenCalled();
    expect(answers.selected).toEqual([answers.selection]);

    await page.isReady();
    await page.button().trigger("click");
    await until(() => expect(mocks.placeOrder).toHaveBeenCalledOnce());
    expect(mocks.placeOrder.mock.calls[0]![0].shown.paymentMethodId).toBe(
      "card",
    );
    await until(() => expect(status.text()).toBe(""));
  });

  // nothing on this page knows of the change: a save from before a reload
  // that landed late, or another tab
  describe.each([
    ["shipping", { shippingMethodId: "delivery" }, "delivery"],
    ["payment", { paymentMethodId: "card" }, "card"],
  ])("a %s method the page does not show", (_, change, id) => {
    it("is shown first, also at the same total, and ordered on the next press", async () => {
      const page = await mountCheckout();
      answers.cart = { ...PICKUP_CART, ...change };
      answers.savedSelection = {
        ...(answers.savedSelection as object),
        ...change,
      };
      await page.button().trigger("click");
      await until(() => expect(page.text()).toContain(NOT_SAVED));
      expect(mocks.placeOrder).not.toHaveBeenCalled();
      expect(page.radio(id).attributes("aria-checked")).toBe("true");

      await page.isReady();
      await page.button().trigger("click");
      await until(() => expect(mocks.placeOrder).toHaveBeenCalledOnce());
    });
  });

  it.each([
    ["names no methods", { shippingMethodId: null, paymentMethodId: null }],
    ["differs from the saved selection shown", { paymentMethodId: "card" }],
  ])("orders with one press when the cart %s", async (_, change) => {
    const page = await mountCheckout();
    answers.cart = { ...PICKUP_CART, ...change };
    await page.button().trigger("click");
    await until(() => expect(mocks.placeOrder).toHaveBeenCalledOnce());
    expect(page.text()).not.toContain(NOT_SAVED);
  });

  // the backend then names the order already placed
  it("leaves a cart another tab has ordered to the backend's answer", async () => {
    const page = await mountCheckout();
    answers.cart = cart({ lines: [], subtotal: eur(0), total: eur(0) });
    await page.button().trigger("click");
    await until(() => expect(mocks.placeOrder).toHaveBeenCalledOnce());
    expect(page.text()).not.toContain(TOTAL_CHANGED);
  });

  // from anywhere on the page: the checkout or the cart sheet in the header
  describe.each([
    ["a method switch", "14,50", (page: Checkout) => page.choose("delivery")],
    [
      "a quantity change",
      "24,00",
      () => void useCartMutations().setQuantity("line-1", 2),
    ],
    [
      "a voucher",
      "10,00",
      () => {
        const { voucherCode, applyVoucher } = useVoucherCode();
        voucherCode.value = "MINUS2";
        void applyVoucher();
      },
    ],
  ])("%s during the check", (_, total, change) => {
    it("does not order at the total it leads to", async () => {
      const page = await mountCheckout();
      const checked = gate();
      answers.cartDelays = [checked.opened];
      answers.cartsAsked = 0;
      await page.button().trigger("click");
      // the check has the cart from before the change
      await until(() => expect(answers.cartsAsked).toBe(1));
      const saved = gate();
      answers.writeReady = saved.opened;
      await change(page);
      checked.open();
      // what a check does that does not wait for the change
      await atRest();
      saved.open();

      await until(() => expect(page.text()).toContain(TOTAL_CHANGED));
      expect(mocks.placeOrder).not.toHaveBeenCalled();
      expect(page.total()).toContain(total);

      await page.isReady();
      await page.button().trigger("click");
      await until(() => expect(mocks.placeOrder).toHaveBeenCalledOnce());
    });
  });

  it("gives up without an order when the changes do not end", async () => {
    const page = await mountCheckout();
    let changing = true;
    const { selectPaymentMethod } = useCheckoutMethods();
    answers.selection = { shippingMethodId: "pickup", paymentMethodId: "cash" };
    answers.cartAfterSelection = PICKUP_CART;
    const changes = (async () => {
      while (changing) await selectPaymentMethod("cash");
    })();
    try {
      await page.button().trigger("click");
      await until(() =>
        expect(page.text()).toContain("konnten nicht geprüft werden"),
      );
    } finally {
      // else they go on in the next tests
      changing = false;
      await changes;
    }
    expect(mocks.placeOrder).not.toHaveBeenCalled();
    await page.isReady();
  });

  it("takes the message back once the guest changes the order", async () => {
    const page = await mountCheckout();
    answers.cart = DELIVERY_CART;
    await page.button().trigger("click");
    await until(() => expect(page.text()).toContain(TOTAL_CHANGED));

    // the old total again
    answers.cart = PICKUP_CART;
    await useCartData().refresh();
    await until(() => expect(page.text()).not.toContain(TOTAL_CHANGED));

    answers.cart = DELIVERY_CART;
    await page.button().trigger("click");
    await until(() => expect(page.text()).toContain(TOTAL_CHANGED));
    // another method at the same total
    await page.choose("delivery");
    await until(() => expect(page.text()).not.toContain(TOTAL_CHANGED));
  });
});

// the order would be another one than the guest meant (#604, #605)
describe("a change that is not saved while the order button waits for it", () => {
  const CHANGES: [string, (page: Checkout) => unknown][] = [
    ["a method switch", (page) => page.choose("delivery")],
    [
      "a quantity change",
      () => void useCartMutations().setQuantity("line-1", 2),
    ],
  ];

  it.each(CHANGES)("does not order after %s that failed", async (_, change) => {
    const page = await mountCheckout();
    const saved = gate();
    answers.writeReady = saved.opened;
    answers.writes.push("refused");
    await change(page);
    await page.button().trigger("click");
    saved.open();
    await until(() => expect(page.text()).toContain(NOT_SAVED));
    await page.isReady();
    expect(mocks.placeOrder).not.toHaveBeenCalled();

    await page.button().trigger("click");
    await until(() => expect(mocks.placeOrder).toHaveBeenCalledOnce());
  });

  it.each(CHANGES)(
    "frees the button after %s that never answers",
    async (_, change) => {
      const page = await mountCheckout();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      answers.writes.push("never");
      await change(page);
      await page.button().trigger("click");
      await vi.advanceTimersByTimeAsync(61_000);
      await until(() => expect(page.text()).toContain(NOT_SAVED));
      await page.isReady();
      expect(mocks.placeOrder).not.toHaveBeenCalled();

      await page.button().trigger("click");
      await until(() => expect(mocks.placeOrder).toHaveBeenCalledOnce());
    },
  );

  it("frees the button when the cart itself never answers", async () => {
    const page = await mountCheckout();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    answers.cartDelays = [new Promise(() => {})];
    await page.button().trigger("click");
    await vi.advanceTimersByTimeAsync(31_000);
    await until(() =>
      expect(page.text()).toContain("konnten nicht geprüft werden"),
    );
    await page.isReady();
    expect(mocks.placeOrder).not.toHaveBeenCalled();
  });

  it("does not order by a method the page has not shown, also at the same total", async () => {
    const page = await mountCheckout();
    // saved, but neither the answer nor the selection reached the browser
    answers.cartAfterSelection = {
      ...PICKUP_CART,
      shippingMethodId: "delivery",
    };
    answers.writes.push("lost");
    answers.savedSelection = undefined;
    await page.choose("delivery");
    await until(() =>
      expect(page.text()).toContain("konnte nicht gespeichert werden"),
    );

    answers.savedSelection = answers.selection;
    await page.button().trigger("click");
    await until(() => expect(page.text()).toContain(NOT_SAVED));
    expect(mocks.placeOrder).not.toHaveBeenCalled();
    expect(page.radio("delivery").attributes("aria-checked")).toBe("true");

    await page.isReady();
    await page.button().trigger("click");
    await until(() => expect(mocks.placeOrder).toHaveBeenCalledOnce());
  });

  // the save and the read after it wait for the visitor's turn on the server
  it("does not order by a method that is saved after it was given up", async () => {
    const page = await mountCheckout();
    const turn = gate();
    answers.turn = turn.opened;
    answers.writes.push("late");
    answers.cartAfterSelection = {
      ...PICKUP_CART,
      shippingMethodId: "delivery",
    };
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await page.choose("delivery");
    await vi.advanceTimersByTimeAsync(31_000);
    // the read after the save: answered, if it does not wait for its turn
    await until(() => expect(answers.selectionsAsked).toBe(1));
    await flushPromises();
    await vi.advanceTimersByTimeAsync(100);
    await vi.advanceTimersByTimeAsync(31_000);
    await until(() =>
      expect(page.text()).toContain("konnte nicht gespeichert werden"),
    );
    expect(page.radio("pickup").attributes("aria-checked")).toBe("true");

    // nobody can tell yet: no order
    await page.button().trigger("click");
    await until(() => expect(answers.selectionsAsked).toBe(2));
    await vi.advanceTimersByTimeAsync(31_000);
    await until(() =>
      expect(page.text()).toContain("konnten nicht geprüft werden"),
    );
    expect(mocks.placeOrder).not.toHaveBeenCalled();

    // the save lands: the page shows it before anything is ordered
    answers.savedSelection = answers.selection;
    turn.open();
    await page.isReady();
    await page.button().trigger("click");
    await until(() => expect(page.text()).toContain(NOT_SAVED));
    expect(mocks.placeOrder).not.toHaveBeenCalled();
    expect(page.radio("delivery").attributes("aria-checked")).toBe("true");

    await page.isReady();
    await page.button().trigger("click");
    await until(() => expect(mocks.placeOrder).toHaveBeenCalledOnce());
  });

  it("does not order at the total of a quantity saved after it was given up", async () => {
    const page = await mountCheckout();
    const turn = gate();
    answers.turn = turn.opened;
    answers.writes.push("late");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const change = useCartMutations().setQuantity("line-1", 2);
    await vi.advanceTimersByTimeAsync(61_000);
    await change;
    expect(page.total()).toContain("12,00");

    await page.button().trigger("click");
    // what a check does that does not wait for the quantity
    await vi.advanceTimersByTimeAsync(1_000);
    await atRest();
    turn.open();
    await until(() => expect(page.text()).toContain(TOTAL_CHANGED));
    expect(mocks.placeOrder).not.toHaveBeenCalled();
    expect(page.total()).toContain("24,00");
  });

  it("frees the button at once, also when the cart does not load", async () => {
    const page = await mountCheckout();
    const saved = gate();
    answers.writeReady = saved.opened;
    answers.writes.push("refused");
    await page.choose("delivery");
    await page.button().trigger("click");
    answers.cartDelays = [new Promise(() => {}), new Promise(() => {})];
    saved.open();
    await until(() => expect(page.text()).toContain(NOT_SAVED));
    await page.isReady();
  });

  it("takes its message back once a new choice is saved, not on a new total", async () => {
    const page = await mountCheckout();
    const saved = gate();
    answers.writeReady = saved.opened;
    answers.writes.push("refused");
    await page.choose("delivery");
    await page.button().trigger("click");
    // the cart that the message loads has another total
    answers.cart = { ...PICKUP_CART, subtotal: eur(1300), total: eur(1300) };
    saved.open();
    await until(() => expect(page.total()).toContain("13,00"));
    expect(page.text()).toContain(NOT_SAVED);

    await page.isReady();
    await page.choose("delivery");
    await until(() => expect(page.text()).not.toContain(NOT_SAVED));
  });
});

// a change to the shipping method can rule out the payment method (#611)
describe("a payment method picked instead of a blocked one", () => {
  const CARD = { shippingMethodId: "delivery", paymentMethodId: "card" };
  /** Delivery by card, which costs 1,00 more. */
  const CARD_CART: Cart = { ...DELIVERY_CART, ...CARD, total: eur(1550) };

  /** The checkout after the change to delivery, which cash is not for. */
  async function mountBlocked() {
    const page = await mountCheckout();
    answers.cartAfterSelection = {
      ...DELIVERY_CART,
      messages: [
        {
          code: "payment_method_blocked",
          severity: "warning",
          text: "the backend's text",
          subjectId: null,
        },
      ],
    };
    await page.choose("delivery");
    await until(() =>
      expect(page.button().text()).toBe("Aktuell ist keine Zahlart verfügbar"),
    );
    expect(page.button().attributes("disabled")).toBeDefined();
    // the checkout's own try does not help here
    await until(() => expect(answers.selected).toHaveLength(2));
    await atRest();
    answers.selection = CARD;
    answers.cartAfterSelection = CARD_CART;
    return page;
  }

  it("frees the order button and shows the total it leads to", async () => {
    const page = await mountBlocked();
    await page.radio("card").trigger("click");
    await page.isReady();
    expect(page.total()).toContain("15,50");

    await page.button().trigger("click");
    await until(() => expect(mocks.placeOrder).toHaveBeenCalledOnce());
    expect(mocks.placeOrder.mock.calls[0]![0].shown).toEqual({
      ...CARD,
      total: eur(1550),
      lines: shownLines(PICKUP_CART.lines),
    });
  });

  it("does not order at a surcharge that came after the press", async () => {
    const page = await mountCheckout();
    answers.selection = { shippingMethodId: "pickup", paymentMethodId: "card" };
    answers.cartAfterSelection = {
      ...PICKUP_CART,
      paymentMethodId: "card",
      total: eur(1300),
    };
    const saved = gate();
    answers.writeReady = saved.opened;
    await page.radio("card").trigger("click");
    await page.button().trigger("click");
    saved.open();
    await until(() => expect(page.text()).toContain(TOTAL_CHANGED));
    expect(mocks.placeOrder).not.toHaveBeenCalled();
    expect(page.total()).toContain("13,00");
  });
});

// what the guest saw when pressing the button, not what the page holds by
// the time the order is sent (#606)
describe("an order that is not the one shown at the press", () => {
  const SHOWN = {
    total: eur(1200),
    lines: shownLines(PICKUP_CART.lines),
    shippingMethodId: "pickup",
    paymentMethodId: "cash",
  };
  const ordered = () => mocks.placeOrder.mock.calls.map(([order]) => order);
  /** Another tab: delivery at the price of the pickup. */
  const deliveryElsewhere = (paymentMethodId = "cash") => {
    const saved = { shippingMethodId: "delivery", paymentMethodId };
    answers.savedSelection = answers.selection = saved;
    answers.cartAfterSelection = { ...PICKUP_CART, ...saved };
  };
  const refusal = (...differs: string[]) =>
    Object.assign(new Error("409"), {
      statusCode: 409,
      data: { data: { code: "order_not_as_shown", details: { differs } } },
    });

  it("sends the total and the methods shown", async () => {
    const page = await mountCheckout();
    await page.button().trigger("click");
    await until(() => expect(mocks.placeOrder).toHaveBeenCalledOnce());
    expect(ordered()[0].shown).toEqual(SHOWN);
  });

  it("does not take over a shipping method that came with the guest's payment method", async () => {
    const page = await mountCheckout();
    const accepts = gate();
    mocks.checkAcceptsOrders.mockImplementationOnce(async () => {
      await accepts.opened;
      return true;
    });
    await page.button().trigger("click");
    deliveryElsewhere("card");
    await page.radio("card").trigger("click");
    await until(() => expect(answers.selected).toHaveLength(1));
    accepts.open();

    await until(() => expect(page.text()).toContain(NOT_SAVED));
    expect(mocks.placeOrder).not.toHaveBeenCalled();
    expect(page.radio("delivery").attributes("aria-checked")).toBe("true");

    await page.isReady();
    await page.button().trigger("click");
    await until(() => expect(mocks.placeOrder).toHaveBeenCalledOnce());
    expect(ordered()[0].shown).toEqual({
      ...SHOWN,
      shippingMethodId: "delivery",
      paymentMethodId: "card",
    });
  });

  it("does not take over a shipping method that came with a blocked payment method's replacement", async () => {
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
    deliveryElsewhere("card");
    await page.button().trigger("click");
    await until(() => expect(page.text()).toContain(NOT_SAVED));
    expect(mocks.placeOrder).not.toHaveBeenCalled();
    expect(page.radio("delivery").attributes("aria-checked")).toBe("true");
  });

  it("does not take over a selection that another read brought", async () => {
    const page = await mountCheckout();
    const accepts = gate();
    mocks.checkAcceptsOrders.mockImplementationOnce(async () => {
      await accepts.opened;
      return true;
    });
    await page.button().trigger("click");
    deliveryElsewhere();
    answers.cart = answers.cartAfterSelection;
    await useCheckoutMethods().refreshSelection();
    accepts.open();
    await until(() => expect(page.text()).toContain(NOT_SAVED));
    expect(mocks.placeOrder).not.toHaveBeenCalled();
  });

  /** The guest presses and picks another method before the order is out. */
  async function pickDuringTheCheck(selection: CheckoutSelection, id: string) {
    const page = await mountCheckout();
    const accepts = gate();
    mocks.checkAcceptsOrders.mockImplementationOnce(async () => {
      await accepts.opened;
      return true;
    });
    await page.button().trigger("click");
    answers.selection = selection;
    answers.cartAfterSelection = { ...PICKUP_CART, ...selection };
    await page.radio(id).trigger("click");
    accepts.open();
    return page;
  }

  it("orders with one press by a payment method the guest picks during the check", async () => {
    const card = { shippingMethodId: "pickup", paymentMethodId: "card" };
    await pickDuringTheCheck(card, "card");
    await until(() => expect(mocks.placeOrder).toHaveBeenCalledOnce());
    expect(ordered()[0].shown).toEqual({ ...SHOWN, ...card });
  });

  it("orders with one press by a shipping method the guest picks during the check", async () => {
    const delivery = { shippingMethodId: "delivery", paymentMethodId: "cash" };
    await pickDuringTheCheck(delivery, "delivery");
    await until(() => expect(mocks.placeOrder).toHaveBeenCalledOnce());
    expect(ordered()[0].shown).toEqual({ ...SHOWN, ...delivery });
  });

  it("shows the method the backend refused the order for, and orders by it on the next press", async () => {
    const page = await mountCheckout();
    mocks.placeOrder.mockImplementationOnce(async () => {
      deliveryElsewhere();
      answers.cart = answers.cartAfterSelection;
      throw refusal("shippingMethodId");
    });
    await page.button().trigger("click");
    await until(() => expect(page.text()).toContain(NOT_SAVED));
    expect(mocks.placeOrder).toHaveBeenCalledOnce();
    await page.isReady();
    expect(page.radio("delivery").attributes("aria-checked")).toBe("true");

    await page.button().trigger("click");
    await until(() => expect(mocks.placeOrder).toHaveBeenCalledTimes(2));
    expect(ordered()[1].shown).toEqual({
      ...SHOWN,
      shippingMethodId: "delivery",
    });
  });

  // who changed it is not certain, e.g. after a restart of the storefront
  it.each([
    ["the backend refused the order for", true],
    ["its own check finds", false],
  ])(
    "shows the lines %s, and orders them on the next press (#660)",
    async (_, refused) => {
      const page = await mountCheckout();
      const [line] = PICKUP_CART.lines;
      const other = { ...PICKUP_CART, lines: [{ ...line!, quantity: 3 }] };
      if (refused) {
        mocks.placeOrder.mockImplementationOnce(async () => {
          answers.cart = other;
          throw refusal("lines");
        });
      } else answers.cart = other;
      await page.button().trigger("click");
      await vi.waitFor(() =>
        expect(page.text()).toContain("Ihre Bestellung wurde noch nicht"),
      );
      expect(mocks.placeOrder).toHaveBeenCalledTimes(refused ? 1 : 0);
      await page.isReady();
      mocks.placeOrder.mockClear();
      await page.button().trigger("click");
      await vi.waitFor(() => expect(mocks.placeOrder).toHaveBeenCalledOnce());
      expect(ordered()[0].shown).toEqual({
        ...SHOWN,
        lines: shownLines(other.lines),
      });
    },
  );

  it("shows the total the backend refused the order for, and orders at it on the next press", async () => {
    const page = await mountCheckout();
    mocks.placeOrder.mockImplementationOnce(async () => {
      answers.cart = { ...PICKUP_CART, subtotal: eur(1300), total: eur(1300) };
      throw refusal("total");
    });
    await page.button().trigger("click");
    await until(() => expect(page.text()).toContain(TOTAL_CHANGED));
    expect(page.total()).toContain("13,00");
    await page.isReady();

    await page.button().trigger("click");
    await until(() => expect(mocks.placeOrder).toHaveBeenCalledTimes(2));
    expect(ordered()[1].shown).toEqual({ ...SHOWN, total: eur(1300) });
  });
});
