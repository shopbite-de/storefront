import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  mountSuspended,
  mockNuxtImport,
  registerEndpoint,
} from "@nuxt/test-utils/runtime";
import { nextTick, ref } from "vue";
import CartQuickView from "~/components/Cart/QuickView.vue";
import { useCartData } from "~/composables/useCartData";
import type { Cart } from "../../shared/domain";
import { eur } from "../support/dishes";
import { cart, cartLine } from "../support/cart";
import { canBePressed } from "../support/buttons";

const { cartAnswer } = vi.hoisted(() => ({ cartAnswer: vi.fn() }));

registerEndpoint("/api/cart", () => cartAnswer());

mockNuxtImport("useCartMutations", () => () => ({
  setQuantity: vi.fn(),
  removeLine: vi.fn(),
  isMutating: ref(false),
}));
mockNuxtImport("useCommercePrice", () => () => ({
  getFormattedMoney: (value: { amountMinor: number } | null) =>
    value ? `${(value.amountMinor / 100).toFixed(2)} €` : "",
}));

const filled: Cart = cart({
  lines: [
    cartLine({ id: "a", quantity: 2, totalPrice: eur(1400) }),
    cartLine({
      id: "b",
      name: "Cola",
      configuration: {
        dishId: "cola",
        variantId: null,
        extraIds: [],
        removedIngredientIds: [],
      },
      totalPrice: eur(300),
    }),
  ],
  discounts: [
    { code: "WILLKOMMEN", name: "Willkommensrabatt", amount: eur(-200) },
  ],
  subtotal: eur(1500),
  shippingCosts: eur(0),
  total: eur(1500),
});

describe("useCartData", () => {
  beforeEach(() => {
    useCartData().setCart(cart());
  });

  it("loads the cart from the BFF and counts its dishes", async () => {
    cartAnswer.mockReturnValue(filled);
    const data = useCartData();

    await data.refresh();

    expect(data.count.value).toBe(3);
    expect(data.isEmpty.value).toBe(false);
    expect(data.subtotal.value).toEqual(eur(1500));
    expect(data.hasMessage("voucher_invalid")).toBe(false);
  });

  it("rejects when the cart cannot be loaded", async () => {
    cartAnswer.mockImplementation(() => {
      throw new Error("down");
    });
    await expect(useCartData().refresh()).rejects.toBeDefined();
  });

  it("tells a cart that could not be loaded from an empty one", async () => {
    const data = useCartData();
    useState("cart").value = null;
    expect(data.hasFailed.value).toBe(false);

    cartAnswer.mockImplementation(() => {
      throw new Error("down");
    });
    await data.refresh().catch(() => {});
    expect(data.hasFailed.value).toBe(true);

    cartAnswer.mockReset().mockReturnValue(cart());
    await data.refresh();
    expect(data.hasFailed.value).toBe(false);
    expect(data.isEmpty.value).toBe(true);
  });

  it("does not trust an empty cart once a newer load failed", async () => {
    const data = useCartData();
    cartAnswer.mockImplementation(() => {
      throw new Error("down");
    });
    await data.refresh().catch(() => {});
    expect(data.hasFailed.value).toBe(true);
  });

  it("keeps a filled cart when a newer load failed", async () => {
    const data = useCartData();
    data.setCart(filled);
    cartAnswer.mockImplementation(() => {
      throw new Error("down");
    });
    await data.refresh().catch(() => {});
    expect(data.hasFailed.value).toBe(false);
    expect(data.count.value).toBe(3);
  });
});

