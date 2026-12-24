<script setup lang="ts">
/**
 * The payment method of the order and, when the checkout replaced a blocked
 * one, the old and the new method, until the guest picks one. In the order
 * card (`announce`) and below the shipping methods, since the payment
 * section can be out of sight. The box has room for two long names on a
 * phone from the start, so nothing jumps.
 */
defineProps<{ announce?: boolean }>();

const { selectedPaymentMethod, paymentReplacement } = useCheckoutMethods();
const { t } = useI18n();

const replaced = computed(() => {
  const now = selectedPaymentMethod.value?.name;
  if (!paymentReplacement.value || !now) return "";
  const { before } = paymentReplacement.value;
  return before
    ? t("order.paymentAndDelivery.replaced", { now, before })
    : t("order.paymentAndDelivery.replacedUnknown", { now });
});
</script>

<template>
  <div
    class="flex min-h-20 items-center rounded-sb-control px-3 py-2 text-[14px] leading-5 text-sb-ink sm:min-h-16"
    :class="replaced ? 'bg-sb-primary-tint font-semibold' : 'bg-sb-muted'"
  >
    <!-- there before its text, or a screen reader stays silent -->
    <p :role="announce ? 'status' : undefined">{{ replaced }}</p>
    <p v-if="!replaced">
      {{
        $t("order.paymentAndDelivery.current", {
          method: selectedPaymentMethod?.name ?? "…",
        })
      }}
    </p>
  </div>
</template>
