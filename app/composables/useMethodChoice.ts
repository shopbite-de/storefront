import type { CheckoutSelection, Id } from "../../shared/domain";

/** The waits before `afterwards` is tried again: three times, no more. */
const RETRY_AFTER_MS = [1_000, 3_000, 10_000];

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
  const { shown, isSaving, selectShippingMethod, selectPaymentMethod } =
    useCheckoutMethods();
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

  // the newest run of `afterwards`: a newer pick or leaving the page ends it
  let run = 0;
  let isOutdated = false;
  onScopeDispose(() => run++);

  async function runAfterwards() {
    const current = ++run;
    isOutdated = false;
    for (const wait of [0, ...RETRY_AFTER_MS]) {
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
      if (current !== run) return;
      try {
        await afterwards?.();
        if (current === run) isOutdated = false;
        return;
      } catch (error) {
        console.error("[checkout][method] cart", error);
        if (current === run) isOutdated = true;
      }
    }
  }

  async function choose(id: Id) {
    if (id === shown.value[field]) return;
    run++;
    failedPick.value = undefined;
    try {
      await save(id);
    } catch (error) {
      console.error("[checkout][method]", domainErrorCode(error) ?? error);
      // the guest has picked another one since: only that one counts
      if (!isSaving(field)) failedPick.value = id;
    }
    if (!isSaving(field)) await runAfterwards();
  }

  /** The shown method was clicked: asks again only after a failure. */
  function reselect() {
    if (isOutdated) void runAfterwards();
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
    /** Runs `afterwards` for a change made elsewhere, e.g. in another tab. */
    follow: runAfterwards,
  };
}
