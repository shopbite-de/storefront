<script setup lang="ts">
import { shopLocale } from "#shopbite-locale";
import type { Reservation } from "../../../shared/domain";

/**
 * Where a reservation stands (#714). The live region holds the state alone;
 * the words of every state keep their room, so an answer that comes while
 * the guest looks at it moves nothing.
 */
const props = defineProps<{
  reservation: Reservation | null;
  /** Its id while this device keeps it: an end is told once. */
  kept?: string | null;
}>();
const { t } = useI18n();
const { inTheNightTo, visitDay, tableName, orCall } = useReservationWords();

const STATES = {
  requested: "neutral",
  confirmed: "open",
  declined: "closed",
  expired: "closed",
  cancelled: "closed",
  over: "neutral",
} as const satisfies Record<Reservation["state"], string>;

const vTelling = useTelling();
/** Told when these words were in view, not the card above them. */
const ended = computed(() => {
  const { state = "" } = props.reservation ?? {};
  const isEnded = ["declined", "cancelled", "over"].includes(state);
  return (isEnded && props.kept) || undefined;
});

const words = (moment: string, day: string, timeZone: string) =>
  t("reservation.shared.at", {
    day: longDay(day, shopLocale.language),
    time: clockOf(moment, timeZone),
  });
const table = computed(() => {
  const [first] = props.reservation?.tables ?? [];
  if (!first) return null;
  return tableName(
    props
      .reservation!.tables.filter(({ room }) => room === first.room)
      .map(({ name }) => name)
      .join(" + "),
    first.room,
  );
});
/** After a "no" the telephone is the way that is left. */
const CALL = { declined: "mayCall", expired: "pleaseCall" } as const;
function wordsOf(state: Reservation["state"]) {
  const text = t(`reservation.status.${state}.text`);
  return state === "declined" || state === "expired"
    ? orCall(text, CALL[state])
    : text;
}
const answerBy = computed(() => {
  const { answerBy: until, startsAt, timeZone, day } = props.reservation ?? {};
  if (!until || !timeZone || !startsAt) return null;
  // asked while closed, for a visit soon after the opening
  if (Date.parse(until) >= Date.parse(startsAt)) {
    return t("reservation.status.answerBefore");
  }
  const at = new Date(until);
  const { date, minutes } = restaurantNow(at, timeZone);
  const isToday = date === restaurantNow(shopNow(), timeZone).date;
  if (!isToday && partOfDayAt(minutes) === "night") {
    return t("reservation.status.answerByNight", {
      time: clockOf(until, timeZone),
      night: inTheNightTo(date),
    });
  }
  return t("reservation.status.answerBy", {
    when: isToday
      ? t("reservation.shared.time", { time: clockOf(until, timeZone) })
      : words(until, date ?? day, timeZone),
  });
});
</script>

<template>
  <section
    :aria-label="$t('reservation.status.title')"
    :aria-busy="!reservation || undefined"
    class="flex flex-col gap-5 rounded-sb-card border border-sb-line bg-sb-surface p-6"
  >
    <div class="flex flex-col gap-1">
      <!-- three lines, also while it loads -->
      <p class="font-display text-2xl leading-tight">
        {{
          reservation
            ? $t("reservation.shared.time", {
                time: clockOf(reservation.startsAt, reservation.timeZone),
              })
            : $t("reservation.status.loading")
        }}
      </p>
      <p class="font-semibold">
        {{
          reservation
            ? visitDay(
                reservation.startsAt,
                reservation.day,
                reservation.timeZone,
              )
            : $t("reservation.status.loadingText")
        }}
      </p>
      <p class="min-h-[1lh] text-sb-ink-muted">
        <template v-if="reservation"
          >{{ $t("reservation.shared.people", reservation.people)
          }}<template v-if="table"> · {{ table }}</template></template
        >
      </p>
    </div>
    <div class="grid grid-cols-[minmax(0,1fr)] border-t border-sb-line pt-5">
      <div role="status" aria-atomic="true" class="col-start-1 row-start-1">
        <div
          v-if="reservation"
          v-telling="ended"
          class="flex flex-col items-start gap-2"
        >
          <SbStatusPill :tone="STATES[reservation.state]">{{
            $t(`reservation.status.${reservation.state}.title`)
          }}</SbStatusPill>
          <p>{{ wordsOf(reservation.state) }}</p>
        </div>
      </div>
      <div
        v-for="(_, state) in STATES"
        :key="state"
        aria-hidden="true"
        class="invisible col-start-1 row-start-1 flex flex-col items-start gap-2"
      >
        <SbStatusPill>{{
          $t(`reservation.status.${state}.title`)
        }}</SbStatusPill>
        <p>{{ wordsOf(state) }}</p>
      </div>
    </div>
    <!-- its room stays when the answer is there -->
    <p :class="['text-sm text-sb-ink-muted', !answerBy && 'invisible']">
      {{ answerBy ?? $t("reservation.status.answerBy", { when: "" }) }}
    </p>
  </section>
</template>
