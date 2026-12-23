<script setup lang="ts">
/**
 * Delivery or pickup above the menu and in the cart panel (#443). Loads
 * the shipping methods on mount (client only: they depend on the session)
 * and renders nothing when there is no choice.
 */
const { options, selectable, selectedId, failed, load } = useOrderMode();
const { acceptsOrders } = useShopConfig();

onMounted(load);
</script>

<template>
  <div
    v-if="acceptsOrders && selectable && selectedId"
    class="flex flex-col gap-3"
  >
    <SbSegmentedControl
      v-model="selectedId"
      :label="$t('order.orderMode.label')"
      :options="options"
    />
    <CheckoutMethodNotSaved :failed="failed" />
  </div>
</template>
