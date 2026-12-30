<script setup lang="ts">
import type {
  TableOption,
  TableOptions,
  TableWish,
} from "../../../shared/domain";

/** The second step (#714): at most four times near the wished one. */
const props = defineProps<{
  answer: TableOptions;
  asked: TableWish | null;
  /** The table chosen before was taken meanwhile. */
  isGone: boolean;
}>();
const emit = defineEmits<{ choose: [option: TableOption]; back: [] }>();

const REASON = {
  free: null,
  taken: "reservation.options.taken",
  too_soon: "reservation.options.tooSoon",
  too_far: "reservation.options.tooFar",
  holiday: "reservation.options.holiday",
  closed: "reservation.options.closed",
  between: "reservation.options.between",
} as const;
const { visitDay, tableName } = useReservationWords();
const reason = computed(
  () => props.answer.wished && REASON[props.answer.wished],
);
const options = computed(() =>
  // the backend's best comes first; a guest reads times by the clock
  [...props.answer.options]
    .sort((one, other) => Date.parse(one.startsAt) - Date.parse(other.startsAt))
    .map((option) => ({
      option,
      time: clockOf(option.startsAt, props.answer.timeZone),
      day: visitDay(option.startsAt, option.day, props.answer.timeZone),
      table: tableName(option.table.name, option.room.name),
    })),
);
</script>

<template>
  <div class="flex flex-col gap-4">
    <p v-if="isGone" role="alert" class="font-semibold">
      {{ $t("reservation.options.gone") }}
    </p>
    <p v-else-if="reason && asked">{{ $t(reason, { time: asked.time }) }}</p>
    <ul class="flex flex-col gap-3">
      <li
        v-for="{ option, time, day, table } in options"
        :key="option.startsAt"
      >
        <button
          type="button"
          class="flex min-h-18 w-full items-center justify-between gap-4 rounded-sb-control border-[1.5px] border-sb-control bg-sb-surface px-5 py-3 text-left transition-colors hover:bg-sb-muted focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-sb-focus"
          @click="emit('choose', option)"
        >
          <span class="flex min-w-0 flex-col">
            <span class="text-xl font-bold tabular-nums">{{
              $t("reservation.shared.time", { time })
            }}</span>
            <span class="text-sm text-sb-ink-muted">{{ day }}</span>
            <span class="text-sm text-sb-ink-muted">{{ table }}</span>
          </span>
          <SbIcon name="chevron-right" class="shrink-0" />
        </button>
      </li>
    </ul>
    <SbButton variant="ghost" block @click="emit('back')">{{
      $t("reservation.options.other")
    }}</SbButton>
  </div>
</template>
