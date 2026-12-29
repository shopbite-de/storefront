<script setup lang="ts">
/**
 * The day of an order (#694), with the browser's own picker: up to fifteen
 * days are a long list of cards on a phone. It has no value while a day has
 * to be chosen.
 */
defineProps<{
  options: readonly { value: string; label: string }[];
  hint: string;
}>();
const model = defineModel<string>({ required: true });
</script>

<template>
  <SbField
    id="delivery-day"
    v-slot="{ id, describedBy }"
    :label="$t('order.deliveryTime.day.legend')"
    :hint="hint"
  >
    <div class="relative">
      <select
        :id="id"
        v-model="model"
        :aria-describedby="describedBy"
        class="min-h-[50px] w-full appearance-none rounded-sb-control border-[1.5px] border-sb-control bg-sb-surface ps-3.5 pe-10 text-base font-semibold text-ellipsis text-sb-ink focus-visible:outline-3 focus-visible:outline-offset-1 focus-visible:outline-sb-focus"
      >
        <option value="" disabled :hidden="!!model">
          {{ $t("order.deliveryTime.day.choose") }}
        </option>
        <option
          v-for="option in options"
          :key="option.value"
          :value="option.value"
        >
          {{ option.label }}
        </option>
      </select>
      <span
        class="pointer-events-none absolute inset-y-0 end-3 flex items-center text-sb-ink-muted"
      >
        <SbIcon name="chevron-down" />
      </span>
    </div>
  </SbField>
</template>
