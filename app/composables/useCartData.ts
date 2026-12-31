import type { Cart, CartMessageCode, Money } from "../../shared/domain";

// one cart in the browser; the server never loads it
const order = answerOrder();
let loads = 0;
let newestFailed = 0;

/**
 * The visitor's cart (ADR 0001, step 4): the domain `Cart` from `/api/cart`,
 * shared app-wide. Loaded in the browser (app.vue on mount, after a login,
 * the checkout before an order); the server renders without it, so nothing
 * of it is in the page payload. Writes go through `useCartMutations`. A
 * load that answers after a newer load or write is dropped. What the shop
 * changed in the cart joins its `messages` and stays there until the guest
 * has read it or it no longer applies (`useCartChanges`, #660).
 */
export function useCartData() {
  const cart = useState<Cart | null>("cart", () => null);
  // the newest load failed: the cart may have changed since
  const isUnsure = useState("cart-unsure", () => false);

  const lines = computed(() => cart.value?.lines ?? []);
  const discounts = computed(() => cart.value?.discounts ?? []);
  const { changes, see, goneFrom } = useCartChanges();
  const messages = computed(() => [
    // the backend says a change only once, maybe to another request
    ...(cart.value?.messages.filter((message) => !isCartChange(message)) ?? []),
    ...changes.value,
  ]);
  /** Dishes in the cart, every line by its quantity. */
  const count = computed(() =>
    lines.value.reduce((sum, line) => sum + line.quantity, 0),
  );
  const isEmpty = computed(() => count.value <= 0);
  const isLoading = computed(() => !cart.value && !isUnsure.value);
  const hasFailed = computed(() => isEmpty.value && isUnsure.value);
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
    const load = ++loads;
    let next: Cart;
    try {
      next = await answeredWithin(READ_LIMIT_MS, (signal) =>
        $fetch<Cart>("/api/cart", { signal }),
      );
    } catch (error) {
      if (counts(false)) {
        newestFailed = load;
        isUnsure.value = true;
      }
      throw error;
    }
    const gone = await goneFrom(next);
    if (!counts() && cart.value) return cart.value;
    see(next, "none", gone);
    if (isNewCart(next, cart.value)) dropTimeOfCart();
    cart.value = next;
    // one asked for before the failed one does not have what that was for
    if (load > newestFailed) isUnsure.value = false;
    return next;
  }

  /**
   * The cart a write answered: newer than every load still running. Without
   * `change` nothing in it is told as the shop's change.
   */
  function setCart(next: Cart, change?: GuestChange) {
    order.outdate();
    see(next, change);
    if (isNewCart(next, cart.value, change)) dropTimeOfCart();
    cart.value = next;
    isUnsure.value = false;
  }

  return {
    cart: computed(() => cart.value),
    /**
     * Whether the newest load failed: the cart may be an older one, or
     * none was loaded at all.
     */
    isUnsure: computed(() => isUnsure.value),
    lines,
    discounts,
    messages,
    count,
    /** No dish known, also in the two states below. */
    isEmpty,
    /** No cart known yet, and no load has failed: the first one is running. */
    isLoading,
    /**
     * No dish known because the newest load failed: the cart may hold some,
     * so nothing says it is empty.
     */
    hasFailed,
    subtotal,
    shippingCosts,
    total,
    hasMessage,
    refresh,
    setCart,
  };
}
