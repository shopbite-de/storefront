<script setup lang="ts">
// Open/closed line above the opening hours. Replaces the status toasts,
// whose focus proxies Lighthouse flagged on every page (#275). Unknown on
// the server and during hydration, see useStoreStatus.
//
// Every text has two lines, with the break in the message: the long ones
// need the second on a phone, and a change would move the page (#741). The
// room is the same before the status is known, and for a shop's own text of
// one line.
const { state, label } = useStoreStatusLabel("footer");
</script>

<template>
  <p
    v-if="label"
    role="status"
    class="flex min-h-[calc(2em*var(--text-sm--line-height))] items-start gap-2 text-sm"
  >
    <span
      class="mt-[0.45em] size-2 shrink-0 rounded-full"
      :class="state === 'open' ? 'bg-sb-primary' : 'bg-sb-danger'"
      aria-hidden="true"
    />
    <span class="whitespace-pre-line text-sb-ink">{{ label }}</span>
  </p>
  <p
    v-else
    class="min-h-[calc(2em*var(--text-sm--line-height))] text-sm"
    aria-hidden="true"
  />
</template>
