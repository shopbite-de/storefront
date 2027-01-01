<script setup lang="ts">
import { addReservationMessages } from "../../i18n/runtime/reservation";
import type { RequestedReservation } from "../../shared/domain";
import type { TableRequestStep } from "~/composables/useTableRequest";

// A guest asks for a table (#714): people, day and time, a free time, name
// and number. The answer is on the page /reservierung.
addReservationMessages();

const { t } = useI18n();
useSeoMeta({
  title: t("reservation.form.title"),
  robots: "noindex, nofollow",
});

const { config, timeZone, checkAcceptsOrders } = useShopConfig();
const { refresh: loadHours } = useOpeningHours();
const { refresh: loadHolidays } = useHolidays();
onServerPrefetch(() => Promise.all([loadHours(), loadHolidays()]));

const { hasPhone, orCall } = useReservationWords();
// the tables this device keeps come first, also when guests can only call
const { kept } = useKeptReservations();
const showsKept = computed(
  () =>
    !!kept.value.length && (shown.value === "wish" || shown.value === "none"),
);

const router = useRouter();
const answered = useState<RequestedReservation | null>("table-answer");
const request = useTableRequest((reservation) => {
  answered.value = reservation;
  // the page of the request goes: "back" must not lead to a sent form
  void router.replace({
    name: "reservierung",
    hash: `#${reservation.code}`,
  });
});
const { now } = useTableClock(request.preselectAgain);
const { step, wish, answer, option, details, problem, isLocked } = request;

/**
 * The shop's configuration, which the browser reads live. A read that fails
 * empties it: what the page knew before stays. The cases are the table in
 * `test/nuxt/TableRequestConfig.test.ts`.
 */
const known = computed<typeof config.value>((last) => config.value ?? last);
const offer = computed(() => known.value?.reservations);
/** Without a configuration nobody knows of an offer: no first step then. */
const isOffered = computed(
  () => !!offer.value || (!known.value && step.value !== "wish"),
);
const none = computed(
  () => request.none.value ?? (isOffered.value ? null : "off"),
);
const NONE = {
  off: "reservation.none.off",
  group_too_large: "reservation.none.groupTooLarge",
  nothing_free: "reservation.none.nothingFree",
  too_many_requests: "reservation.none.tooManyRequests",
} as const;
/** The shop's switch counts at once, but never against an open request. */
const isOff = computed(() => none.value === "off" && !isLocked.value);
/** The page began without a configuration: room for what may come with it. */
const isLate = ref(false);
/** A little longer than the server leaves a backend alone that has failed. */
const ASK_AGAIN_MS = 31_000;
let asking: ReturnType<typeof setTimeout> | undefined;
/** One question a round; the hours and holidays have failed too. */
function askAgain() {
  asking = setTimeout(async () => {
    // it has come with the first live values
    if (known.value) return;
    if (document.visibilityState === "visible") await checkAcceptsOrders([]);
    if (!asking) return;
    if (known.value) void refreshShopData();
    else askAgain();
  }, ASK_AGAIN_MS);
}
onMounted(() => {
  isLate.value = !known.value;
  if (isLate.value) askAgain();
});
onBeforeUnmount(() => {
  clearTimeout(asking);
  asking = undefined;
});
/** The form has taken the place of the call: for a screen reader. */
const hasArrived = ref(false);
const shown = computed<TableRequestStep | "none">(() => {
  if (isOff.value) return "none";
  if (step.value === "options" && none.value) return "none";
  return step.value;
});
const TITLES = computed(
  () =>
    ({
      wish: null,
      options: "reservation.options.title",
      details: "reservation.details.title",
      none: hasPhone.value
        ? "reservation.none.title"
        : none.value === "nothing_free"
          ? "reservation.none.titleNothingFree"
          : "reservation.none.titleWithoutPhone",
    }) as const,
);
/** Something of before, not of the search. */
const isNews = computed(() =>
  ["lapsed", "otherLogin"].includes(problem.value?.kind ?? ""),
);
/** Below the form: a search that failed, or a request nobody can tell of. */
const notice = computed(() => {
  const { value } = problem;
  if (value?.kind === "otherLogin") return t("reservation.details.otherLogin");
  if (value?.kind === "lapsed") {
    return orCall(t("reservation.details.lapsed"), "callFirst");
  }
  return value?.kind === "limited" && value.minutes
    ? orCall(
        t("reservation.details.limited", { minutes: value.minutes }),
        "mayCall",
      )
    : t("reservation.form.searchFailed");
});

