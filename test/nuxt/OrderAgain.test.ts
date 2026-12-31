import { beforeEach, describe, expect, it, vi } from "vitest";
import { mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { readBody, type H3Event } from "h3";
import OrderAgain from "~/components/Order/Again.vue";
import OrderAgainResult from "~/components/Order/AgainResult.vue";
import OrderConfirmation from "~/components/Order/Confirmation.vue";
import OrdersPage from "~/pages/konto/bestellungen.vue";
import { SHOP_CONFIG_KEY } from "~/composables/useShopConfig";
import { ATTEMPT_AGE_MS } from "~/composables/useOrderAgain";
import { ATTEMPT_TTL_MS } from "../../server/utils/orderAgain";
import type { Cart, Reorder, ReorderedLine } from "../../shared/domain";
import { cart, cartLine } from "../support/cart";

// "Order again" (#674) in the browser: the button of the account's orders,
// one attempt per press until there is an answer, and what the cart says.
const mocks = vi.hoisted(() => ({
  again: vi.fn(),
  orders: vi.fn(),
  order: vi.fn(),
  cart: vi.fn(),
  config: vi.fn(),
}));

registerEndpoint("/api/account/orders/order-1/again", {
  method: "POST",
  handler: async (event: H3Event) => mocks.again(await readBody(event)),
});
registerEndpoint("/api/account/orders", () => mocks.orders());
registerEndpoint("/api/orders/order-1", () => mocks.order());
registerEndpoint("/api/shop/config", () => mocks.config());
registerEndpoint("/api/cart", () => mocks.cart());

const eur = (amountMinor: number) => ({ amountMinor, currency: "EUR" });

const cartOf = (quantity: number): Cart =>
  cart({
    lines: quantity ? [cartLine({ id: "cola", name: "Cola", quantity })] : [],
  });

const line = (overrides: Partial<ReorderedLine> = {}): ReorderedLine => ({
  id: "line-1",
  dishId: "cola",
  name: "Cola",
  variant: [],
  extras: [],
  removedIngredients: [],
  quantity: 2,
  added: 2,
  problem: null,
  subject: null,
  dishNumber: null,
  changed: [],
  price: null,
  ...overrides,
});

const answer = (lines = [line()], inCart = 2): Reorder => ({
  orderNumber: "10042",
  cart: cartOf(inCart),
  lines,
  isUnsettled: false,
});

const order = {
  id: "order-1",
  number: "10042",
  placedAt: "2026-11-21T17:30:00.000Z",
  status: "completed",
  paymentStatus: "paid",
  fulfillment: "delivery",
  wishedTime: null,
  shippingMethod: { id: "sm", name: "Lieferung" },
  paymentMethod: { id: "pm", name: "Bar" },
  lines: [
    {
      id: "line-1",
      name: "Cola",
      dishNumber: "1",
      variant: [],
      extras: [],
      removedIngredients: [],
      quantity: 2,
      unitPrice: eur(300),
      totalPrice: eur(600),
    },
  ],
  discounts: [],
  shippingCosts: eur(0),
  subtotal: eur(600),
  total: eur(600),
  taxes: [],
  taxIncluded: true,
  note: null,
};

const page = (orders: unknown[]) => ({
  orders,
  total: orders.length,
  page: 1,
  limit: 10,
});

const refusal = (statusCode: number, code: string) =>
  createError({ statusCode, data: { code } });

const mountButton = () =>
  mountSuspended(OrderAgain, {
    props: { orderId: "order-1", number: "10042" },
  });

const attempts = () =>
  mocks.again.mock.calls.map(([body]) => body.attemptId as string);

function takesOrders(acceptsOrders: boolean) {
  mocks.config.mockReturnValue({ acceptsOrders, timeZone: "Europe/Berlin" });
  clearNuxtData(SHOP_CONFIG_KEY);
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.cart.mockReturnValue(cartOf(0));
  sessionStorage.clear();
  useOrderAgainResult().result.value = null;
  useCartQuickView().open.value = false;
  takesOrders(true);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("where an order can be ordered again", () => {
  it("is on each order of the list with a dish", async () => {
    mocks.orders.mockReturnValue(
      page([order, { ...order, id: "order-2", lines: [] }]),
    );
    const wrapper = await mountSuspended(OrdersPage);
    await vi.waitFor(() => expect(wrapper.findAll("li")).toHaveLength(2));
    const buttons = wrapper.findAll("button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]!.text()).toBe("Noch einmal bestellen: Bestellung 10042");
    // beside the row's link, not in it
    expect(buttons[0]!.element.closest("a")).toBeNull();
  });

  it.each([
    ["the account's page", order.lines, true, true],
    ["the account's page of an order without a dish", [], true, false],
    ["a guest's page", order.lines, false, false],
  ])("on one order: %s", async (_, lines, withOrderAgain, shown) => {
    mocks.order.mockReturnValue({ ...order, lines });
    const wrapper = await mountSuspended(OrderConfirmation, {
      props: { orderId: "order-1", withOrderAgain },
    });
    await vi.waitFor(() => expect(wrapper.text()).toContain("Gesamt"));
    expect(wrapper.text().includes("Noch einmal bestellen")).toBe(shown);
  });

  it("says so instead while the restaurant takes no orders", async () => {
    takesOrders(false);
    const wrapper = await mountButton();
    expect(wrapper.find("button").exists()).toBe(false);
    expect(wrapper.text()).toBe("Gerade keine Bestellungen");
  });
});

describe("a press", () => {
  it("fills the cart, opens it and keeps the button's focus meanwhile", async () => {
    let respond = (_: Reorder) => {};
    mocks.again.mockReturnValue(
      new Promise<Reorder>((resolve) => (respond = resolve)),
    );
    const wrapper = await mountButton();
    await vi.waitFor(() => expect(wrapper.find("button").exists()).toBe(true));
    const button = wrapper.find("button");
    await button.trigger("click");
    expect(button.attributes("aria-busy")).toBe("true");
    expect(button.attributes("disabled")).toBeUndefined();
    await button.trigger("click");
    respond(answer());
    await vi.waitFor(() => expect(useCartQuickView().open.value).toBe(true));
    expect(mocks.again).toHaveBeenCalledOnce();
    expect(useCartData().count.value).toBe(2);
    expect(useOrderAgainResult().result.value?.orderNumber).toBe("10042");
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);

    // the next press is a new one
    await vi.waitFor(() =>
      expect(button.attributes("aria-busy")).toBeUndefined(),
    );
    mocks.again.mockReturnValue(answer());
    await button.trigger("click");
    await vi.waitFor(() => expect(mocks.again).toHaveBeenCalledTimes(2));
    expect(new Set(attempts()).size).toBe(2);
  });

  // the dishes that came without an extra are among those just added
  it("tells the cart how many dishes the press has added (#716)", async () => {
    const reduced = {
      name: "Pizza Salami",
      variant: [],
      extras: [],
      removedIngredients: [],
      quantity: 1,
    };
    for (const [inCart, isKept] of [
      [3, false],
      [4, true],
    ] as const) {
      sessionStorage.setItem("shopbite-wished-time", "{}");
      useOrderAgainResult().result.value = null;
      mocks.again.mockReturnValue(
        answer(
          [
            line({ dishId: "d21", added: 2 }),
            line({ dishId: "d21", added: 0, changed: [reduced] }),
          ],
          inCart,
        ),
      );
      const wrapper = await mountButton();
      await vi.waitFor(() =>
        expect(wrapper.find("button").exists()).toBe(true),
      );
      await wrapper.find("button").trigger("click");
      await vi.waitFor(() =>
        expect(useOrderAgainResult().result.value).not.toBeNull(),
      );
      expect(sessionStorage.getItem("shopbite-wished-time") !== null).toBe(
        isKept,
      );
      wrapper.unmount();
    }
  });

  it("goes on with the same attempt after no answer, and shows the cart", async () => {
    mocks.again.mockImplementation(() => {
      throw refusal(503, "backend_unavailable");
    });
    mocks.cart.mockReturnValue(cartOf(2));
    const wrapper = await mountButton();
    await vi.waitFor(() => expect(wrapper.find("button").exists()).toBe(true));
    await wrapper.find("button").trigger("click");
    await vi.waitFor(() =>
      expect(wrapper.find('[role="alert"]').text()).toContain("nicht doppelt"),
    );
    // it had landed
    await vi.waitFor(() => expect(useCartData().count.value).toBe(2));
    expect(useCartQuickView().open.value).toBe(false);

    mocks.again.mockReset().mockReturnValue(answer());
    const first = sessionStorage.getItem("shopbite-order-again-order-1");
    await wrapper.find("button").trigger("click");
    await vi.waitFor(() => expect(useCartQuickView().open.value).toBe(true));
    expect(attempts()).toEqual([first!.split(" ")[0]]);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(sessionStorage.getItem("shopbite-order-again-order-1")).toBeNull();
  });

  it("is a new one once the server may have forgotten the attempt", async () => {
    mocks.again.mockImplementation(() => {
      throw refusal(503, "backend_unavailable");
    });
    const wrapper = await mountButton();
    await vi.waitFor(() => expect(wrapper.find("button").exists()).toBe(true));
    const now = Date.now();
    const time = vi.spyOn(Date, "now");
    try {
      for (const [index, minutes] of [0, 24, 26].entries()) {
        time.mockReturnValue(now + minutes * 60_000);
        await wrapper.find("button").trigger("click");
        await vi.waitFor(() => {
          expect(mocks.again).toHaveBeenCalledTimes(index + 1);
          expect(wrapper.find('[role="alert"]').exists()).toBe(true);
        });
      }
    } finally {
      time.mockRestore();
    }
    const [first, second, third] = attempts();
    expect(second).toBe(first);
    expect(third).not.toBe(first);
    expect(ATTEMPT_AGE_MS).toBeLessThan(ATTEMPT_TTL_MS);
  });

  it("marks only its own button as busy, another order's waits", async () => {
    let respond = (_: Reorder) => {};
    mocks.again.mockReturnValue(
      new Promise<Reorder>((resolve) => (respond = resolve)),
    );
    mocks.orders.mockReturnValue(
      page([order, { ...order, id: "order-2", number: "10043" }]),
    );
    const wrapper = await mountSuspended(OrdersPage);
    await vi.waitFor(() => expect(wrapper.findAll("button")).toHaveLength(2));
    const [pressed, other] = wrapper.findAll("button");
    await pressed!.trigger("click");
    expect(pressed!.attributes("aria-busy")).toBe("true");
    expect(other!.attributes("aria-busy")).toBeUndefined();
    expect(other!.attributes("disabled")).toBeDefined();
    respond(answer());
    await vi.waitFor(() =>
      expect(other!.attributes("disabled")).toBeUndefined(),
    );
    expect(mocks.again).toHaveBeenCalledOnce();
  });

  it.each([
    [401, "unauthenticated", "Sie sind nicht mehr angemeldet."],
    [404, "not_found", "Diese Bestellung können wir nicht mehr finden."],
  ])("ends with a refusal (%s)", async (status, code, text) => {
    mocks.again.mockImplementation(() => {
      throw refusal(status, code);
    });
    const wrapper = await mountButton();
    await vi.waitFor(() => expect(wrapper.find("button").exists()).toBe(true));
    await wrapper.find("button").trigger("click");
    await vi.waitFor(() =>
      expect(wrapper.find('[role="alert"]').text()).toContain(text),
    );
    expect(wrapper.find('a[href="/anmelden"]').exists()).toBe(status === 401);
    expect(sessionStorage.getItem("shopbite-order-again-order-1")).toBeNull();
  });
});

describe("what the cart says about it", () => {
  const mountResult = (result: Reorder) =>
    mountSuspended(OrderAgainResult, { props: { result } });

  it("counts the dishes, and only mentions others when there were some", async () => {
    const wrapper = await mountResult(answer());
    expect(wrapper.text()).toBe(
      "2 Gerichte aus Bestellung 10042 liegen im Warenkorb.",
    );
    const other = await mountResult(
      answer([line({ added: 1, quantity: 1 })], 4),
    );
    expect(other.text()).toBe(
      "1 Gericht aus Bestellung 10042 liegt im Warenkorb." +
        "Was vorher im Warenkorb lag, ist noch da.",
    );
  });

  it.each([
    ["dish_gone", {}, "Das gibt es nicht mehr."],
    ["dish_sold_out", {}, "Das ist gerade ausverkauft."],
    ["variant_gone", {}, "Diese Größe oder Auswahl gibt es nicht mehr."],
    ["extra_gone", {}, "„Oliven“ gibt es dazu nicht mehr."],
    ["extra_sold_out", {}, "„Oliven“ ist gerade ausverkauft."],
    ["ingredient_gone", {}, "„Oliven“ lässt sich nicht mehr weglassen."],
    ["quantity_limited", { added: 1 }, "Nur 1 von 2 übernommen"],
    ["unavailable", {}, "Das können Sie gerade nicht bestellen."],
    ["too_many_lines", {}, "Wir übernehmen höchstens 1 verschiedene"],
  ] as const)(
    "names a dish that is missing: %s",
    async (problem, more, text) => {
      const wrapper = await mountResult(
        answer([
          line({ id: "line-0" }),
          line({
            name: "Pizza Salami",
            variant: [{ group: "Größe", option: "Groß" }],
            extras: [{ name: "Oliven" }],
            subject: "Oliven",
            added: 0,
            problem,
            ...more,
          }),
        ]),
      );
      expect(wrapper.find("li").text()).toContain(
        "2× Pizza Salami +Oliven (Groß)",
      );
      expect(wrapper.find("li").text()).toContain(text);
      expect(wrapper.find("a").exists()).toBe(false);
    },
  );

  it("names a dish by the order's words when its extras are not stored", async () => {
    const wrapper = await mountResult(
      answer([
        line({
          name: "Pizza Salami",
          variant: [{ group: "Größe", option: "Groß" }],
          extras: [{ name: "Oliven" }],
          orderedAs: "Pizza Salami +Extra Salami +Oliven",
          quantity: 1,
          added: 0,
          problem: "extras_unknown",
          dishNumber: "22",
        }),
      ]),
    );
    expect(wrapper.find("li").text()).toContain(
      "1× Pizza Salami +Extra Salami +Oliven (Groß)",
    );
    expect(wrapper.find("li").text()).toContain(
      "nicht vollständig gespeichert",
    );
    expect(wrapper.find("a").attributes("href")).toBe(
      "/suche?q=Pizza+Salami&produkt=22",
    );
  });

  it("says what to check when more is there than was ordered", async () => {
    const reduced = {
      name: "Pizza Salami",
      variant: [],
      extras: [],
      removedIngredients: [],
      quantity: 1,
    };
    const wrapper = await mountResult({
      ...answer(
        [
          line({ added: 4, problem: "more_in_cart" }),
          line({ id: "line-2", name: "Pizza Salami", changed: [reduced] }),
        ],
        7,
      ),
      isUnsettled: true,
    });
    expect(wrapper.text()).toContain("6 Gerichte aus Bestellung 10042");
    expect(wrapper.text()).toContain("Bitte prüfen Sie die Mengen");
    expect(wrapper.text()).not.toContain("Das fehlt");
    const [cola, pizza] = wrapper.findAll("li").map((item) => item.text());
    expect(cola).toContain(
      "4 im Warenkorb dazugekommen, bestellt hatten Sie 2",
    );
    expect(pizza).toContain("Im Warenkorb liegt auch 1× Pizza Salami");
  });

  it("does not call a dish an earlier one that came without its extra", async () => {
    const changed = [
      {
        name: "Pizza Salami",
        variant: [],
        extras: [],
        removedIngredients: [],
        quantity: 1,
      },
    ];
    const lines = [
      line(),
      line({
        id: "line-2",
        name: "Pizza Salami",
        quantity: 1,
        added: 0,
        problem: "extra_sold_out",
        subject: "Oliven",
        changed,
      }),
    ];
    const kept = "Was vorher im Warenkorb lag";
    expect((await mountResult(answer(lines, 3))).text()).not.toContain(kept);
    expect((await mountResult(answer(lines, 4))).text()).toContain(kept);
  });

  it("leads to the dish where it can be chosen anew", async () => {
    const wrapper = await mountResult(
      answer(
        [
          line({
            name: "Pizza Salami",
            added: 0,
            problem: "variant_gone",
            dishNumber: "22",
          }),
        ],
        0,
      ),
    );
    expect(wrapper.text()).toContain(
      "Aus Bestellung 10042 konnten wir nichts in den Warenkorb legen.",
    );
    const link = wrapper.find("a");
    expect(link.text()).toBe("Neu auswählen: Pizza Salami");
    expect(link.attributes("href")).toBe("/suche?q=Pizza+Salami&produkt=22");
    await link.trigger("click");
    expect(wrapper.emitted("leave")).toHaveLength(1);
  });

  it("says what costs something else than last time", async () => {
    const wrapper = await mountResult(
      answer([line({ price: { before: eur(300), now: eur(350) } })]),
    );
    expect(wrapper.text()).toContain("Das kostet jetzt etwas anderes");
    expect(wrapper.text().replace(/\s/g, " ")).toContain("3,50 € statt 3,00 €");
  });

  it("is read out, with the number of notes, and goes with the sheet", async () => {
    const result = answer([
      line({ price: { before: eur(300), now: eur(350) } }),
      line({ id: "line-2", added: 0, problem: "dish_gone" }),
    ]);
    useOrderAgainResult().result.value = result;
    const wrapper = await mountResult(result);
    const status = wrapper.find('[role="status"]');
    expect(status.text()).toBe("");
    await vi.waitFor(() =>
      expect(status.text()).toBe(
        "2 Gerichte aus Bestellung 10042 liegen im Warenkorb. " +
          "Bitte lesen Sie die 2 Hinweise dazu.",
      ),
    );
    wrapper.unmount();
    expect(useOrderAgainResult().result.value).toBeNull();
  });
});
