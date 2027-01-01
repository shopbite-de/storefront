import { describe, it, expect, vi, beforeEach } from "vitest";
import { mountSuspended, mockNuxtImport } from "@nuxt/test-utils/runtime";
import { flushPromises } from "@vue/test-utils";
import { computed, reactive } from "vue";
import { clearNuxtData } from "#imports";
import CartUpsell from "~/components/Cart/Upsell.vue";
import type { CartLine, Dish } from "../../shared/domain";
import { dish, eur } from "../support/dishes";
import { canBePressed } from "../support/buttons";
import { cartLine } from "../support/cart";

const { mockLoadUpsellDishes, mockAddUpsellDish } = vi.hoisted(() => ({
  mockLoadUpsellDishes: vi.fn(),
  mockAddUpsellDish: vi.fn(),
}));

// Read lazily inside the factories, i.e. after module initialisation.
const cart = reactive({ lines: [] as CartLine[] });
const shop = reactive({ acceptsOrders: true });
const adding = reactive(new Set<string>());
/** Ends the component's own question for the live switch. */
let answerLive = () => {};

mockNuxtImport("useCartUpsell", () => () => ({
  loadUpsellDishes: mockLoadUpsellDishes,
  addUpsellDish: mockAddUpsellDish,
  isAdding: (id: string) => adding.has(id),
}));
mockNuxtImport("useShopConfig", () => () => ({
  acceptsOrders: computed(() => shop.acceptsOrders),
  refresh: () => new Promise<void>((resolve) => (answerLive = resolve)),
}));
mockNuxtImport("useCartData", () => () => ({
  lines: computed(() => cart.lines),
}));

const lineOf = (dishId: string, extraIds: string[] = []) =>
  cartLine({
    id: `line-${dishId}`,
    configuration: {
      dishId,
      variantId: null,
      extraIds,
      removedIngredientIds: [],
    },
  });
mockNuxtImport("useCommercePrice", () => () => ({
  getFormattedMoney: (value: { amountMinor: number }) =>
    `${value.amountMinor / 100} €`,
}));

const product = (id: string, name: string, overrides: Partial<Dish> = {}) =>
  dish({ id, number: id.toUpperCase(), name, price: eur(550), ...overrides });

const tiramisu = product("tiramisu", "Tiramisu");
const cola = product("cola", "Cola");

async function mountUpsell() {
  const wrapper = await mountSuspended(CartUpsell);
  await flushPromises();
  return wrapper;
}

describe("CartUpsell", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearNuxtData("cart-upsell");
    cart.lines = [];
    shop.acceptsOrders = true;
    adding.clear();
    mockLoadUpsellDishes.mockResolvedValue([tiramisu, cola]);
  });

  it("shows the suggestions with name and price", async () => {
    const wrapper = await mountUpsell();

    expect(wrapper.find("h3").text()).toBe("Dazu passt");
    const tiles = wrapper.findAll("li");
    expect(tiles).toHaveLength(2);
    expect(tiles[0]!.text()).toContain("Tiramisu");
    expect(tiles[0]!.text()).toContain("5.5 €");
  });

  it("hides dishes that are already in the cart", async () => {
    cart.lines = [lineOf("tiramisu")];
    const wrapper = await mountUpsell();

    expect(wrapper.text()).not.toContain("Tiramisu");
    expect(wrapper.text()).toContain("Cola");

    // Also as an extra of a configured dish.
    cart.lines = [lineOf("pizza", ["cola"])];
    await flushPromises();
    expect(wrapper.text()).toContain("Tiramisu");
    expect(wrapper.text()).not.toContain("Cola");
  });

  it("renders no row when every suggestion is in the cart", async () => {
    cart.lines = [lineOf("tiramisu"), lineOf("cola")];
    const wrapper = await mountUpsell();

    expect(wrapper.find("section").exists()).toBe(false);
  });

  it("adds the dish on a plus click", async () => {
    const wrapper = await mountUpsell();

    await wrapper
      .find('button[aria-label="Tiramisu in den Warenkorb"]')
      .trigger("click");

    expect(mockAddUpsellDish).toHaveBeenCalledWith(tiramisu);
  });

  it("disables the button of a sold-out dish", async () => {
    mockLoadUpsellDishes.mockResolvedValue([
      product("panna-cotta", "Panna Cotta", { available: false }),
      cola,
    ]);
    const wrapper = await mountUpsell();

    expect(
      wrapper
        .find('button[aria-label="Panna Cotta in den Warenkorb"]')
        .attributes("disabled"),
    ).toBeDefined();
    expect(
      wrapper
        .find('button[aria-label="Cola in den Warenkorb"]')
        .attributes("disabled"),
    ).toBeUndefined();
  });
});

