import type { CartMessage } from "../../shared/domain";

/** What a message of `useCartChanges` says to the guest. */
export function useCartChangeText() {
  const { t } = useI18n();
  return ({ code, subjectName, extraName, quantity }: CartMessage) => {
    const dish = subjectName ?? "";
    if (code === "quantity_adjusted") {
      return t("order.cartChanges.quantity", { dish, quantity: quantity ?? 0 });
    }
    return extraName
      ? t("order.cartChanges.extra", { extra: extraName, dish })
      : t("order.cartChanges.dish", { dish });
  };
}
