import type { PaymentMethod } from "../../shared/domain";

type CheckoutMethod = { id: string; name?: string };

type MethodGuardConfig<M extends CheckoutMethod> = {
  isBlocked: () => boolean;
  selected: () => M | null;
  loadAvailable: () => Promise<readonly M[]>;
  defaultId: () => string | undefined;
  select: (id: string, blocked: M | null) => Promise<void>;
};

/**
 * Detects a blocked payment method in the cart and switches to an
 * available one (the shop's default first, otherwise the first
 * available), mirroring what Shopware's own storefront does.
 *
 * The backend does not perform this switch itself. Without it, the order
 * is refused (`payment_method_blocked`).
 *
 * A blocked shipping method is only reported, never switched: its rule
 * usually needs the shipping address (delivery area), which a guest enters
 * after choosing delivery or pickup. Switching turned every delivery into
 * a pickup before the address was known (2.0.2). With an
 * address the checkout says the method is not possible and the customer
 * picks another one.
 */
export function useCheckoutMethodGuard() {
  // the cart's messages and the checkout's methods (ADR 0001, steps 4
  // and 5)
  const { cart, hasMessage, refresh: refreshCart } = useCartData();
  const {
    loadPaymentMethods,
    replacePaymentMethod,
    selectedPaymentMethod,
    isSaving,
  } = useCheckoutMethods();

  const isShippingMethodBlocked = computed(() =>
    hasMessage("shipping_method_blocked"),
  );
  const isPaymentMethodBlocked = computed(() =>
    hasMessage("payment_method_blocked"),
  );

  const isResolving = ref(false);

  let available: readonly PaymentMethod[] = [];
  const paymentConfig = (
    load: () => Promise<readonly PaymentMethod[]>,
  ): MethodGuardConfig<PaymentMethod> => ({
    isBlocked: () => isPaymentMethodBlocked.value,
    selected: () => selectedPaymentMethod.value,
    loadAvailable: async () => {
      available = await load();
      return available;
    },
    defaultId: () => available.find((method) => method.preferred)?.id,
    select: (id, blocked) =>
      replacePaymentMethod(id, blocked?.name ?? blockedName() ?? null),
  });

  /** From the cart: the list may lack the method already. */
  const blockedName = () =>
    cart.value?.messages.find(({ code }) => code === "payment_method_blocked")
      ?.subjectName;

  // the newest write the loaded cart has; none while a pick is being saved
  let seenWrite: Promise<unknown> | undefined;

  function loadCart() {
    seenWrite =
      isSaving("shippingMethodId") || isSaving("paymentMethodId")
        ? undefined
        : newestWrite();
    return refreshCart();
  }

  /**
   * Expects a freshly loaded cart. Switches the method if it is blocked.
   *
   * @returns `true` when an unblocked method is selected afterwards,
   * "changed" when the guest changed the order meanwhile: the guest's own
   * choice counts, so the new cart decides.
   */
  async function resolve<M extends CheckoutMethod>(
    config: MethodGuardConfig<M>,
  ): Promise<boolean | "changed"> {
    if (!config.isBlocked()) return true;

    const blocked = config.selected();
    const available = await config.loadAvailable();
    if (seenWrite !== newestWrite()) return "changed";
    const candidates = available.filter((method) => method.id !== blocked?.id);
    const defaultId = config.defaultId();
    const target =
      candidates.find((method) => method.id === defaultId) ?? candidates[0];

    if (!target) return false;

    await config.select(target.id, blocked);
    await refreshCart();
    if (config.isBlocked()) return false;

    return true;
  }

  // Calls are serialized: the guard performs side effects (cart refresh,
  // method switch), so overlapping runs (e.g. the mount-time check
  // plus a quick click on the order button) must not race each other.
  // A call made while another one is in flight waits for it and then
  // re-checks the latest cart state.
  let queue: Promise<unknown> = Promise.resolve();

  function run(task: () => Promise<boolean | "changed">): Promise<boolean> {
    const execute = async () => {
      isResolving.value = true;
      try {
        for (;;) {
          await loadCart();
          const result = await task();
          if (result !== "changed") return result;
          await newestWrite();
        }
      } finally {
        isResolving.value = false;
      }
    };
    const result = queue.then(execute, execute);
    queue = result.catch(() => {});
    return result;
  }

  /**
   * Refreshes the cart and tells whether the selected shipping method is
   * available. Never switches it (see above).
   */
  function ensureAvailableShippingMethod(): Promise<boolean> {
    return run(async () => !isShippingMethodBlocked.value);
  }

  /**
   * Refreshes the cart and, if the selected payment method is blocked,
   * switches to an available one.
   */
  function ensureAvailablePaymentMethod(): Promise<boolean> {
    return run(() => resolve(paymentConfig(loadPaymentMethods)));
  }

  /**
   * Refreshes the cart and resolves a blocked payment method. A blocked
   * shipping method stays as it is; payment rules may depend on the
   * shipping method, so payment is then left untouched as well.
   *
   * @param load the payment methods to choose from, by default asked anew
   * @returns `true` when both methods are available afterwards.
   */
  function ensureAvailableCheckoutMethods(
    load = loadPaymentMethods,
  ): Promise<boolean> {
    return run(async () => {
      if (isShippingMethodBlocked.value) return false;
      return resolve(paymentConfig(load));
    });
  }

  return {
    isShippingMethodBlocked,
    isPaymentMethodBlocked,
    isResolving,
    ensureAvailableShippingMethod,
    ensureAvailablePaymentMethod,
    ensureAvailableCheckoutMethods,
  };
}
