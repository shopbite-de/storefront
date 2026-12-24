<script setup lang="ts">
/**
 * The payment method of the order and, when the checkout replaced a blocked
 * one, the old and the new method, until the guest picks one. In the order
 * card (`announce`) and below a changed shipping method, since the payment
 * section can be out of sight. The box keeps its height, so nothing jumps.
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
    class="flex h-16 items-center rounded-sb-control px-4 text-sm text-sb-ink"
    :class="replaced ? 'bg-sb-primary-tint font-semibold' : 'bg-sb-muted'"
  >
    <!-- there before its text, or a screen reader stays silent -->
    <p :role="announce ? 'status' : undefined" class="line-clamp-2">
      {{ replaced }}
    </p>
    <p v-if="!replaced && selectedPaymentMethod" class="line-clamp-2">
      {{
        $t("order.paymentAndDelivery.current", {
          method: selectedPaymentMethod.name,
        })
      }}
    </p>
  </div>
</template>
