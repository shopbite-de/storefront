<script setup lang="ts">
/** Heading of the account pages in the presets (#445). */
defineProps<{ title: string; description?: string }>();

const heading = useTemplateRef<HTMLElement>("heading");
defineExpose({ focus: () => heading.value?.focus() });
</script>

<template>
  <header class="mb-6 flex flex-col gap-2 font-body">
    <p class="text-sm font-bold tracking-wide text-sb-accent uppercase">
      {{ $t("account.shared.customerAccount") }}
    </p>
    <h1
      ref="heading"
      tabindex="-1"
      class="font-display text-3xl leading-tight wrap-break-word min-[360px]:text-4xl text-sb-ink focus:outline-none sm:text-5xl"
    >
      {{ title }}
    </h1>
    <p v-if="description" class="text-sb-ink-muted">{{ description }}</p>
  </header>
</template>
