/**
 * Fulfillment (delivery or pickup) and lead time of the shipping method
 * selected in the checkout (shopbite#6), from the shop's shipping methods.
 * Switching the method updates both. Before they are loaded it is a
 * delivery without a lead time.
 */
export function useShippingLeadTime() {
  const { selection, shown } = useCheckoutMethods();
  const { shippingMethods, leadTimeFor } = useShippingMethods();

  const current = computed(() =>
    leadTimeFor(selection.value?.shippingMethodId),
  );

  return {
    fulfillment: computed(() => current.value.fulfillment),
    /** Of the method the guest sees picked, also before that is saved. */
    shownFulfillment: computed(
      () => leadTimeFor(shown.value.shippingMethodId).fulfillment,
    ),
    leadTime: computed(() => current.value.minutes),
    /** What orders for later days (#694) go by: also a whole day. */
    kitchenTime: computed(() =>
      kitchenMinutes(shippingMethods.value, selection.value?.shippingMethodId),
    ),
    /** Whether the method is known: its lead time may still be `null`. */
    isMethodKnown: computed(() =>
      Boolean(shippingMethods.value && selection.value?.shippingMethodId),
    ),
  };
}
