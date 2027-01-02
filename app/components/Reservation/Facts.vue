<script setup lang="ts">
import { shopLocale } from "#shopbite-locale";
import type { Reservation } from "../../../shared/domain";

/**
 * When, for how many and where: the leaf of a calendar beside the time, or
 * above it on a very narrow screen or with large text.
 */
const props = defineProps<{ reservation: Reservation | null }>();
const { visitDay, tableName } = useReservationWords();

/** The leaf has the date of the visit, also of one after midnight. */
const leaf = computed(() => {
  const { startsAt, timeZone } = props.reservation ?? {};
  if (!startsAt || !timeZone) return null;
  const { date } = restaurantNow(new Date(startsAt), timeZone);
  const at = new Date(`${date}T00:00:00Z`);
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(shopLocale.language, {
      ...options,
      timeZone: "UTC",
    }).format(at);
  return {
    month: part({ month: "long" }),
    day: String(Number(date.slice(8))),
    weekday: part({ weekday: "long" }),
    /** It belongs to the evening before, and is named as that night. */
    isNight: date > props.reservation!.day,
  };
});
const table = computed(() => {
  const tables = props.reservation?.tables ?? [];
  const [first] = tables;
  if (!first) return null;
  return tableName(
    tables
      .filter(({ room }) => room === first.room)
      .map(({ name }) => name)
      .join(" + "),
    first.room,
  );
});
</script>

<template>
  <div class="@container">
    <!-- as high as four lines: nothing below moves when they are there -->
    <div class="flex min-h-[6.375rem] flex-wrap items-center gap-[1.125rem]">
      <div
        aria-hidden="true"
        class="min-h-24 w-[4.875rem] shrink-0 overflow-hidden rounded-[14px] border-[1.5px] border-sb-line text-center"
      >
        <p
          class="min-h-[1.625rem] bg-sb-accent px-0.5 py-[3px] text-[0.8125rem] leading-snug font-bold text-sb-accent-text"
        >
          {{ leaf?.month }}
        </p>
        <p class="min-h-[1.25em] font-display text-[2.125rem] leading-tight">
          {{ leaf?.day }}
        </p>
        <p
          class="min-h-[1lh] pb-1.5 text-[0.8125rem] leading-snug text-sb-ink-muted"
        >
          {{ leaf?.weekday }}
        </p>
      </div>
      <div v-if="reservation" class="min-w-[min(100%,9rem)] flex-1">
        <p
          class="font-display text-[clamp(1.25rem,12cqi,2.25rem)] leading-[1.1]"
        >
          {{
            $t("reservation.shared.time", {
              time: clockOf(reservation.startsAt, reservation.timeZone),
            })
          }}
        </p>
        <p :class="leaf?.isNight ? 'text-[0.9375rem]' : 'sr-only'">
          {{
            visitDay(
              reservation.startsAt,
              reservation.day,
              reservation.timeZone,
            )
          }}
        </p>
        <p class="mt-1.5 font-semibold">
          {{ $t("reservation.shared.people", reservation.people) }}
        </p>
        <p v-if="table" class="wrap-break-word text-sb-ink-muted">
          {{ table }}
        </p>
      </div>
    </div>
  </div>
</template>
