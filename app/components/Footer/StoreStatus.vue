<script setup lang="ts">
// Open/closed line above the opening hours. Replaces the status toasts,
// whose focus proxies Lighthouse flagged on every page (#275). Rendered on
// the client only, see useStoreStatusLabel.
const { state, label } = useStoreStatusLabel("footer");
</script>

<template>
  <ClientOnly>
    <p v-if="label" role="status" class="flex items-center gap-2 text-sm">
      <span
        class="size-2 shrink-0 rounded-full"
        :class="state === 'open' ? 'bg-sb-primary' : 'bg-sb-danger'"
        aria-hidden="true"
      />
      <span class="text-sb-ink">{{ label }}</span>
    </p>
    <template #fallback>
      <p class="h-5" aria-hidden="true" />
    </template>
  </ClientOnly>
</template>
