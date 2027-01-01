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
import { enterDown, press } from "../support/press";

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
    const status = wrapper.get('p[role="status"]').element;

    // an answer that comes at once does not flash a message
    expect(wrapper.text()).toBe("");
    // the region is there before its text, or it would not be read out
    await vi.waitFor(() =>
      expect(status.textContent).toContain("Ihr Warenkorb wird geladen"),
    );
    expect(wrapper.get('p[role="status"]').element).toBe(status);
    expect(wrapper.findAll('p[role="status"]')).toHaveLength(1);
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

  describe("the focus of a removed line", () => {
    const [first, second] = filled.lines;
    const third = cartLine({ id: "c", name: "Tiramisu" });

    async function mountLines() {
      const { setCart } = useCartData();
      const show = async (lines: Cart["lines"]) => {
        setCart({ ...filled, lines });
        await nextTick();
        await nextTick();
      };
      await show([first!, second!, third]);
      const wrapper = await mountSuspended(CartQuickView, {
        attachTo: document.body,
      });
      /** The first button of the line at this place. */
      const button = (index: number) =>
        wrapper.findAll(".cart-item")[index]!.get("button").element;
      /** Its name: a key pressed there removes nothing (#733). */
      const name = (index: number) =>
        wrapper.findAll(".cart-item")[index]!.get("h3").element;
      return { wrapper, show, button, name };
    }

    it("moves to the next line, else to the one before, at last to the cart", async () => {
      const { wrapper, show, button, name } = await mountLines();
      button(1).focus();
      press(button(1), "keyboard");
      await show([first!, third]);
      expect(document.activeElement).toBe(name(1));

      button(1).focus();
      press(button(1), "keyboard");
      await show([first!]);
      expect(document.activeElement).toBe(name(0));

      button(0).focus();
      press(button(0), "keyboard");
      await show([]);
      expect(wrapper.text()).toContain("Der Warenkorb ist noch leer.");
      expect(document.activeElement).toBe(wrapper.element);
      expect(wrapper.emitted("leave")).toHaveLength(1);
      wrapper.unmount();
    });

    it("does not move after a press with a mouse or a finger", async () => {
      const { wrapper, show, button } = await mountLines();
      // a pointer focuses the button too, even after the keyboard used it
      button(1).focus();
      press(button(1), "keyboard");
      press(button(1), "pointer");
      await show([first!, third]);
      expect(document.activeElement).toBe(document.body);
      wrapper.unmount();
    });

    it("stays where the guest went meanwhile", async () => {
      const { wrapper, show, button } = await mountLines();
      button(1).focus();
      press(button(1), "keyboard");
      button(0).focus();
      await show([first!, third]);
      expect(document.activeElement).toBe(button(0));
      wrapper.unmount();
    });

    it("lets a key still held down do nothing on the next line", async () => {
      const { wrapper, show, button, name } = await mountLines();
      button(1).focus();
      expect(enterDown(button(1))).toBe(true);
      press(button(1), "keyboard");
      await show([first!, third]);
      expect(document.activeElement).toBe(name(1));
      expect(enterDown(name(1), true)).toBe(false);
      button(1).focus();
      expect(enterDown(button(1), true)).toBe(false);
      // pressed anew it works
      expect(enterDown(button(1))).toBe(true);
      wrapper.unmount();
    });
  });
});
