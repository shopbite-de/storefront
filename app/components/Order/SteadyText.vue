<script setup lang="ts">
/**
 * A text that changes while the guest looks at it (the order's state,
 * #647) and leaves everything below where it is: the `reserve` slot holds
 * the other texts it may become, laid over it unseen, so the box is as
 * high as the longest of them on every screen and in every language.
 */
withDefaults(defineProps<{ tag?: string }>(), { tag: "p" });
</script>

<template>
  <component :is="tag" class="grid grid-cols-[minmax(0,1fr)]">
    <span class="col-start-1 row-start-1"><slot /></span>
    <span
      v-if="$slots.reserve"
      aria-hidden="true"
      class="invisible col-start-1 row-start-1"
      ><slot name="reserve"
    /></span>
  </component>
</template>
