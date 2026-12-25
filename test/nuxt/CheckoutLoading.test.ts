import { beforeEach, describe, expect, it, vi } from "vitest";
import { mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { createError } from "h3";
import { defineComponent, h, nextTick } from "vue";
import Kasse from "~/pages/bestellung/kasse.vue";
import { cart, cartLine } from "../support/cart";

/** The checkout page until it knows the cart (#621). */
const { state } = vi.hoisted(() => ({ state: { fails: false } }));
registerEndpoint("/api/cart", () => {
  if (state.fails) throw createError({ statusCode: 503 });
  return cart({});
});

const EMPTY = "Ihr Warenkorb ist noch leer.";
const FAILED = "Ihr Warenkorb konnte nicht geladen werden.";

beforeEach(() => {
  state.fails = false;
  useState("cart").value = null;
  useState("cart-unsure").value = false;
});

describe("the checkout page while the cart loads", () => {
  it("does not say it is empty before the cart is there", async () => {
    const page = await mountSuspended(Kasse);
    expect(page.text()).not.toContain(EMPTY);
    expect(page.find('[aria-busy="true"]').exists()).toBe(true);

    await useCartData().refresh();
    await vi.waitFor(() => expect(page.text()).toContain(EMPTY));
    expect(page.find('[aria-busy="true"]').exists()).toBe(false);
  });

  it("says when the cart cannot be loaded and loads it again", async () => {
    const page = await mountSuspended(Kasse, { attachTo: document.body });
    state.fails = true;
    await expect(useCartData().refresh()).rejects.toThrow();
    await vi.waitFor(() =>
      expect(page.find('[role="alert"]').exists()).toBe(true),
    );
    expect(page.get('[role="alert"]').text()).toContain(FAILED);
    expect(page.text()).not.toContain(EMPTY);
    expect(page.find('[aria-busy="true"]').exists()).toBe(false);
    // no order button without the cart
    expect(page.findAll("button").map((button) => button.text())).toEqual([
      "Erneut versuchen",
    ]);

    state.fails = false;
    page.get("button").element.focus();
    await page.get("button").trigger("click");
    await vi.waitFor(() => expect(page.text()).toContain(EMPTY));
    // the button is gone: the focus is not
    expect(document.activeElement).toBe(page.get("h1").element);
    expect(page.text()).not.toContain(FAILED);
    page.unmount();
  });
});

/** The checkout itself, as far as this page is concerned: a control. */
const SummaryStub = defineComponent({
  setup: () => () => h("div", h("button", "weg")),
});

describe("the checkout page when its last dish is removed", () => {
  it("moves the focus to the heading", async () => {
    useCartData().setCart(cart({ lines: [cartLine({ id: "a" })] }));
    const page = await mountSuspended(Kasse, {
      attachTo: document.body,
      global: { stubs: { CheckoutSummary: SummaryStub } },
    });
    await vi.waitFor(() => expect(page.find("button").exists()).toBe(true));
    page.get("button").element.focus();
    useCartData().setCart(cart());
    await vi.waitFor(() => expect(page.text()).toContain(EMPTY));
    await nextTick();
    expect(document.activeElement).toBe(page.get("h1").element);
    page.unmount();
  });
});
