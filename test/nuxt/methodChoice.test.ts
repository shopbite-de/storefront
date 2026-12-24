import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  mockNuxtImport,
  mountSuspended,
  registerEndpoint,
} from "@nuxt/test-utils/runtime";
import { createError, getQuery, readBody, type H3Event } from "h3";
import { ref } from "vue";
import type { VueWrapper } from "@vue/test-utils";
import OrderMode from "~/components/Menu/OrderMode.vue";
import PaymentAndDelivery from "~/components/Checkout/PaymentAndDelivery.vue";
import type { Cart, CheckoutSelection } from "../../shared/domain";
import { cart, cartLine } from "../support/cart";
import { eur } from "../support/dishes";

/**
 * The choice of delivery or pickup and of the payment shows what the order
 * will use (#604): the real composables with a backend that saves late, not
 * at all, or without its answer reaching the browser.
 */
type Outcome =
  "saved" | "refused" | "answer lost" | "never answered" | "saved in its turn";
const { backend } = vi.hoisted(() => ({
  backend: {
    selection: {} as { shippingMethodId: string; paymentMethodId: string },
    /** What the next saves do, "saved" after the last one. */
    outcomes: [] as string[],
    /** How long each of the next saves takes. */
    saves: [] as Promise<void>[],
    /** How long the next read of the selection takes, once it has it. */
    reads: [] as Promise<void>[],
    asked: [] as unknown[],
    readFails: false,
    /** What the visitor's writes wait for on the server. */
    turn: Promise.resolve() as Promise<void>,
    queries: [] as unknown[],
    paymentBlocked: false,
    /** The cart cannot be loaded while this is on. */
    cartFails: false,
    cartLoads: 0,
    /** The payment methods the backend offers with each shipping method. */
    offers: {} as Record<string, string[]>,
    /** How long each of the next payment lists takes, once it is made. */
    lists: [] as Promise<void>[],
    listFails: false,
    listLoads: 0,
  },
}));

const theCart = (): Cart => {
  const delivery = backend.selection.shippingMethodId === "delivery";
  // paying by card costs 1,00 more
  const surcharge = backend.selection.paymentMethodId === "card" ? 100 : 0;
  return cart({
    lines: [cartLine({ totalPrice: eur(1200) })],
    subtotal: eur(1200),
    shippingCosts: eur(delivery ? 250 : 0),
    total: eur((delivery ? 1450 : 1200) + surcharge),
    ...backend.selection,
    messages:
      backend.paymentBlocked ||
      !backend.offers[backend.selection.shippingMethodId]?.includes(
        backend.selection.paymentMethodId,
      )
        ? [
            {
              code: "payment_method_blocked",
              severity: "warning",
              text: "the backend's text",
              subjectId: null,
              subjectName:
                backend.selection.paymentMethodId === "cash" ? "Bar" : "Karte",
            },
          ]
        : [],
  });
};

registerEndpoint("/api/cart", () => {
  backend.cartLoads++;
  if (backend.cartFails) throw createError({ statusCode: 500 });
  return theCart();
});
registerEndpoint("/api/checkout/payment-methods", async () => {
  backend.listLoads++;
  if (backend.listFails) throw createError({ statusCode: 503 });
  const offered = backend.offers[backend.selection.shippingMethodId]!;
  await backend.lists.shift();
  return offered.map((id) => ({
    id,
    name: id === "cash" ? "Bar" : "Karte",
    description: null,
    media: null,
    redirects: false,
    preferred: false,
  }));
});
registerEndpoint("/api/checkout/selection", {
  method: "GET",
  handler: async (event: H3Event) => {
    const query = getQuery(event);
    backend.queries.push(query);
    if (query.settled === "1") await backend.turn;
    if (backend.readFails) throw createError({ statusCode: 503 });
    const now = { ...backend.selection };
    await backend.reads.shift();
    return now;
  },
});
registerEndpoint("/api/checkout/selection", {
  method: "POST",
  handler: async (event: H3Event) => {
    const change = await readBody(event);
    backend.asked.push(change);
    const outcome = (backend.outcomes.shift() ?? "saved") as Outcome;
    await backend.saves.shift();
    if (outcome === "saved in its turn") await backend.turn;
    if (outcome === "never answered") return new Promise(() => {});
    if (outcome === "refused") throw createError({ statusCode: 503 });
    Object.assign(backend.selection, change);
    if (change.paymentMethodId) backend.paymentBlocked = false;
    if (outcome === "answer lost") throw createError({ statusCode: 502 });
    return { ...backend.selection };
  },
});

