<script setup lang="ts">
import type { CartMessage } from "../../../shared/domain";

/**
 * In the place of a dish that sold out (#660), about as high as its row, so
 * nothing below moves. `Cart/Changes.vue` reads it out.
 */
defineProps<{ change: CartMessage }>();
const emit = defineEmits<{ read: [press: MouseEvent] }>();
const textOf = useCartChangeText();
const textId = useId();
</script>

<template>
  <div class="flex border-b border-sb-line py-1 font-body text-sb-ink">
    <div
      class="flex flex-1 items-center gap-2 rounded-sb-control bg-sb-primary-tint px-3 py-2 text-sm leading-snug"
    >
      <p :id="textId" class="min-w-0 flex-1 break-words">
        {{ textOf(change, true) }}
      </p>
      <SbButton
        data-reads-change
        class="scroll-my-[5px]"
        variant="secondary"
        :aria-describedby="textId"
        @click="emit('read', $event)"
        >{{ $t("order.cartChanges.read") }}</SbButton
      >
    </div>
  </div>
</template>
