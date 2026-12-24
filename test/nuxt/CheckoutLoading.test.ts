import { beforeEach, describe, expect, it, vi } from "vitest";
import { mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { createError } from "h3";
import Kasse from "~/pages/bestellung/kasse.vue";
import { cart } from "../support/cart";

/** The checkout page until it knows the cart (#621). */
const { state } = vi.hoisted(() => ({ state: { fails: false } }));
registerEndpoint("/api/cart", () => {
  if (state.fails) throw createError({ statusCode: 503 });
  return cart({});
});

const EMPTY = "Ihr Warenkorb ist noch leer.";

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

  it("does not wait any longer for a cart that cannot be loaded", async () => {
    const page = await mountSuspended(Kasse);
    state.fails = true;
    await expect(useCartData().refresh()).rejects.toThrow();
    await vi.waitFor(() => expect(page.text()).toContain(EMPTY));
  });
});
