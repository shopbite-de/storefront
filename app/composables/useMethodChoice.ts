import type { CheckoutSelection, Id } from "../../shared/domain";

/**
 * The guest's choice of a shipping or payment method (checkout, menu): it
 * shows the newest pick at once and the saved method when saving it
 * failed (`failed`, shown by `CheckoutMethodNotSaved`). `afterwards` runs
 * once the newest pick has its answer, saved or not: a save without an
 * answer may have changed the cart all the same. When it fails it is tried
 * again, then with `reselect` (a click on the method shown): the cart may
 * still block the method picked before.
 */
export function useMethodChoice(
  field: keyof CheckoutSelection,
  afterwards?: () => Promise<unknown>,
) {
  const {
    shown,
    isSaving,
    arePaymentMethodsMissing,
    selectShippingMethod,
    selectPaymentMethod,
  } = useCheckoutMethods();
  const save =
    field === "shippingMethodId" ? selectShippingMethod : selectPaymentMethod;
  // the pick that was not saved
  const failedPick = ref<Id>();
  // it was saved after all, only later
  watch(
    () => shown.value[field],
    (id) => {
      if (id === failedPick.value) failedPick.value = undefined;
    },
  );

  // a newer pick ends the tries for the one before
  const { run, cancel, hasFailed } = useRetriedLoad(async () => afterwards?.());
  // also after a load for something else, e.g. an address
  const { isUnsure } = useCartData();

  async function choose(id: Id) {
    if (id === shown.value[field]) return;
    cancel();
    failedPick.value = undefined;
    try {
      await save(id);
    } catch (error) {
      console.error("[checkout][method]", domainErrorCode(error) ?? error);
      // the guest has picked another one since: only that one counts
      if (!isSaving(field)) failedPick.value = id;
    }
    if (!isSaving(field)) await run();
  }

  /** The shown method was clicked: asks again only after a failure. */
  function reselect() {
    const isListMissing =
      field === "shippingMethodId" && arePaymentMethodsMissing.value;
    if (hasFailed() || isUnsure.value || isListMissing) void run();
  }

  const chosen = computed({
    get: () => shown.value[field] ?? undefined,
    set: (id: Id | undefined) => {
      if (id) void choose(id);
    },
  });

  return {
    chosen,
    failed: computed(() => !!failedPick.value),
    reselect,
  };
}
