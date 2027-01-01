<script setup lang="ts">
/**
 * The unseen room of the cards for `count` openings (#694): while the hours
 * load, and after one of them has ended (#745). It lies in the first cell of a
 * grid, under what stands there.
 */
const props = defineProps<{ count: number }>();
const { t } = useI18n();

const options = computed(() =>
  Array.from({ length: props.count }, (_, index) => ({
    value: String(index),
    label: t("order.deliveryTime.day.afternoon"),
    description: t("order.deliveryTime.opening.range", {
      from: "00:00",
      to: "00:00",
    }),
  })),
);
</script>

<template>
  <SbChoiceGroup
    aria-hidden="true"
    inert
    model-value="0"
    class="invisible col-start-1 row-start-1"
    variant="cards"
    :legend="$t('order.deliveryTime.opening.legend')"
    :options="options"
  />
</template>
