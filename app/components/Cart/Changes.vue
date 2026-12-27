<script setup lang="ts">
/**
 * What the shop changed in the cart by itself (#660): a dish or an extra
 * that sold out, a quantity it does not sell. Stays until the guest has read
 * it or it no longer applies. `leave`: the button took the focus with it.
 * One that comes while the guest looks at the cart lies over it and pushes
 * nothing away; it takes its own room when the cart is opened the next time.
 */
const emit = defineEmits<{ leave: [] }>();
const { changes, forget } = useCartChanges();
const textOf = useCartChangeText();
const { isLoading } = useCartData();

const floats = ref(false);
// sync: before the first cart itself is there, which it came with
watch(
  () => changes.value.length > 0,
  (tells) => (floats.value = tells && !isLoading.value),
  { flush: "sync" },
);

/** A status region is read out only when its text comes after it. */
const READ_OUT_AFTER_MS = 300;
const round = ref(0);
let timer: ReturnType<typeof setTimeout> | undefined;
onMounted(() => {
  if (!changes.value.length) return;
  // the same text once more, so nothing moves
  timer = setTimeout(() => round.value++, READ_OUT_AFTER_MS);
});
onBeforeUnmount(() => clearTimeout(timer));

function read() {
  forget();
  emit("leave");
}
</script>

<template>
  <!-- out of the flow while it is empty: a cart without news stays as it was;
       floating it has no height, and takes back the gap of its column -->
  <div
    :class="
      !changes.length
        ? 'sr-only'
        : floats
          ? 'sticky top-20 z-10 -mb-5 h-0 sm:top-24'
          : ''
    "
  >
    <div
      :class="
        !!changes.length && [
          'flex flex-col items-start gap-3 rounded-sb-control bg-sb-primary-tint p-4 text-sm text-sb-ink',
          floats && 'border border-sb-line shadow-lg',
        ]
      "
    >
      <div role="status">
        <div v-if="changes.length" :key="round">
          <p class="font-semibold">{{ $t("order.cartChanges.title") }}</p>
          <p
            v-for="change in changes"
            :key="`${change.code}-${change.subjectId}-${change.extraName}`"
            class="mt-1"
          >
            {{ textOf(change) }}
          </p>
        </div>
      </div>
      <SbButton v-if="changes.length" variant="secondary" @click="read">{{
        $t("order.cartChanges.read")
      }}</SbButton>
    </div>
  </div>
</template>
