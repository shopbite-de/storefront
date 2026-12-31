<script setup lang="ts">
import { shopLocale } from "#shopbite-locale";

/**
 * The first step (#714): people, day and time. Days and times are the
 * restaurant's; the opening hours only leave out what nobody would ask for.
 */
const props = defineProps<{
  largestGroup: number;
  daysAhead: number;
  loading: boolean;
}>();
const emit = defineEmits<{ search: [] }>();
const people = defineModel<number>("people", { required: true });
const day = defineModel<string>("day", { required: true });
const time = defineModel<string>("time", { required: true });

const { t } = useI18n();
const { nightTo } = useReservationWords();
const { language } = shopLocale;
const { timeZone } = useShopConfig();
const { schedule } = useServiceSchedule();

// The server's moment while the browser takes its page over, a later visit
// starts from the present one (#727). No look on mounting: before the first
// live answer the shop's clock is still the device's.
const present = () => shopNow().getTime();
const isServersPage = import.meta.server || useNuxtApp().isHydrating;
const now = shallowRef(
  new Date(
    isServersPage ? useState("table-request-now", present).value : present(),
  ),
);
const look = () => {
  now.value = shopNow();
};
followShopClock(look, 60_000);

const days = computed(() =>
  wishDays(now.value, timeZone.value, schedule.value, props.daysAhead),
);
const dayFormat = new Intl.DateTimeFormat(language, {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
// short: the picker is half as wide as a phone
const weekdayFormat = new Intl.DateTimeFormat(language, {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const dayOptions = computed(() =>
  days.value.map(({ date, isOpen }, ahead) => {
    const short = dayFormat.format(new Date(`${date}T00:00:00Z`));
    const name =
      ahead === 0
        ? t("reservation.form.today", { day: short })
        : ahead === 1
          ? t("reservation.form.tomorrow", { day: short })
          : weekdayFormat.format(new Date(`${date}T00:00:00Z`));
    return {
      value: date,
      label: isOpen ? name : t("reservation.form.closedDay", { day: name }),
      disabled: !isOpen,
    };
  }),
);
const times = computed(() =>
  day.value
    ? wishTimes(day.value, now.value, timeZone.value, schedule.value)
    : [],
);
const nights = computed(() =>
  day.value
    ? nightTimes(day.value, now.value, timeZone.value, schedule.value)
    : [],
);
const timeOption = (value: string) => ({
  value,
  label: t("reservation.shared.time", { time: value }),
});
const timeOptions = computed(() =>
  times.value.length
    ? times.value.filter((time) => !nights.value.includes(time)).map(timeOption)
    : [{ value: "", label: t("reservation.form.noTime") }],
);
/** The times after midnight are on another date than the day chosen. */
const nightOptions = computed(() =>
  nights.value.length
    ? {
        label: nightTo(shiftDate(day.value, 1)),
        options: nights.value.map(timeOption),
      }
    : null,
);

// A day or a time that is over, or that the live hours do not have, gives
// way to the nearest one. The day nobody chose is always the first: a wrong
// clock put right must not leave another one selected.
let preselected = "";
watch(
  days,
  (offered) => {
    const open = offered.filter(({ isOpen }) => isOpen);
    const first = open[0]?.date ?? "";
    if (day.value === preselected) {
      day.value = preselected = first;
    } else if (!open.some(({ date }) => date === day.value)) {
      day.value = open.find(({ date }) => date >= day.value)?.date ?? first;
    }
  },
  { immediate: true },
);
watch(
  times,
  (offered) => {
    if (offered.includes(time.value)) return;
    time.value = nearestTime(offered, time.value || undefined);
  },
  { immediate: true },
);
watch(
  () => props.largestGroup,
  (largest) => {
    if (people.value > largest) people.value = largest;
  },
  { immediate: true },
);
</script>

<template>
  <SbForm class="flex flex-col gap-6" @submit="emit('search')">
    <!-- the answer is for what was asked: no change until it is there -->
    <fieldset :disabled="loading" class="flex min-w-0 flex-col gap-6">
      <TableRequestPeople v-model="people" :largest="largestGroup" />
      <div class="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-3">
        <TableRequestSelect
          v-model="day"
          :label="$t('reservation.form.day')"
          :options="dayOptions"
        />
        <TableRequestSelect
          v-model="time"
          :label="$t('reservation.form.time')"
          :options="timeOptions"
          :group="nightOptions"
        />
        <!-- its room is there before a time after midnight is chosen -->
        <p
          v-if="nightOptions"
          class="col-span-full -mt-1 grid text-sm font-semibold"
        >
          <span aria-live="polite" class="col-start-1 row-start-1">{{
            nights.includes(time) ? nightOptions.label : ""
          }}</span>
          <span aria-hidden="true" class="invisible col-start-1 row-start-1">{{
            nightOptions.label
          }}</span>
        </p>
      </div>
    </fieldset>
    <SbButton
      type="submit"
      size="lg"
      block
      :loading="loading"
      :disabled="!day || !time"
      >{{ $t("reservation.form.search") }}</SbButton
    >
  </SbForm>
</template>
