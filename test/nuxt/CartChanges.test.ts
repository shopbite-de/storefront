import { beforeEach, describe, expect, it, vi } from "vitest";
import { mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { readBody, type H3Event } from "h3";
import CartQuickView from "~/components/Cart/QuickView.vue";
import type { Cart, CartAnswer, CartLine } from "../../shared/domain";
import { cart, cartLine } from "../support/cart";
import { eur } from "../support/dishes";

/**
 * What the shop changed in the cart (#660), from the answers of the BFF to
 * the cart the guest sees: the real cart, writes and storage.
 */
const { backend } = vi.hoisted(() => ({
  backend: {
    lines: [] as unknown[],
    revision: 1,
    /** What the backend allows of any dish. */
    most: Infinity,
  },
}));

const answer = (follows = `p:r${backend.revision}`): CartAnswer => ({
  ...cart({ lines: backend.lines as CartLine[] }),
  revision: `p:r${backend.revision}`,
  follows,
});

registerEndpoint("/api/cart", () => answer());
registerEndpoint("/api/cart/lines/a", {
  method: "PATCH",
  handler: async (event: H3Event) => {
    const { quantity } = await readBody<{ quantity: number }>(event);
    const before = `p:r${backend.revision++}`;
    backend.lines = [pizza(Math.min(quantity, backend.most))];
    return answer(before);
  },
});

const pizza = (quantity: number, id = "a") =>
  cartLine({ id, quantity, totalPrice: eur(700 * quantity) });
const PIZZA = "„Pizza Margherita“";

/** A reload: the tab forgets everything but what the browser keeps. */
async function reload() {
  // another visit of the page: its own memory of the cart is of no use
  useCartData().setCart(cart() as Cart);
  localStorage.setItem("shopbite-cart-seen", kept);
  useState("cart-changes").value = [];
}
let kept = "";
const leave = () => {
  kept = localStorage.getItem("shopbite-cart-seen") ?? "";
};

const mountCart = () =>
  mountSuspended(CartQuickView, {
    attachTo: document.body,
    global: { stubs: { LazyCartUpsell: true } },
  });

beforeEach(async () => {
  localStorage.clear();
  useState("cart-changes").value = [];
  backend.most = Infinity;
  backend.revision++;
  backend.lines = [pizza(5)];
  await useCartData().refresh();
});

describe("a dish whose stock drops", () => {
  it("is told in the shop's words, in a region that was there before", async () => {
    const wrapper = await mountCart();
    const region = wrapper.get('[role="status"]');
    expect(region.text()).toBe("");
    // a region is read out only when its text comes a moment after it
    await new Promise((resolve) => setTimeout(resolve, 350));

    backend.lines = [pizza(3)];
    await useCartData().refresh();
    await vi.waitFor(() =>
      expect(region.text()).toContain(`${PIZZA}: Die Menge ist jetzt 3`),
    );
    // seen at the dish, below its stepper
    const row = wrapper.get(".cart-item");
    expect(row.text()).toContain("Die Menge ist jetzt 3");
    expect(row.text()).toContain("Verstanden");
    wrapper.unmount();
  });

  it("leaves its place to the message, each with a button of its own", async () => {
    backend.lines = ["a", "b", "c", "d"].map((id) => pizza(1, id));
    // a dish the guest has just seen, not one the shop brought
    localStorage.clear();
    await useCartData().refresh();
    const wrapper = await mountCart();
    const rows = () =>
      wrapper
        .findAll("h3, [aria-describedby]")
        .map((element) => (element.element.tagName === "H3" ? "dish" : "gone"));
    backend.lines = ["a", "c"].map((id) => pizza(1, id));
    await useCartData().refresh();
    await vi.waitFor(() =>
      expect(rows()).toEqual(["dish", "gone", "dish", "gone"]),
    );

    const [first] = wrapper
      .findAll("button")
      .filter((button) => button.text() === "Verstanden");
    first!.element.focus();
    await first!.trigger("click");
    await vi.waitFor(() => expect(rows()).toEqual(["dish", "dish", "gone"]));
    // to the row that follows, not to the top of the page
    expect(document.activeElement?.closest(".cart-item")).toBe(
      wrapper.findAll(".cart-item")[1]!.element,
    );
    wrapper.unmount();
  });

  it("is told above the empty cart when it was the last one", async () => {
    const wrapper = await mountCart();
    backend.lines = [];
    await useCartData().refresh();
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(`${PIZZA} ist leider nicht mehr`),
    );
    expect(wrapper.text()).toContain("Der Warenkorb ist noch leer.");
    wrapper.unmount();
  });

  it("is told after a reload, also when it dropped in between", async () => {
    leave();
    await reload();
    backend.lines = [pizza(2)];
    await useCartData().refresh();
    expect(useCartChanges().changes.value).toMatchObject([
      { code: "quantity_adjusted", quantity: 2 },
    ]);
    // unread: the next reload tells it again
    leave();
    await reload();
    await useCartData().refresh();
    expect(useCartChanges().changes.value).toHaveLength(1);
  });

  it("stays until the guest has read it, and the focus stays in the cart", async () => {
    const wrapper = await mountCart();
    backend.lines = [pizza(3)];
    await useCartData().refresh();
    await useCartData().refresh();
    const read = await vi.waitFor(() =>
      wrapper
        .findAll("button")
        .find((button) => button.text() === "Verstanden")!,
    );
    read.element.focus();
    await read.trigger("click");
    // the stepper of the same dish, not what takes the dish away
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Pizza Margherita, eine mehr",
    );
    await nextTick();
    expect(wrapper.text()).not.toContain("Die Menge ist jetzt");
    await useCartData().refresh();
    expect(useCartChanges().changes.value).toEqual([]);
    wrapper.unmount();
  });

  it("is told when the guest asks for more than there is", async () => {
    backend.most = 6;
    await useCartMutations().setQuantity("a", 8);
    expect(useCartChanges().changes.value).toMatchObject([
      { code: "quantity_adjusted", quantity: 6 },
    ]);
  });
});

it("says nothing about the guest's own quantity", async () => {
  await useCartMutations().setQuantity("a", 2);
  expect(useCartData().lines.value[0]?.quantity).toBe(2);
  expect(useCartChanges().changes.value).toEqual([]);
  await useCartData().refresh();
  expect(useCartChanges().changes.value).toEqual([]);
});

it("says nothing about what another tab did", async () => {
  backend.revision++;
  backend.lines = [pizza(1)];
  await useCartData().refresh();
  expect(useCartChanges().changes.value).toEqual([]);
});

it("does not repeat what the backend says of the same change", async () => {
  const { setCart, messages } = useCartData();
  setCart(
    cart({
      messages: [
        {
          code: "quantity_adjusted",
          severity: "warning",
          text: "the backend's text",
          subjectId: "a",
        },
      ],
    }),
  );
  expect(messages.value).toEqual([]);
});

it("works without storage", async () => {
  const blocked = vi
    .spyOn(Storage.prototype, "getItem")
    .mockImplementation(() => {
      throw new Error("blocked");
    });
  const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("full");
  });
  backend.lines = [pizza(3)];
  await useCartData().refresh();
  expect(useCartChanges().changes.value).toHaveLength(1);
  blocked.mockRestore();
  full.mockRestore();
});
