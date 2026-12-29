<script setup lang="ts">
/**
 * A text that changes while the guest looks at it (the order's state,
 * #647) and leaves everything below where it is: the `reserve` slot holds
 * the other texts it may become, laid over it unseen, so the box is as
 * high as the longest of them on every screen and in every language.
 * Several plain texts go into `texts`.
 */
withDefaults(defineProps<{ tag?: string; texts?: readonly string[] }>(), {
  tag: "p",
  texts: () => [],
});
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
    <span
      v-for="(text, index) in texts"
      :key="index"
      aria-hidden="true"
      class="invisible col-start-1 row-start-1"
      >{{ text }}</span
    >
  </component>
</template>
