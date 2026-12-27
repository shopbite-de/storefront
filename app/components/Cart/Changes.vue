<script setup lang="ts">
import type { CartMessage } from "../../../shared/domain";

/**
 * Reads out what the shop changed in the cart by itself (#660), each change
 * once. For screen readers only: the guest sees it at the dish
 * (`CartItem`, `CartGoneDish`).
 */
const props = withDefaults(
  defineProps<{
    /** Says nothing new while this is set, e.g. while an answer may tell it. */
    waits?: boolean;
    /** Told in another way already. */
    except?: readonly CartMessage[];
  }>(),
  { waits: false, except: () => [] },
);

const { changes } = useCartChanges();
const textOf = useCartChangeText();

/** A status region is read out only when its text comes after it. */
const READ_OUT_AFTER_MS = 300;
const isReady = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;
onMounted(() => {
  timer = setTimeout(() => (isReady.value = true), READ_OUT_AFTER_MS);
});
onBeforeUnmount(() => clearTimeout(timer));

const said = shallowRef<readonly CartMessage[]>([]);
watch([changes, isReady, () => props.waits, () => props.except], () => {
  if (!isReady.value) return;
  said.value = changes.value.filter((change) => {
    const isSame = (other: CartMessage) => isSameChange(other, change);
    return (
      said.value.some(isSame) || (!props.waits && !props.except.some(isSame))
    );
  });
});
</script>

<template>
  <!-- not atomic: only what is new is read out -->
  <div role="status" aria-atomic="false" class="sr-only">
    <p v-if="said.length">{{ $t("order.cartChanges.title") }}</p>
    <p
      v-for="change in said"
      :key="`${change.code}-${change.subjectId}-${change.extraName}-${change.quantity}`"
    >
      {{ textOf(change) }}
    </p>
  </div>
</template>
