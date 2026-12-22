import type { Cart, CartMessageCode, Money } from "../../shared/domain";

// one cart in the browser; the server never loads it
const order = answerOrder();

/** How long a page waits for a cart before it goes on without. */
const CART_WAIT_MS = 5000;

/**
 * The visitor's cart (ADR 0001, step 4): the domain `Cart` from `/api/cart`,
 * shared app-wide. Loaded in the browser (app.vue on mount, after a login,
 * the checkout before an order); the server renders without it, so nothing
 * of it is in the page payload. Writes go through `useCartMutations`. A
 * load that answers after a newer load or write is dropped.
 */
export function useCartData() {
  const cart = useState<Cart | null>("cart", () => null);
  const loading = useState("cart-loading", () => 0);

  const lines = computed(() => cart.value?.lines ?? []);
  const discounts = computed(() => cart.value?.discounts ?? []);
  const messages = computed(() => cart.value?.messages ?? []);
  /** Dishes in the cart, every line by its quantity. */
  const count = computed(() =>
    lines.value.reduce((sum, line) => sum + line.quantity, 0),
  );
  const isEmpty = computed(() => count.value <= 0);
  const subtotal = computed<Money | null>(() => cart.value?.subtotal ?? null);
  const shippingCosts = computed<Money | null>(
    () => cart.value?.shippingCosts ?? null,
  );
  const total = computed<Money | null>(() => cart.value?.total ?? null);

  function hasMessage(code: CartMessageCode): boolean {
    return messages.value.some((message) => message.code === code);
  }

  /**
   * Loads the cart and answers the newest one known; rejects when it
   * cannot be loaded.
   */
  async function refresh(): Promise<Cart> {
    const counts = order.ask();
    loading.value++;
    let waiting = true;
    const stopWaiting = () => {
      if (waiting) loading.value--;
      waiting = false;
    };
    const timer = setTimeout(stopWaiting, CART_WAIT_MS);
    try {
      const next = await $fetch<Cart>("/api/cart");
      if (!counts() && cart.value) return cart.value;
      cart.value = next;
      return next;
    } finally {
      clearTimeout(timer);
      stopWaiting();
    }
  }

  /** The cart a write answered: newer than every load still running. */
  function setCart(next: Cart) {
    order.outdate();
    cart.value = next;
  }

  /** An address changed: the cart's costs are for none we know. */
  function forgetDeliveredTo() {
    if (cart.value) setCart({ ...cart.value, deliveredTo: null });
  }

  return {
    cart: computed(() => cart.value),
    lines,
    discounts,
    messages,
    count,
    isEmpty,
    subtotal,
    shippingCosts,
    total,
    hasMessage,
    /** A cart is on its way; false for one that takes too long. */
    isLoading: computed(() => loading.value > 0),
    refresh,
    setCart,
    forgetDeliveredTo,
  };
}
