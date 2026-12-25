<script setup lang="ts">
/**
 * Instead of the empty message while the first load of the cart is on its
 * way (`useCartData().isLoading`). The text comes late: a fast answer does
 * not flash it, and a status region that is there before its text is read
 * out, once.
 */
const SHOWN_AFTER_MS = 300;

const isShown = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;
onMounted(() => {
  timer = setTimeout(() => {
    isShown.value = true;
  }, SHOWN_AFTER_MS);
});
onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
  <!-- as high as the empty message with its button -->
  <div class="min-h-24 py-2">
    <p role="status" class="text-sb-ink-muted">
      {{ isShown ? $t("order.quickView.loading") : "" }}
    </p>
  </div>
</template>
