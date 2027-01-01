/**
 * Fulfillment (delivery or pickup) and lead time of the shipping method
 * selected in the checkout (shopbite#6), from the shop's shipping methods.
 * Switching the method updates both. Before they are loaded it is a
 * delivery without a lead time.
 *
 * The checkout is shown once the cart is there, and the cart names the saved
 * method too: until the selection has answered, or when it never does, that
 * one counts, so the time choice does not begin with a wrong lead time (#745).
 * `methodId` asks for that method instead.
 */
export function useShippingLeadTime(methodId?: string) {
  const { selection, shown } = useCheckoutMethods();
  const { shippingMethods, leadTimeFor } = useShippingMethods();
  const { cart } = useCartData();

  const savedId = computed(
    () =>
      methodId ??
      (selection.value ?? cart.value)?.shippingMethodId ??
      undefined,
  );
  const current = computed(() => leadTimeFor(savedId.value));

  return {
    fulfillment: computed(() => current.value.fulfillment),
    /** Of the method the guest sees picked, also before that is saved. */
    shownFulfillment: computed(
      () =>
        leadTimeFor(shown.value.shippingMethodId ?? savedId.value).fulfillment,
    ),
    leadTime: computed(() => current.value.minutes),
    /** What orders for later days (#694) go by: also a whole day. */
    kitchenTime: computed(() =>
      kitchenMinutes(shippingMethods.value, savedId.value),
    ),
    /** Whether the method is known: its lead time may still be `null`. */
    isMethodKnown: computed(() =>
      Boolean(shippingMethods.value && savedId.value),
    ),
  };
}
