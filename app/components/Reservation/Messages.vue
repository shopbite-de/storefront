<script setup lang="ts">
import type { Reservation } from "../../../shared/domain";

/**
 * "Benachrichtigen Sie mich" (#748): a switch for messages to this device
 * about the table, and what they are. `ReservationStatus` keeps its room, so
 * nothing around it moves. Where messages cannot come there is a sentence and
 * no switch.
 */
const props = defineProps<{
  status: ReturnType<typeof useReservation>;
  reservation: Reservation | null;
  /** The restaurant's clock. */
  now: Date;
}>();

const { t } = useI18n();
const offer = computed(() => props.status.messages.value);
const { state, isBusy, hasFailed, press } = useTableMessages(
  props.status.tableRef,
  offer,
  props.status.opening,
  ({ state: now, startsAt }) => {
    const shown = props.reservation;
    // also when the device keeps the table from now on
    if (
      now !== shown?.state ||
      startsAt !== shown.startsAt ||
      !props.status.keptId.value
    ) {
      void props.status.reload();
    }
  },
);

const HOUR_MS = 3_600_000;
const what = computed(() => {
  const { state: stands, startsAt = "" } = props.reservation ?? {};
  const hours = (Date.parse(startsAt) - props.now.getTime()) / HOUR_MS;
  const left = hours > 24 ? "both" : hours > 2 ? "one" : "none";
  const answer = stands === "confirmed" ? "confirmed" : "requested";
  return t(`reservation.messages.${answer}.${left}`);
});
const isSwitch = computed(() => state.value === "off" || state.value === "on");
const instead = computed(() => {
  if (isSwitch.value || state.value === "unknown") return [];
  const sentence = t(`reservation.messages.${state.value}`);
  if (!offer.value?.calendar || state.value === "blocked") return [sentence];
  const isConfirmed = props.reservation?.state === "confirmed";
  return [
    sentence,
    t(
      isConfirmed
        ? "reservation.messages.calendar"
        : "reservation.messages.calendarLater",
    ),
  ];
});

const button = useTemplateRef<HTMLButtonElement>("button");
const sentence = useTemplateRef<HTMLElement>("sentence");
// the browser's "no" takes the switch away, and the focus goes to the reason
watch(
  isSwitch,
  async (is) => {
    if (is || document.activeElement !== button.value) return;
    await nextTick();
    sentence.value?.focus();
  },
  { flush: "pre" },
);
function onPress() {
  // no `disabled`: the focus stays
  if (!isBusy.value) void press();
}
const id = useId();
</script>

<template>
  <div v-if="offer && (isSwitch || state === 'unknown')" class="flex flex-col">
    <!-- From the server already, and the text below stays the same element:
         else it would be the page's largest paint after all its scripts. The
         switch itself comes once the browser is known. -->
    <p
      v-if="!isSwitch"
      class="flex min-h-11 items-center py-2 pr-16 font-semibold"
    >
      {{ $t("reservation.messages.name") }}
    </p>
    <button
      v-else
      ref="button"
      type="button"
      role="switch"
      :aria-checked="state === 'on'"
      :aria-disabled="isBusy || undefined"
      :aria-busy="isBusy || undefined"
      :aria-describedby="id"
      class="flex min-h-11 w-full items-center justify-between gap-4 rounded-sb-control py-2 text-left font-semibold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-sb-focus"
      @click="onPress"
    >
      <span class="min-w-0">{{ $t("reservation.messages.name") }}</span>
      <span
        aria-hidden="true"
        :class="[
          'flex h-7 w-12 shrink-0 items-center rounded-full border-[1.5px] p-0.5 transition-colors motion-reduce:transition-none',
          state === 'on'
            ? 'justify-end border-sb-primary bg-sb-primary text-sb-on-primary'
            : 'justify-start border-sb-control bg-sb-surface text-sb-control',
          isBusy && 'opacity-60',
        ]"
      >
        <span class="size-5 rounded-full bg-current" />
      </span>
    </button>
    <p :id="id" class="text-sm text-sb-ink-muted">
      <template v-if="!hasFailed">{{ what }}</template>
    </p>
    <p v-if="hasFailed" role="alert" class="text-sm font-semibold">
      {{ $t("reservation.messages.failed") }}
    </p>
  </div>
  <div
    v-else-if="offer && instead.length"
    ref="sentence"
    tabindex="-1"
    class="self-center text-sm text-sb-ink-muted focus:outline-none"
  >
    <p v-for="text in instead" :key="text">{{ text }}</p>
  </div>
</template>