// Each step is an entry of the browser's history, so "back" leads to the
// step before and not out of the form.
const page = useTemplateRef<HTMLElement>("page");
const heading = useTemplateRef<HTMLElement>("heading");
let isFromHistory = false;
watch(step, (next) => {
  if (isFromHistory) return;
  const state = { tableStep: next };
  void router.push({ name: "reservieren", state, force: true });
});
const stopFollowing = router.afterEach((to) => {
  if (to.name !== "reservieren") return;
  const { tableStep = "wish" } = (history.state ?? {}) as {
    tableStep?: TableRequestStep;
  };
  if (tableStep === step.value) return;
  isFromHistory = true;
  request.goTo(tableStep);
  void nextTick(() => {
    isFromHistory = false;
  });
});
onBeforeUnmount(stopFollowing);
watch([shown, isOff], async ([next], [before, wasOff]) => {
  if (next === before) return;
  // the offer has come with the configuration, not by the guest's doing: the
  // page stays where it is, and the focus unless what had it is gone
  const hadFocus = page.value?.contains(document.activeElement);
  await nextTick();
  if (wasOff && next === "wish") {
    if (hadFocus && !page.value?.contains(document.activeElement)) {
      heading.value?.focus({ preventScroll: true });
    }
    hasArrived.value = true;
    return;
  }
  heading.value?.focus({ preventScroll: true });
  page.value?.scrollIntoView({ block: "start", behavior: "instant" });
});

onMounted(request.resume);
</script>

<template>
  <div
    ref="page"
    class="mx-auto flex min-h-svh w-full max-w-xl scroll-mt-24 flex-col gap-6 px-4 pt-6 pb-16 font-body text-sb-ink sm:px-6 sm:pt-12"
  >
    <header class="flex flex-col gap-2">
      <h1
        :ref="TITLES[shown] ? undefined : 'heading'"
        tabindex="-1"
        class="font-display text-4xl leading-none focus:outline-none sm:text-5xl"
      >
        {{ $t("reservation.form.title") }}
      </h1>
      <p
        v-if="!isOff || !known || isLate"
        class="text-sb-ink-muted"
        :class="{ invisible: isOff }"
      >
        {{ $t("reservation.shared.onlyConfirmed") }}
      </p>
    </header>
    <p role="status" class="sr-only">
      {{ hasArrived ? $t("reservation.form.nowOnline") : "" }}
    </p>
    <LazyReservationKept v-if="showsKept" variant="list" />
    <h2
      v-if="TITLES[shown]"
      ref="heading"
      tabindex="-1"
      class="font-display text-2xl focus:outline-none"
    >
      {{ $t(TITLES[shown]!) }}
    </h2>

    <template v-if="shown === 'none' && none">
      <p>{{ $t(NONE[none]) }}</p>
      <p
        v-if="isNews"
        role="alert"
        class="rounded-sb-control border-[1.5px] border-sb-danger p-4 text-sm"
      >
        {{ notice }}
      </p>
      <TableRequestCallButton variant="primary" block />
      <SbButton
        v-if="!isOff"
        variant="ghost"
        block
        @click="request.goTo('wish')"
        >{{ $t("reservation.options.other") }}</SbButton
      >
    </template>
    <template v-else-if="shown === 'options' && answer">
      <TableRequestOptions
        :answer="answer"
        :asked="request.asked.value"
        :is-gone="problem?.kind === 'gone'"
        @choose="request.choose"
        @back="request.goTo('wish')"
      />
    </template>
    <TableRequestDetails
      v-else-if="shown === 'details' && option"
      v-model="details"
      :option="option"
      :people="request.people.value"
      :time-zone="answer?.timeZone ?? timeZone"
      :problem="problem"
      :refused-fields="request.refusedFields.value"
      :sending="request.isSending.value"
      :settling="request.isSettling.value"
      :locked="isLocked"
      @send="request.send"
      @change="request.goTo('wish')"
      @start-over="request.startOver"
    />
    <template v-else>
      <TableRequestWish
        v-model:people="wish.people"
        v-model:day="wish.day"
        v-model:time="wish.time"
        :now="now"
        :largest-group="offer?.largestGroup ?? 6"
        :days-ahead="offer?.daysAhead ?? 14"
        :loading="request.isSearching.value"
        @accept-day="request.acceptDay"
        @search="request.findTables"
      />
      <p
        v-if="isNews"
        role="alert"
        class="rounded-sb-control border-[1.5px] border-sb-danger p-4 text-sm"
      >
        {{ notice }}
      </p>
      <SbLoadFailed
        v-else-if="problem"
        :title="$t('reservation.shared.failedTitle')"
        :text="notice"
        :loading="request.isSearching.value"
        @retry="request.findTables"
      />
      <TableRequestCallButton block />
    </template>
  </div>
</template>
