import type { CartMessage } from "../../shared/domain";

/**
 * What a message of `useCartChanges` says to the guest. `isHere`: at the
 * dish itself, where fewer words will do.
 */
export function useCartChangeText() {
  const { t } = useI18n();
  return (
    { code, subjectName, extraName, quantity }: CartMessage,
    isHere = false,
  ) => {
    const dish = subjectName ?? "";
    if (code === "quantity_adjusted") {
      return t(
        isHere
          ? "order.cartChanges.quantityHere"
          : "order.cartChanges.quantity",
        { dish, quantity: quantity ?? 0 },
      );
    }
    if (extraName) {
      return t(
        isHere ? "order.cartChanges.extraHere" : "order.cartChanges.extra",
        { extra: extraName, dish },
      );
    }
    return t(isHere ? "order.cartChanges.dishHere" : "order.cartChanges.dish", {
      dish,
    });
  };
}
