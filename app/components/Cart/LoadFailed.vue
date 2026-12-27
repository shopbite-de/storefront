<script setup lang="ts">
/**
 * Instead of the empty message when the cart could not be loaded
 * (`useCartData().hasFailed`): says so and loads it again on a press.
 * `leave`: see SbLoadFailed.
 */
const emit = defineEmits<{ leave: [] }>();
const { refresh } = useCartData();
const isLoading = ref(false);

async function retry() {
  isLoading.value = true;
  try {
    await refresh();
  } catch (error) {
    console.error("[cart] refresh", error);
  } finally {
    isLoading.value = false;
  }
}
</script>

<template>
  <SbLoadFailed
    :title="$t('order.cartLoadFailed.title')"
    :text="$t('order.cartLoadFailed.description')"
    :loading="isLoading"
    @retry="retry"
    @leave="emit('leave')"
  />
</template>
