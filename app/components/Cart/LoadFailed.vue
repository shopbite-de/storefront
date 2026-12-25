<script setup lang="ts">
/**
 * Instead of the empty message when the cart could not be loaded
 * (`useCartData().hasFailed`): says so and loads it again on a press. The
 * focused button goes away with it once the cart is there: `leave` asks the
 * parent to take the focus, or it would be lost.
 */
const emit = defineEmits<{ leave: [] }>();
const { refresh } = useCartData();
const isLoading = ref(false);
const attempts = ref(0);

async function retry() {
  isLoading.value = true;
  try {
    await refresh();
  } catch (error) {
    console.error("[cart] refresh", error);
  } finally {
    attempts.value++;
    isLoading.value = false;
  }
}

const box = useTemplateRef<HTMLElement>("box");
onBeforeUnmount(() => {
  if (box.value?.contains(document.activeElement)) emit("leave");
});
</script>

<template>
  <div
    ref="box"
    class="flex flex-col items-start gap-3 rounded-sb-control border-[1.5px] border-sb-danger p-4 text-sm"
  >
    <!-- a new element after each attempt, so a screen reader reads it again -->
    <p :key="attempts" role="alert">
      <strong class="block">{{ $t("order.cartLoadFailed.title") }}</strong>
      {{ $t("order.cartLoadFailed.description") }}
    </p>
    <SbButton variant="secondary" :loading="isLoading" @click="retry">{{
      $t("order.deliveryTime.retry")
    }}</SbButton>
  </div>
</template>