/**
 * Ordering stops and goes on while the checkout is open (#734). What the
 * guest has in sight stays in its place: the suggestions are only hidden
 * when they were never offered by a live answer on this page.
 *
 * state            | event                          | then
 * loading, open    | live answer: open              | usable
 * loading, open    | live answer: paused            | none (opened while paused)
 * loading, paused  | live answer: paused            | none
 * usable           | paused, or the switch unknown  | inert, in its place
 * inert            | resumed                        | usable
 * none             | resumed                        | usable
 * open, no dishes  | paused, then the dishes arrive | none
 * adding           | paused                         | both inert
 * adding + paused  | the dish is in the cart        | its row goes, the rest inert
 * adding + paused  | the add fails                  | inert, usable once resumed
 */
describe("CartUpsell while ordering stops", () => {
  let arrive: (dishes: Dish[]) => void;

  type Event =
    | "live: open"
    | "live: paused"
    | "paused"
    | "resumed"
    | "dishes arrive"
    | "add"
    | "added"
    | "add fails";

  const events: Record<Event, () => void> = {
    "live: open": () => {
      shop.acceptsOrders = true;
      answerLive();
    },
    "live: paused": () => {
      shop.acceptsOrders = false;
      answerLive();
    },
    // also a failed answer: the switch is unknown then
    paused: () => (shop.acceptsOrders = false),
    resumed: () => (shop.acceptsOrders = true),
    "dishes arrive": () => arrive([tiramisu, cola]),
    add: () => adding.add("tiramisu"),
    added: () => {
      cart.lines = [lineOf("tiramisu")];
      adding.delete("tiramisu");
    },
    "add fails": () => adding.delete("tiramisu"),
  };

  const BOTH = { usable: "Tiramisu Cola", inert: "" };
  const INERT = { usable: "", inert: "Tiramisu Cola" };
  const NONE = { usable: "", inert: "" };
  type Walk = [Event, typeof BOTH][];

  const walks: [string, boolean, Walk][] = [
    [
      "stops and goes on",
      true,
      [
        ["dishes arrive", BOTH],
        ["live: open", BOTH],
        ["paused", INERT],
        ["resumed", BOTH],
        ["paused", INERT],
      ],
    ],
    [
      "opened while paused, the page does not know yet",
      true,
      [
        ["dishes arrive", BOTH],
        ["live: paused", NONE],
        ["resumed", BOTH],
        ["paused", INERT],
      ],
    ],
    [
      "opened while paused",
      false,
      [
        ["live: paused", NONE],
        ["dishes arrive", NONE],
        ["resumed", BOTH],
      ],
    ],
    [
      "paused before the dishes arrive",
      true,
      [
        ["live: open", NONE],
        ["paused", NONE],
        ["dishes arrive", NONE],
        ["resumed", BOTH],
      ],
    ],
    [
      "paused while a dish is being added",
      true,
      [
        ["dishes arrive", BOTH],
        ["live: open", BOTH],
        ["add", { usable: "Cola", inert: "Tiramisu" }],
        ["paused", INERT],
        ["added", { usable: "", inert: "Cola" }],
        ["resumed", { usable: "Cola", inert: "" }],
      ],
    ],
    [
      "paused while an add fails",
      true,
      [
        ["dishes arrive", BOTH],
        ["live: open", BOTH],
        ["add", { usable: "Cola", inert: "Tiramisu" }],
        ["paused", INERT],
        ["add fails", INERT],
        ["resumed", BOTH],
      ],
    ],
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    clearNuxtData("cart-upsell");
    cart.lines = [];
    adding.clear();
    mockLoadUpsellDishes.mockReturnValue(
      new Promise<Dish[]>((resolve) => (arrive = resolve)),
    );
  });

  it.each(walks)("%s", async (_name, acceptsOrders, walk) => {
    shop.acceptsOrders = acceptsOrders;
    const wrapper = await mountUpsell();

    for (const [step, [event, expected]] of walk.entries()) {
      events[event]();
      await flushPromises();
      const rows = wrapper.findAll("li").map((row) => ({
        name: row.text().includes("Tiramisu") ? "Tiramisu" : "Cola",
        usable: canBePressed(row.find("button")),
      }));
      const named = (usable: boolean) =>
        rows
          .filter((row) => row.usable === usable)
          .map(({ name }) => name)
          .join(" ");
      expect(
        { usable: named(true), inert: named(false) },
        `${step + 1}. ${event}`,
      ).toEqual(expected);
      // said where it cannot be added, and only then
      expect(wrapper.text().includes("Bestellpause")).toBe(
        rows.length > 0 && !shop.acceptsOrders,
      );
    }
  });

  it("adds nothing while paused and keeps the focus", async () => {
    shop.acceptsOrders = true;
    const wrapper = await mountSuspended(CartUpsell, {
      attachTo: document.body,
    });
    events["dishes arrive"]();
    events["live: open"]();
    await flushPromises();
    const button = wrapper.find("li button");
    (button.element as HTMLElement).focus();

    events.paused();
    await flushPromises();
    await button.trigger("click");

    expect(mockAddUpsellDish).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button.element);
    const reason = button.attributes("aria-describedby");
    expect(wrapper.find(`[id="${reason}"]`).text()).toBe("Bestellpause");

    events.resumed();
    await flushPromises();
    await button.trigger("click");
    expect(mockAddUpsellDish).toHaveBeenCalledOnce();
    wrapper.unmount();
  });
});
