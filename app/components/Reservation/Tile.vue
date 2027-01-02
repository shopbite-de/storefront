<script setup lang="ts">
/**
 * A tile on the ticket of a table (#759): an icon and one word. `name` is the
 * full one for a screen reader and has that word in it. With `to` it is a
 * link, else a button. `isOn`: marked, and not by the colour alone.
 */
defineProps<{
  icon: "calendar" | "bell" | "link" | "phone" | "check" | "again";
  label: string;
  name?: string;
  to?: string | { name: string };
  isExternal?: boolean;
  isOn?: boolean;
  disabled?: boolean;
}>();
const NuxtLink = resolveComponent("NuxtLink");
const element = useTemplateRef<HTMLElement | { $el: HTMLElement }>("element");
defineExpose({
  focus: () => {
    const { value } = element;
    (value && "$el" in value ? value.$el : value)?.focus();
  },
});
</script>

<template>
  <component
    :is="to ? NuxtLink : 'button'"
    ref="element"
    :to="to"
    :external="isExternal || undefined"
    :type="to ? undefined : 'button'"
    :aria-label="name"
    :aria-disabled="disabled || undefined"
    :class="[
      'relative flex min-h-[4.75rem] w-full min-w-0 flex-col items-center justify-center gap-1.5 rounded-[min(var(--sb-radius-control),16px)] py-3 text-center text-[0.875rem] leading-tight @[18rem]:text-[clamp(0.75rem,4.5cqi,0.875rem)] font-semibold transition-colors motion-reduce:transition-none',
      'focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-sb-focus',
      isOn
        ? 'bg-sb-primary-tint text-sb-primary-tint-text'
        : 'bg-sb-muted text-sb-ink hover:brightness-95',
    ]"
  >
    <span class="relative">
      <ReservationIcon :name="icon" />
      <span
        v-if="isOn"
        class="absolute -top-1.5 -right-2.5 grid size-4 place-items-center rounded-full bg-sb-primary text-sb-primary-text"
      >
        <ReservationIcon name="check" :size="12" />
      </span>
    </span>
    <span class="max-w-full wrap-break-word">{{ label }}</span>
  </component>
</template>
