import type { CheckoutSelection, Id } from "../../shared/domain";

/**
 * The guest's choice of a shipping or payment method (checkout, menu): it
 * shows the newest pick at once and the saved method when saving it
 * failed (`failed`, shown by `CheckoutMethodNotSaved`). `afterwards` runs
 * once the newest pick has its answer, saved or not: a save without an
 * answer may have changed the cart all the same.
 */
export function useMethodChoice(
  field: keyof CheckoutSelection,
  afterwards?: () => Promise<unknown>,
) {
  const { shown, isSaving, selectShippingMethod, selectPaymentMethod } =
    useCheckoutMethods();
  const save =
    field === "shippingMethodId" ? selectShippingMethod : selectPaymentMethod;
  const failed = ref(false);

  async function choose(id: Id) {
    if (id === shown.value[field]) return;
    failed.value = false;
    try {
      await save(id);
    } catch (error) {
      console.error("[checkout][method]", domainErrorCode(error) ?? error);
      // the guest has picked another one since: only that one counts
      if (!isSaving(field)) failed.value = true;
    }
    if (isSaving(field)) return;
    try {
      await afterwards?.();
    } catch (error) {
      console.error("[checkout][method] cart", error);
    }
  }

  const chosen = computed({
    get: () => shown.value[field] ?? undefined,
    set: (id: Id | undefined) => {
      if (id) void choose(id);
    },
  });

  return { chosen, failed };
}