mockNuxtImport("useShippingMethodChoice", () => () => ({
  methods: ref([
    { id: "delivery", name: "Lieferung" },
    { id: "pickup", name: "Abholung" },
  ]),
  load: vi.fn(),
}));
mockNuxtImport("useShopConfig", () => () => ({ acceptsOrders: ref(true) }));

const NOT_SAVED = "konnte nicht gespeichert werden";

function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open: () => open() };
}

const wait = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

let wrapper: VueWrapper | undefined;

async function show(component: typeof OrderMode | typeof PaymentAndDelivery) {
  wrapper = await mountSuspended(component as typeof OrderMode);
  const page = wrapper;
  const radio = (id: string) => page.get(`[role="radio"][value="${id}"]`);
  const payments = () =>
    ["cash", "card"].filter((id) =>
      page.find(`[role="radio"][value="${id}"]`).exists(),
    );
  await vi.waitFor(() => radio("delivery"));
  if (component === PaymentAndDelivery) {
    // not the list the test before left
    const offered = backend.offers[backend.selection.shippingMethodId];
    await vi.waitFor(() => expect(payments()).toEqual(offered));
  }
  await wait();
  return {
    pick: (id: string) => radio(id).trigger("click"),
    chosen: (id: string) => radio(id).attributes("aria-checked") === "true",
    payments,
    text: () => page.text().replace(/\s+/g, " "),
    isOffered: (id: string) => radio(id).attributes("disabled") === undefined,
    alerts: () => page.findAll('[role="alert"]').map((node) => node.text()),
  };
}

beforeEach(() => {
  backend.selection = { shippingMethodId: "delivery", paymentMethodId: "cash" };
  backend.outcomes.length = 0;
  backend.saves.length = 0;
  backend.reads.length = 0;
  backend.asked.length = 0;
  backend.readFails = false;
  backend.turn = Promise.resolve();
  backend.queries.length = 0;
  backend.paymentBlocked = false;
  backend.cartFails = false;
  backend.cartLoads = 0;
  backend.offers = { delivery: ["cash", "card"], pickup: ["cash", "card"] };
  backend.lists.length = 0;
  backend.listFails = false;
  backend.listLoads = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
  useCartData().setCart(theCart());
  useState("checkout-payment-replacement").value = null;
  useState<CheckoutSelection>("checkout-selection").value = {
    ...backend.selection,
  };
});

