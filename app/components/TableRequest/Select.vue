<script setup lang="ts">
/** The browser's own picker with its label above (day and time, #714). */
defineProps<{
  label: string;
  options: readonly { value: string; label: string; disabled?: boolean }[];
}>();
const model = defineModel<string>({ required: true });
</script>

<template>
  <SbField v-slot="{ id }" :label="label">
    <div class="relative">
      <select
        :id="id"
        v-model="model"
        class="min-h-[50px] w-full appearance-none rounded-sb-control border-[1.5px] border-sb-control bg-sb-surface ps-3.5 pe-9 text-base font-semibold text-ellipsis text-sb-ink focus-visible:outline-3 focus-visible:outline-offset-1 focus-visible:outline-sb-focus"
      >
        <option
          v-for="option in options"
          :key="option.value"
          :value="option.value"
          :disabled="option.disabled"
        >
          {{ option.label }}
        </option>
      </select>
      <span
        class="pointer-events-none absolute inset-y-0 end-2.5 flex items-center text-sb-ink-muted"
      >
        <SbIcon name="chevron-down" />
      </span>
    </div>
  </SbField>
</template>
