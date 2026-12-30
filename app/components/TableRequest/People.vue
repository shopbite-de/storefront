<script setup lang="ts">
import { RadioGroupItem, RadioGroupRoot } from "reka-ui";

/**
 * How many people come (#714): one tap each. A restaurant that takes larger
 * groups gets the browser's picker for them in the last place.
 */
const props = defineProps<{ largest: number }>();
const model = defineModel<number>({ required: true });

const SHOWN = 10;
const buttons = computed(() =>
  props.largest > SHOWN ? SHOWN - 1 : Math.max(1, props.largest),
);
const more = computed(() =>
  props.largest > SHOWN
    ? Array.from(
        { length: props.largest - buttons.value },
        (_, index) => buttons.value + index + 1,
      )
    : [],
);
const chosen = computed({
  get: () => String(model.value),
  set: (value) => {
    model.value = Number(value);
  },
});
const legendId = useId();
const CELL =
  "min-h-12 w-full rounded-sb-control border-[1.5px] font-body text-lg font-bold transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-sb-focus";
const REST = "border-sb-control bg-sb-surface text-sb-ink hover:bg-sb-muted";
const CHOSEN = "border-sb-primary bg-sb-primary text-sb-on-primary";
</script>

<template>
  <div class="flex flex-col gap-1.5">
    <span :id="legendId" class="text-sm font-bold">{{
      $t("reservation.form.people")
    }}</span>
    <div :class="['grid gap-2', largest === 6 ? 'grid-cols-6' : 'grid-cols-5']">
      <RadioGroupRoot
        v-model="chosen"
        :aria-labelledby="legendId"
        class="contents"
      >
        <RadioGroupItem
          v-for="count in buttons"
          :key="count"
          :value="String(count)"
          :class="[CELL, count === model ? CHOSEN : REST]"
        >
          {{ count }}
        </RadioGroupItem>
      </RadioGroupRoot>
      <select
        v-if="more.length"
        v-model="chosen"
        :aria-label="$t('reservation.form.people')"
        :class="[CELL, 'text-center', model > buttons ? CHOSEN : REST]"
      >
        <option v-if="model <= buttons" :value="chosen" hidden>
          {{ $t("reservation.form.morePeople") }}
        </option>
        <option v-for="count in more" :key="count" :value="String(count)">
          {{ count }}
        </option>
      </select>
    </div>
    <p class="text-[13px] text-sb-ink-muted">
      {{ $t("reservation.form.largerGroup", { people: largest }) }}
    </p>
  </div>
</template>