afterEach(() => {
  wrapper?.unmount();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe.each([
  ["the checkout", PaymentAndDelivery],
  ["the menu page", OrderMode],
])("delivery or pickup in %s", (_, component) => {
  it("goes back to the saved method and says so when saving fails", async () => {
    const page = await show(component);
    backend.outcomes.push("refused");
    await page.pick("pickup");
    await vi.waitFor(() => expect(page.alerts().join()).toContain(NOT_SAVED));
    expect(page.chosen("delivery")).toBe(true);
    expect(page.chosen("pickup")).toBe(false);

    await page.pick("pickup");
    await vi.waitFor(() =>
      expect(backend.selection.shippingMethodId).toBe("pickup"),
    );
    await vi.waitFor(() => expect(page.alerts()).toEqual([]));
    expect(page.chosen("pickup")).toBe(true);
  });

  it("keeps the last method after fast changes", async () => {
    const page = await show(component);
    const [first, second] = [gate(), gate()];
    backend.saves.push(first.opened, second.opened);
    await page.pick("pickup");
    await page.pick("delivery");
    first.open();
    await vi.waitFor(() => expect(backend.asked).toHaveLength(2));
    await wait();
    // the first answer is there, the second save still runs
    expect(page.chosen("delivery")).toBe(true);
    second.open();
    await wait(80);
    expect(backend.selection.shippingMethodId).toBe("delivery");
    expect(page.chosen("delivery")).toBe(true);
    expect(useCheckoutMethods().selection.value).toEqual(backend.selection);
    expect(useCartData().shippingCosts.value).toEqual(eur(250));
    expect(useCartData().total.value).toEqual(eur(1450));
    expect(page.alerts()).toEqual([]);
  });

  it("does not report a failed save of a method picked before the last", async () => {
    const page = await show(component);
    backend.outcomes.push("refused");
    const first = gate();
    backend.saves.push(first.opened);
    await page.pick("pickup");
    await page.pick("delivery");
    await page.pick("pickup");
    first.open();
    await vi.waitFor(() => expect(backend.asked).toHaveLength(3));
    await wait(80);
    expect(page.chosen("pickup")).toBe(true);
    expect(backend.selection.shippingMethodId).toBe("pickup");
    expect(page.alerts()).toEqual([]);
  });

  it("shows the method that was saved although the answer was lost", async () => {
    const page = await show(component);
    backend.outcomes.push("answer lost");
    await page.pick("pickup");
    await vi.waitFor(() =>
      expect(useCheckoutMethods().selection.value?.shippingMethodId).toBe(
        "pickup",
      ),
    );
    await vi.waitFor(() =>
      expect(useCartData().total.value).toEqual(eur(1200)),
    );
    expect(page.chosen("pickup")).toBe(true);
    expect(page.alerts()).toEqual([]);
  });

  it("ends a save that never answers like a failed one", async () => {
    const page = await show(component);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    backend.outcomes.push("never answered");
    await page.pick("pickup");
    await vi.advanceTimersByTimeAsync(29_000);
    expect(page.alerts()).toEqual([]);
    await vi.advanceTimersByTimeAsync(2_000);
    await vi.waitFor(() => expect(page.alerts().join()).toContain(NOT_SAVED));
    expect(page.chosen("delivery")).toBe(true);
  });

  // it waited on the server for another request of the visitor
  it("shows a method saved after the browser gave the save up", async () => {
    const page = await show(component);
    const turn = gate();
    backend.turn = turn.opened;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    backend.outcomes.push("saved in its turn");
    await page.pick("pickup");
    await vi.advanceTimersByTimeAsync(31_000);
    expect(backend.queries.at(-1)).toEqual({ settled: "1" });
    turn.open();
    await vi.waitFor(() =>
      expect(useCheckoutMethods().selection.value?.shippingMethodId).toBe(
        "pickup",
      ),
    );
    await vi.advanceTimersByTimeAsync(100);
    expect(page.chosen("pickup")).toBe(true);
    expect(page.alerts()).toEqual([]);
  });

  it("takes the message back once the choice turns out to be saved", async () => {
    const page = await show(component);
    backend.outcomes.push("answer lost");
    backend.readFails = true;
    await page.pick("pickup");
    await vi.waitFor(() => expect(page.alerts().join()).toContain(NOT_SAVED));
    backend.readFails = false;
    await useCheckoutMethods().refreshSelection();
    await vi.waitFor(() => expect(page.alerts()).toEqual([]));
    expect(page.chosen("pickup")).toBe(true);
  });
});

// without the cart the order button stays as it was, e.g. blocked
describe.each([
  ["shipping", "pickup", 1200],
  ["payment", "card", 1550],
])("the cart after a new %s method", (_, method, total) => {
  async function pickWithoutCart() {
    const page = await show(PaymentAndDelivery);
    // the load of the mounted page is not counted below
    await vi.waitFor(() => expect(backend.cartLoads).toBeGreaterThan(0));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    backend.cartLoads = 0;
    backend.cartFails = true;
    await page.pick(method);
    await vi.waitFor(() => expect(backend.cartLoads).toBeGreaterThan(0));
    return page;
  }

  it("is loaded again on its own when the load failed", async () => {
    await pickWithoutCart();
    backend.cartFails = false;
    await vi.advanceTimersByTimeAsync(2_000);
    await vi.waitFor(() =>
      expect(useCartData().total.value).toEqual(eur(total)),
    );
    const loads = backend.cartLoads;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(backend.cartLoads).toBe(loads);
  });

  it("is loaded by a click on the shown method when no load came through", async () => {
    const page = await pickWithoutCart();
    for (let i = 0; i < 60; i++) await vi.advanceTimersByTimeAsync(1_000);
    const loads = backend.cartLoads;
    // four loads, each asked twice by $fetch
    expect(loads).toBe(8);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(backend.cartLoads).toBe(loads);

    backend.cartFails = false;
    expect(page.chosen(method)).toBe(true);
    await page.pick(method);
    await vi.waitFor(() =>
      expect(useCartData().total.value).toEqual(eur(total)),
    );
    // the cart is there: another click asks nothing
    await page.pick(method);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(backend.cartLoads).toBe(loads + 1);
    expect(backend.asked).toHaveLength(1);
  });

  it("is not loaded any more once the page is left", async () => {
    await pickWithoutCart();
    await vi.advanceTimersByTimeAsync(100);
    const loads = backend.cartLoads;
    wrapper?.unmount();
    wrapper = undefined;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(backend.cartLoads).toBe(loads);
  });
});

describe("the payment method in the checkout", () => {
  it("goes back to the saved method and says so when saving fails", async () => {
    const page = await show(PaymentAndDelivery);
    backend.outcomes.push("refused");
    await page.pick("card");
    await vi.waitFor(() => expect(page.alerts()).toHaveLength(1));
    expect(page.alerts()[0]).toContain(NOT_SAVED);
    expect(page.chosen("cash")).toBe(true);
  });

  it("keeps a payment method picked while the shipping method is saved", async () => {
    const page = await show(PaymentAndDelivery);
    backend.outcomes.push("refused");
    const first = gate();
    backend.saves.push(first.opened);
    await page.pick("pickup");
    await page.pick("card");
    first.open();
    await vi.waitFor(() => expect(page.alerts()).toHaveLength(1));
    await vi.waitFor(() =>
      expect(backend.selection.paymentMethodId).toBe("card"),
    );
    await wait();
    expect(page.chosen("card")).toBe(true);
    expect(page.chosen("delivery")).toBe(true);
  });

  it("shows the cart as it is after every pick, saved or not", async () => {
    const page = await show(PaymentAndDelivery);
    await page.pick("card");
    await vi.waitFor(() =>
      expect(useCartData().total.value).toEqual(eur(1550)),
    );
    // saved, but neither the answer nor the selection reaches the browser
    backend.outcomes.push("answer lost");
    backend.readFails = true;
    await page.pick("cash");
    await vi.waitFor(() =>
      expect(useCartData().total.value).toEqual(eur(1450)),
    );
  });

  it("ends on the last of two fast picks, with its cart", async () => {
    const page = await show(PaymentAndDelivery);
    await page.pick("card");
    await vi.waitFor(() => expect(page.chosen("card")).toBe(true));
    await wait();
    const [first, second] = [gate(), gate()];
    backend.saves.push(first.opened, second.opened);
    await page.pick("cash");
    await page.pick("card");
    first.open();
    await vi.waitFor(() => expect(backend.asked).toHaveLength(3));
    await wait();
    // the first answer is there, the second save still runs
    expect(page.chosen("card")).toBe(true);
    second.open();
    await vi.waitFor(() =>
      expect(useCartData().total.value).toEqual(eur(1550)),
    );
    await wait(80);
    expect(page.chosen("card")).toBe(true);
    expect(backend.selection.paymentMethodId).toBe("card");
    expect(useCheckoutMethods().selection.value).toEqual(backend.selection);
    expect(page.alerts()).toEqual([]);
  });

  it("shows the method the checkout took instead of a blocked one", async () => {
    backend.paymentBlocked = true;
    const page = await show(PaymentAndDelivery);
    await vi.waitFor(() => expect(page.chosen("card")).toBe(true));
    expect(backend.asked).toEqual([{ paymentMethodId: "card" }]);
    expect(page.alerts()).toEqual([]);
  });
});

// a backend whose payment methods depend on the shipping method (#617)
describe("the payment methods after a new shipping method", () => {
  it("are the ones the backend offers for it", async () => {
    backend.offers.delivery = ["cash"];
    const page = await show(PaymentAndDelivery);
    expect(page.payments()).toEqual(["cash"]);
    const loads = backend.listLoads;
    await page.pick("pickup");
    await vi.waitFor(() => expect(page.payments()).toEqual(["cash", "card"]));
    expect(page.chosen("cash")).toBe(true);

    await page.pick("delivery");
    await vi.waitFor(() => expect(page.payments()).toEqual(["cash"]));
    await wait();
    expect(page.chosen("cash")).toBe(true);
    // one request for each change, and none for the method that stays
    expect(backend.listLoads).toBe(loads + 2);
    expect(backend.asked).toEqual([
      { shippingMethodId: "pickup" },
      { shippingMethodId: "delivery" },
    ]);
  });

  it("replace a chosen one that is not offered any more, visibly", async () => {
    backend.offers.pickup = ["card"];
    const page = await show(PaymentAndDelivery);
    const loads = backend.listLoads;
    await page.pick("pickup");
    expect(page.text()).toContain("Zahlungsart: Bar");
    await vi.waitFor(() => expect(page.chosen("card")).toBe(true));
    expect(page.payments()).toEqual(["card"]);
    expect(backend.selection.paymentMethodId).toBe("card");
    await vi.waitFor(() =>
      expect(useCartData().total.value).toEqual(eur(1300)),
    );
    expect(useCartData().hasMessage("payment_method_blocked")).toBe(false);
    expect(page.text()).toContain("Zahlungsart geändert: Karte statt Bar");
    // the guard chose from the list that was loaded for the change
    expect(backend.listLoads).toBe(loads + 1);

    // the guest's next pick takes the line back
    backend.offers.delivery = ["cash", "card"];
    await page.pick("delivery");
    await vi.waitFor(() => expect(page.payments()).toEqual(["cash", "card"]));
    expect(page.text()).toContain("Zahlungsart geändert");
    await page.pick("cash");
    await vi.waitFor(() => expect(page.text()).toContain("Zahlungsart: Bar"));
    expect(page.text()).not.toContain("Zahlungsart geändert");
  });

  it("say at the shipping method which one was replaced on opening the page", async () => {
    backend.offers.delivery = ["card"];
    const page = await show(PaymentAndDelivery);
    await vi.waitFor(() =>
      expect(page.text()).toContain("Zahlungsart geändert: Karte statt Bar"),
    );
    expect(backend.asked).toEqual([{ paymentMethodId: "card" }]);
    // a click on the new method confirms it
    await page.pick("card");
    expect(page.text()).toContain("Zahlungsart: Karte");
    expect(page.text()).not.toContain("Zahlungsart geändert");
    expect(backend.asked).toHaveLength(1);
  });

  it("are asked again when the shipping method was unknown before the pick", async () => {
    // a direct visit: the list and the pick are answered, the selection is not
    backend.offers.pickup = ["cash"];
    useState("checkout-selection").value = null;
    const read = gate();
    backend.reads.push(read.opened);
    const page = await show(PaymentAndDelivery);
    expect(page.payments()).toEqual(["cash", "card"]);
    await page.pick("pickup");
    await vi.waitFor(() => expect(page.payments()).toEqual(["cash"]));
    read.open();
    await wait();
    expect(page.payments()).toEqual(["cash"]);
    expect(page.chosen("pickup")).toBe(true);
  });

  it("belong to the last of fast changes", async () => {
    backend.offers.pickup = ["cash"];
    const page = await show(PaymentAndDelivery);
    const [slowList, first, second, third] = [gate(), gate(), gate(), gate()];
    backend.saves.push(first.opened, second.opened, third.opened);
    await page.pick("pickup");
    await page.pick("delivery");
    await page.pick("pickup");
    first.open();
    second.open();
    await vi.waitFor(() => expect(backend.asked).toHaveLength(3));
    third.open();
    await vi.waitFor(() => expect(page.payments()).toEqual(["cash"]));

    // the list for a delivery answers after the one for the pickup
    backend.lists.push(slowList.opened);
    const loads = backend.listLoads;
    await page.pick("delivery");
    await vi.waitFor(() => expect(backend.listLoads).toBe(loads + 1));
    await page.pick("pickup");
    await vi.waitFor(() => expect(backend.asked).toHaveLength(5));
    await wait();
    slowList.open();
    // the late answer is dropped and the list asked for once more
    await vi.waitFor(() => expect(backend.listLoads).toBe(loads + 3));
    await useCheckoutMethods().loadPaymentMethods();
    expect(page.payments()).toEqual(["cash"]);
    expect(page.isOffered("cash")).toBe(true);
  });

  it("cannot be picked from the list of the method before", async () => {
    backend.offers.pickup = ["cash"];
    const page = await show(PaymentAndDelivery);
    const list = gate();
    backend.lists.push(list.opened);
    await page.pick("pickup");
    await vi.waitFor(() =>
      expect(useCheckoutMethods().selection.value?.shippingMethodId).toBe(
        "pickup",
      ),
    );
    await wait();
    // still there, so nothing jumps
    expect(page.payments()).toEqual(["cash", "card"]);
    expect(page.isOffered("card")).toBe(false);
    list.open();
    await vi.waitFor(() => expect(page.payments()).toEqual(["cash"]));
    expect(page.isOffered("cash")).toBe(true);
  });

  it("stay as they were when the new list does not load, until it does", async () => {
    backend.offers.pickup = ["cash"];
    const page = await show(PaymentAndDelivery);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    backend.listFails = true;
    const loads = backend.listLoads;
    await page.pick("pickup");
    // the browser asks twice for a load that failed
    await vi.waitFor(() => expect(backend.listLoads).toBe(loads + 2));
    await vi.waitFor(() => expect(page.isOffered("card")).toBe(true));
    expect(page.payments()).toEqual(["cash", "card"]);
    // nothing keeps the order button blocked: the cart is the pickup's
    await vi.waitFor(() =>
      expect(useCartData().total.value).toEqual(eur(1200)),
    );

    backend.listFails = false;
    await vi.advanceTimersByTimeAsync(2_000);
    await vi.waitFor(() => expect(page.payments()).toEqual(["cash"]));
    const all = backend.listLoads;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(backend.listLoads).toBe(all);
  });

  it("can be picked again when the new list never answers", async () => {
    const page = await show(PaymentAndDelivery);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    backend.lists.push(new Promise(() => {}));
    await page.pick("pickup");
    await vi.waitFor(() => expect(page.isOffered("card")).toBe(false));
    await vi.advanceTimersByTimeAsync(11_000);
    expect(page.isOffered("card")).toBe(false);
    await vi.advanceTimersByTimeAsync(1_500);
    await vi.waitFor(() => expect(page.isOffered("card")).toBe(true));
  });

  it("follow a method that another tab saved, also after a failed load", async () => {
    backend.offers.pickup = ["card"];
    const page = await show(PaymentAndDelivery);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    backend.listFails = true;
    const loads = backend.listLoads;
    backend.selection.shippingMethodId = "pickup";
    await useCheckoutMethods().refreshSelection();
    await vi.waitFor(() => expect(backend.listLoads).toBeGreaterThan(loads));
    await vi.waitFor(() => expect(page.isOffered("cash")).toBe(true));

    backend.listFails = false;
    for (let i = 0; i < 5; i++) await vi.advanceTimersByTimeAsync(1_000);
    await vi.waitFor(() => expect(page.payments()).toEqual(["card"]));
    // cash is not for a pickup: replaced like after a pick
    await vi.waitFor(() => expect(page.chosen("card")).toBe(true));
  });

  it("do not replace a payment method the guest picks meanwhile", async () => {
    backend.offers = { delivery: ["cash", "card"], pickup: ["card"] };
    const page = await show(PaymentAndDelivery);
    // the cart blocks cash until the guest's own pick is saved
    const list = gate();
    backend.lists.push(list.opened);
    await page.pick("pickup");
    await vi.waitFor(() =>
      expect(useCartData().hasMessage("payment_method_blocked")).toBe(true),
    );
    const save = gate();
    backend.saves.push(save.opened);
    const picked = useCheckoutMethods().selectPaymentMethod("card");
    list.open();
    await wait();
    save.open();
    await picked;
    await vi.waitFor(() =>
      expect(useCartData().hasMessage("payment_method_blocked")).toBe(false),
    );
    await wait(80);
    expect(backend.asked).toEqual([
      { shippingMethodId: "pickup" },
      { paymentMethodId: "card" },
    ]);
  });
});

it("drops a selection read before a save and answered after it", async () => {
  const late = gate();
  backend.reads.push(late.opened);
  const { refreshSelection, selectShippingMethod, selection } =
    useCheckoutMethods();
  const read = refreshSelection();
  await wait();
  await selectShippingMethod("pickup");
  late.open();
  await read;
  expect(selection.value?.shippingMethodId).toBe("pickup");
});

it("does not wait for the visitor's writes with an ordinary read", async () => {
  const { refreshSelection, selectShippingMethod, confirmSelection } =
    useCheckoutMethods();
  await selectShippingMethod("pickup");
  // writes of the tests before may have ended without an answer
  await confirmSelection();
  backend.queries.length = 0;
  await refreshSelection();
  expect(await confirmSelection()).toBe(true);
  expect(backend.queries).toEqual([{}]);
});
