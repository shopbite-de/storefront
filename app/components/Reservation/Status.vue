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
  /** What to say about the guest's calendar (#747). */
  calendar?: Readonly<{
    hasRoom: boolean;
    file: string | null;
    isChanged: boolean;
    isLeft: boolean;
  }>;
  /** What a page with messages about the table needs (#748). */
  status?: ReturnType<typeof useReservation>;
  /** The link to the entry had the focus and is gone. */
  moveFocus?: () => void;
}>();
defineEmits<{ entryAsked: [] }>();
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
// at first the server's moment, if the page is the server's
const { now } = useTableClock(() => {});
/** Until the visit begins, on a page that stays open too. */
const entry = computed(() => {
  const begins = Date.parse(props.reservation?.startsAt ?? "");
  return begins > now.value.getTime() ? props.calendar?.file : null;
});
const ways = useTemplateRef<HTMLElement>("ways");
watch(entry, (link) => {
  if (!link && ways.value?.contains(document.activeElement)) {
    props.moveFocus?.();
  }
});
const answerBy = computed(() => {
  const { answerBy: until, startsAt, timeZone, day } = props.reservation ?? {};
  if (!until || !timeZone || !startsAt) return null;
  // asked while closed, for a visit soon after the opening
  if (Date.parse(until) >= Date.parse(startsAt)) {
    return t("reservation.status.answerBefore");
  }
  const at = new Date(until);
  const { date, minutes } = restaurantNow(at, timeZone);
  const isToday = date === restaurantNow(now.value, timeZone).date;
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
          <!-- two paragraphs: one alone would be larger than what the
               server sends, and so the largest paint, seconds later -->
          <div v-if="entry && calendar?.isChanged" class="text-sm">
            <p>
              <span class="font-semibold">{{
                $t("reservation.calendar.changed")
              }}</span>{{ " " }}{{ $t("reservation.calendar.old") }}
            </p>
            <p>{{ $t("reservation.calendar.again") }}</p>
          </div>
          <p v-else>{{ wordsOf(reservation.state) }}</p>
          <p v-if="calendar?.isLeft" class="text-sm">
            {{ $t("reservation.calendar.left") }}
          </p>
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
      <!-- and of what may have to be said about an entry, from the first
           answer on: it comes while the guest looks at the page -->
      <div
        v-if="calendar?.hasRoom"
        aria-hidden="true"
        class="invisible col-start-1 row-start-1 flex flex-col items-start gap-2"
      >
        <SbStatusPill>{{
          $t("reservation.status.confirmed.title")
        }}</SbStatusPill>
        <div class="text-sm">
          <p>
            <span class="font-semibold">{{
              $t("reservation.calendar.changed")
            }}</span>{{ " " }}{{ $t("reservation.calendar.old") }}
          </p>
          <p>{{ $t("reservation.calendar.again") }}</p>
        </div>
      </div>
    </div>
    <div class="grid items-center">
      <!-- its room stays when the answer is there -->
      <p
        :class="[
          'col-start-1 row-start-1 text-sm text-sb-ink-muted',
          !answerBy && 'invisible',
        ]"
      >
        {{ answerBy ?? $t("reservation.status.answerBy", { when: "" }) }}
      </p>
      <!-- Ways to be reminded, in that room: the margins take what a button is
           higher, so that nothing moves when the restaurant confirms. A link
           to another document: the page and its focus stay, and the browser
           hands the file on. -->
      <div
        v-if="entry"
        ref="ways"
        class="col-start-1 row-start-1 -my-3 flex flex-wrap gap-3"
      >
        <SbButton
          variant="tint"
          :to="entry"
          external
          @click="$emit('entryAsked')"
          >{{ $t("reservation.calendar.add") }}</SbButton
        >
      </div>
    </div>
    <!-- As high as the longest of what stands there, from the first paint on:
         messages to the device are offered with the first answer, and may be
         over with any. -->
    <div
      v-if="status?.hasRoomForMessages.value"
      class="mt-2 grid grid-cols-[minmax(0,1fr)] border-t border-sb-line pt-2"
    >
      <div aria-hidden="true" class="invisible col-start-1 row-start-1">
        <p class="min-h-11 py-2.5 pr-16 font-semibold">
          {{ $t("reservation.messages.name") }}
        </p>
        <p class="text-sm">{{ $t("reservation.messages.confirmed.both") }}</p>
      </div>
      <div
        aria-hidden="true"
        class="invisible col-start-1 row-start-1 self-center text-sm"
      >
        <p>{{ $t("reservation.messages.iphone") }}</p>
        <p>{{ $t("reservation.messages.calendarLater") }}</p>
      </div>
      <LazyReservationMessages
        v-if="status.messages.value"
        :status="status"
        :reservation="reservation"
        :now="now"
        class="col-start-1 row-start-1"
      />
    </div>
  </section>
</template>