describe("CartQuickView", () => {
  it("lists the lines, the discount, free delivery and the total", async () => {
    useCartData().setCart(filled);
    const wrapper = await mountSuspended(CartQuickView);

    expect(wrapper.findAll(".cart-item")).toHaveLength(2);
    expect(wrapper.text()).toContain("Willkommensrabatt");
    expect(wrapper.text()).toContain("-2.00 €");
    expect(wrapper.text()).toContain("kostenlos");
    expect(wrapper.text()).toMatch(/Gesamt\s*15\.00 €/);
  });

  it("names the delivery costs when there are any", async () => {
    useCartData().setCart({
      ...filled,
      shippingCosts: eur(250),
      total: eur(1750),
    });
    const wrapper = await mountSuspended(CartQuickView);

    expect(wrapper.text()).toContain("2.50 €");
    expect(wrapper.text()).not.toContain("kostenlos");
  });

  it("points an empty cart to the menu", async () => {
    useCartData().setCart(cart());
    const wrapper = await mountSuspended(CartQuickView);

    expect(wrapper.text()).toContain("Der Warenkorb ist noch leer.");
  });

  it("says once that the cart is loading, not that it is empty", async () => {
    useState("cart").value = null;
    useState("cart-unsure").value = false;
    const wrapper = await mountSuspended(CartQuickView);
    const status = wrapper.get('[role="status"]').element;

    // an answer that comes at once does not flash a message
    expect(wrapper.text()).toBe("");
    // the region is there before its text, or it would not be read out
    await vi.waitFor(() =>
      expect(status.textContent).toContain("Ihr Warenkorb wird geladen"),
    );
    expect(wrapper.get('[role="status"]').element).toBe(status);
    expect(wrapper.findAll('[role="status"]')).toHaveLength(1);
    // a busy region is not read out before it is done
    expect(status.closest('[aria-busy="true"]')).toBeNull();
    expect(wrapper.text()).not.toContain("Der Warenkorb ist noch leer.");

    useCartData().setCart(cart());
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain("Der Warenkorb ist noch leer."),
    );
    expect(wrapper.text()).not.toContain("Ihr Warenkorb wird geladen");
  });

  it("offers to load a cart again that could not be loaded", async () => {
    useState("cart").value = null;
    cartAnswer.mockImplementation(() => {
      throw new Error("down");
    });
    await useCartData()
      .refresh()
      .catch(() => {});
    const wrapper = await mountSuspended(CartQuickView, {
      attachTo: document.body,
    });
    const alert = () => wrapper.get('[role="alert"]');
    const retry = () =>
      wrapper
        .findAll("button")
        .find((button) => button.text() === "Erneut versuchen")!;

    expect(alert().text()).toContain(
      "Ihr Warenkorb konnte nicht geladen werden.",
    );
    expect(wrapper.text()).not.toContain("Der Warenkorb ist noch leer.");

    // fails again: a new alert, so a screen reader reads it again
    const before = alert().element;
    retry().element.focus();
    await retry().trigger("click");
    expect(canBePressed(retry())).toBe(false);
    await vi.waitFor(() => expect(canBePressed(retry())).toBe(true));
    expect(alert().element).not.toBe(before);
    expect(document.activeElement).toBe(retry().element);

    cartAnswer.mockReset().mockReturnValue(filled);
    await retry().trigger("click");
    await vi.waitFor(() =>
      expect(wrapper.findAll(".cart-item")).toHaveLength(2),
    );
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    // the button is gone, the focus is still in the cart
    expect(document.activeElement).toBe(wrapper.element);
    wrapper.unmount();
  });

  it("hands the focus of a removed line to the next one, after the last to the cart", async () => {
    const { setCart } = useCartData();
    setCart(filled);
    const wrapper = await mountSuspended(CartQuickView, {
      attachTo: document.body,
    });
    const buttons = () =>
      wrapper.findAll(".cart-item").map((item) => item.get("button").element);
    buttons()[0]!.focus();
    setCart({ ...filled, lines: [filled.lines[1]!] });
    await nextTick();
    expect(wrapper.findAll(".cart-item")).toHaveLength(1);
    expect(document.activeElement).toBe(buttons()[0]);

    setCart(cart());
    await nextTick();
    expect(document.activeElement).toBe(wrapper.element);
    wrapper.unmount();
  });
});
