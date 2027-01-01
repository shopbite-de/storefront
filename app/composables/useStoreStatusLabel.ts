/**
 * The store status in words, the one source for the header, the home page
 * and the footer: open, closed, or open while the restaurant takes no
 * online orders (`paused`, #642). Paused only when the configuration says
 * so: without one nobody knows. `null` and an empty label as long as the
 * status is unknown, so also on the server and during hydration
 * (useStoreStatus).
 */
export function useStoreStatusLabel(place: "header" | "hero" | "footer") {
  const { status } = useStoreStatus();
  const { config } = useShopConfig();
  const { t } = useI18n();

  const state = computed<"open" | "paused" | "closed" | null>(() => {
    if (!status.value) return null;
    if (!status.value.open) return "closed";
    return config.value?.acceptsOrders === false ? "paused" : "open";
  });

  const label = computed(() => {
    if (!status.value) return "";
    if (status.value.open) {
      const key = state.value === "paused" ? "paused" : "open";
      return t(`common.storeStatus.${place}.${key}`, {
        time: status.value.closesAt,
      });
    }
    return status.value.nextOpening
      ? t(`common.storeStatus.${place}.opens`, {
          when: status.value.nextOpening,
        })
      : t(
          // no opening in the next 60 days; the footer has two lines (#741)
          place === "footer"
            ? "common.storeStatus.footer.closed"
            : "common.storeStatus.closed",
        );
  });

  return { state, label };
}
