// the newest change somebody loads for; browser only
let followed = 0;

/**
 * Loads the cart (total, delivery costs, blocked methods) and the payment
 * methods again when something the backend's rules look at was saved: an
 * address, or a shipping method changed elsewhere, e.g. in another tab (a
 * pick on the page does it itself, `useMethodChoice`). The order card and
 * the shipping section both call it, since a shop can replace either with a
 * component of its own; each change is loaded once.
 */
export function useRulesFollower() {
  const { rulesChange, followRules, isSaving } = useCheckoutMethods();
  const { ensureAvailableCheckoutMethods } = useCheckoutMethodGuard();

  /** A payment method that is ruled out is replaced by an allowed one. */
  const loadRuled = () =>
    Promise.all([ensureAvailableCheckoutMethods(followRules), followRules()]);

  const { run } = useRetriedLoad(loadRuled);
  watch(rulesChange, (change) => {
    if (change === followed || isSaving("shippingMethodId")) return;
    followed = change;
    void run();
  });

  return { loadRuled };
}
