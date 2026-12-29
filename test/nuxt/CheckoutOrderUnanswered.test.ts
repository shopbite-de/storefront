import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  mockNuxtImport,
  mountSuspended,
  registerEndpoint,
} from "@nuxt/test-utils/runtime";
import { createError, getQuery, readBody, type H3Event } from "h3";
import { flushPromises } from "@vue/test-utils";
import { defineComponent, h, onMounted, ref } from "vue";
import Summary from "~/components/Checkout/Summary.vue";
import type { Cart, Orderer } from "../../shared/domain";
import { cart, cartLine } from "../support/cart";
import { eur } from "../support/dishes";
import { canBePressed } from "../support/buttons";
import { todayOnly } from "../support/todayOnly";

/**
 * An order request without an answer (#612): the order button with the real
 * request, queue and limit; the order may be placed or not.
 */
const { server, navigateTo } = vi.hoisted(() => ({
  server: {
    /** The order requests that reached the server. */
    orders: [] as { attemptId: string }[],
    /** What becomes of each of the next ones (placed after the last). */
    outcomes: [] as (() => Promise<unknown>)[],
    cart: undefined as unknown,
    /** How long a cart takes. */
    cartReady: Promise.resolve() as Promise<void>,
    /** The visitor's write that is running. */
    turn: Promise.resolve() as Promise<void>,
  },
  navigateTo: vi.fn(),
}));

const PLACED = {
  order: { id: "o-1", number: "10001", lines: [], total: eur(700) },
  redirectUrl: null,
  paymentFailed: false,
};
const SELECTION = { shippingMethodId: "pickup", paymentMethodId: "cash" };
const FULL: Cart = cart({
  lines: [cartLine()],
  subtotal: eur(700),
  total: eur(700),
  ...SELECTION,
});
const EMPTY: Cart = cart({ lines: [], subtotal: eur(0), total: eur(0) });

registerEndpoint("/api/checkout/orders", {
  method: "POST",
  handler: async (event: H3Event) => {
    server.orders.push(await readBody(event));
    return (await server.outcomes.shift()?.()) ?? PLACED;
  },
});
registerEndpoint("/api/cart", async () => {
  await server.cartReady;
  return server.cart as Cart;
});
registerEndpoint("/api/checkout/selection", async (event: H3Event) => {
  if (getQuery(event).settled === "1") await server.turn;
  return SELECTION;
});
registerEndpoint("/api/checkout/payment-methods", () => []);
registerEndpoint("/api/checkout/shipping-methods", () => []);
registerEndpoint("/api/checkout/orderer", () => ({ orderer: ORDERER }));

mockNuxtImport("navigateTo", () => navigateTo);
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

const ORDERER = {
  customer: { id: "c", guest: true, email: "max@example.com" },
} as unknown as Orderer;
const NOT_CONFIRMED = "Bestellung nicht bestätigt";
const never = () => new Promise(() => {});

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

/** The checkout, ready to order. */
async function mountCheckout() {
  const wrapper = await mountSuspended(Summary, {
    global: {
      stubs: {
        UserDetail: true,
        CheckoutLoginOrRegister: true,
        CheckoutPaymentAndDelivery: true,
        CheckoutDeliveryTimeSelect: ValidTime,
        CheckoutVoucherInput: true,
        QuickView: true,
      },
    },
  });
  await flushPromises();
  const button = () => wrapper.get("button");
  const page = {
    button,
    text: () => wrapper.text().replace(/\s+/g, " "),
    isFree: () => canBePressed(button()),
    async press() {
      const before = server.orders.length;
      await button().trigger("click");
      await vi.waitFor(() => expect(server.orders).toHaveLength(before + 1));
    },
  };
  await vi.waitFor(() => expect(page.isFree()).toBe(true));
  // the checks of the mounted page are done
  await new Promise((resolve) => setTimeout(resolve, 50));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  return page;
}

beforeEach(async () => {
  server.orders.length = 0;
  server.outcomes.length = 0;
  server.cart = FULL;
  server.cartReady = Promise.resolve();
  server.turn = Promise.resolve();
  navigateTo.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  useCartData().setCart(FULL);
  useState("checkout-orderer").value = ORDERER;
  useState("checkout-order-message").value = null;
  useState("checkout-selection").value = SELECTION;
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("an order request without an answer", () => {
  it("ends after the limit, says so and frees the button, sent once", async () => {
    const page = await mountCheckout();
    server.outcomes.push(never);
    await page.press();
    // on a dead connection the cart does not load either
    server.cartReady = new Promise(() => {});
    await vi.advanceTimersByTimeAsync(329_000);
    expect(page.isFree()).toBe(false);
    expect(page.text()).not.toContain(NOT_CONFIRMED);

    await vi.advanceTimersByTimeAsync(2_000);
    await vi.waitFor(() => expect(page.text()).toContain(NOT_CONFIRMED));
    await vi.waitFor(() => expect(page.isFree()).toBe(true));

    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(server.orders).toHaveLength(1);
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it("shows an order answered shortly before the limit as placed", async () => {
    const page = await mountCheckout();
    let answer = () => {};
    server.outcomes.push(() => new Promise<void>((done) => (answer = done)));
    await page.press();
    await vi.advanceTimersByTimeAsync(329_000);
    answer();
    await vi.waitFor(() =>
      expect(navigateTo).toHaveBeenCalledWith({
        name: "bestellung-id-erfolg",
        params: { id: "o-1" },
      }),
    );
    expect(page.text()).not.toContain(NOT_CONFIRMED);
    expect(server.orders).toHaveLength(1);
  });

  // a lost connection, a proxy that gave up: the server works on
  it("does not call an order failed whose answer was lost", async () => {
    const page = await mountCheckout();
    server.outcomes.push(() =>
      Promise.reject(createError({ statusCode: 504 })),
    );
    await page.press();
    await vi.waitFor(() => expect(page.text()).toContain(NOT_CONFIRMED));
    await vi.waitFor(() => expect(page.isFree()).toBe(true));
    expect(page.text()).not.toContain("Bestellung fehlgeschlagen");
    expect(server.orders).toHaveLength(1);
  });

  // it waits on the server behind the visitor's other requests: that wait
  // is not part of the limit
  it("does not order again while the first order may still be placed", async () => {
    const page = await mountCheckout();
    server.outcomes.push(never);
    await page.press();
    let placed = () => {};
    server.turn = new Promise((done) => (placed = done));
    await vi.advanceTimersByTimeAsync(331_000);
    await vi.waitFor(() => expect(page.isFree()).toBe(true));

    await page.button().trigger("click");
    await vi.advanceTimersByTimeAsync(31_000);
    await vi.waitFor(() =>
      expect(page.text()).toContain("konnten nicht geprüft werden"),
    );
    expect(server.orders).toHaveLength(1);

    // the first order went through: the next press is told so
    server.cart = EMPTY;
    placed();
    server.outcomes.push(() =>
      Promise.reject(
        createError({
          statusCode: 409,
          data: { code: "order_already_placed", details: { orderId: "o-1" } },
        }),
      ),
    );
    await page.press();
    await vi.waitFor(() =>
      expect(page.text()).toContain("ist bereits eingegangen"),
    );
    expect(navigateTo).not.toHaveBeenCalled();
    const [first, second] = server.orders;
    expect(second!.attemptId).not.toBe(first!.attemptId);
  });
});
