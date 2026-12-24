import { beforeEach, describe, expect, it, vi } from "vitest";
import { registerEndpoint } from "@nuxt/test-utils/runtime";
import { createError } from "h3";
import type { Cart, Orderer } from "../../shared/domain";
import { cart, cartLine } from "../support/cart";

/**
 * Loads that answer after something newer (a later load, a write, a login
 * or logout) are dropped: the cart and who orders.
 */
const { answers, asked } = vi.hoisted(() => ({
  answers: {
    cart: undefined as unknown,
    /** How long each of the next loads takes. */
    /** Whether each of the next answers is an error. */
    fails: [] as boolean[],
    delays: [] as Promise<void>[],
    orderer: undefined as unknown,
    /** The orderer a changed address answers. */
    changed: undefined as unknown,
  },
  asked: [] as string[],
}));

/** The answer as the backend has it when it is asked, however late. */
async function late<T>(what: string, now: T): Promise<T> {
  asked.push(what);
  await answers.delays.shift();
  if (answers.fails.shift()) throw createError({ statusCode: 503 });
  return now;
}

registerEndpoint("/api/cart", () => late("cart", answers.cart as Cart));
registerEndpoint("/api/checkout/orderer", () =>
  late("orderer", { orderer: answers.orderer }),
);
registerEndpoint("/api/checkout/orderer/addresses/a", {
  method: "PATCH",
  handler: () => answers.changed,
});
registerEndpoint("/api/account/logout", {
  method: "POST",
  handler: () => null,
});

const ORDERER = {
  customer: { id: "c", guest: true, email: "max@example.com" },
  billingAddress: { id: "a", postalCode: "12345", city: "Musterstadt" },
  deliveryAddress: { id: "a", postalCode: "12345", city: "Musterstadt" },
} as unknown as Orderer;

const quantity = (count: number) =>
  cart({ lines: [cartLine({ quantity: count })] });

function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open: () => open() };
}

beforeEach(() => {
  asked.length = 0;
  answers.delays.length = 0;
  answers.fails.length = 0;
  answers.orderer = ORDERER;
  useCartData().setCart(quantity(1));
  useState("customer").value = ORDERER.customer;
  useState("checkout-orderer").value = ORDERER;
});

describe("a late cart", () => {
  it("does not replace the cart of a newer load", async () => {
    const slow = gate();
    answers.delays = [slow.opened];
    answers.cart = quantity(2);
    const { refresh, count } = useCartData();
    const loading = refresh();
    await vi.waitFor(() => expect(asked).toEqual(["cart"]));
    answers.cart = quantity(3);
    await refresh();
    slow.open();
    // the late caller gets the cart as it is known now
    expect((await loading).lines[0]?.quantity).toBe(3);
    expect(count.value).toBe(3);
  });

  it("does not undo a write that was answered meanwhile", async () => {
    const slow = gate();
    answers.delays = [slow.opened];
    answers.cart = quantity(2);
    const { refresh, setCart, count } = useCartData();
    const loading = refresh();
    await vi.waitFor(() => expect(asked).toEqual(["cart"]));
    setCart(quantity(3));
    slow.open();
    await loading;
    expect(count.value).toBe(3);
  });
});

it("stays unsure of a cart asked for before the load that failed", async () => {
  const slow = gate();
  answers.delays = [slow.opened];
  answers.cart = quantity(2);
  const { refresh, isUnsure, count } = useCartData();
  const loading = refresh();
  await vi.waitFor(() => expect(asked).toEqual(["cart"]));
  // the browser asks twice for a load that failed
  answers.fails = [true, true];
  await expect(refresh()).rejects.toThrow();
  expect(isUnsure.value).toBe(true);
  slow.open();
  await loading;
  expect(count.value).toBe(2);
  expect(isUnsure.value).toBe(true);

  await refresh();
  expect(isUnsure.value).toBe(false);
});

describe("a late orderer", () => {
  it("does not bring back the address before a change", async () => {
    const slow = gate();
    answers.delays = [slow.opened];
    const { refresh, updateAddress, orderer } = useCheckoutOrderer();
    const loading = refresh();
    await vi.waitFor(() => expect(asked).toEqual(["orderer"]));
    const moved = { ...ORDERER.billingAddress, city: "Musterdorf" };
    answers.changed = {
      ...ORDERER,
      billingAddress: moved,
      deliveryAddress: moved,
    };
    await updateAddress(moved);
    slow.open();
    await loading;
    expect(orderer.value?.deliveryAddress.city).toBe("Musterdorf");
  });

  it("does not show again after a logout", async () => {
    const slow = gate();
    answers.delays = [slow.opened];
    const { refresh, orderer } = useCheckoutOrderer();
    const loading = refresh();
    await vi.waitFor(() => expect(asked).toEqual(["orderer"]));
    await useCustomer().logout();
    // the logout itself forgets who ordered
    expect(orderer.value ?? null).toBeNull();
    slow.open();
    await loading;
    expect(orderer.value ?? null).toBeNull();
  });
});
