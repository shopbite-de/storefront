<script setup lang="ts">
import { addReservationMessages } from "../../i18n/runtime/reservation";
import type { RequestedReservation } from "../../shared/domain";

// A reservation behind its secret link (#714): the code is the fragment, so
// it reaches no server address, no log and no statistics (`trackingUrl()`).
assertReservationsOn();
addReservationMessages();

const { t } = useI18n();
useSeoMeta({
  title: t("reservation.status.title"),
  robots: "noindex, nofollow",
});

const route = useRoute();
const router = useRouter();
const code = ref(route.hash.slice(1));
const status = useReservation(code);
const { reservation, problem, cancelProblem } = status;
const { config } = useShopConfig();
const { visitTime, hasPhone, orCall } = useReservationWords();

const heading = useTemplateRef<HTMLElement>("heading");
const answered = useState<RequestedReservation | null>("table-answer");
function open() {
  const known = answered.value;
  answered.value = null;
  status.open(known?.code === code.value ? known : null);
  // from the form: the router looked for the code as a place on the page
  if (known) {
    window.scrollTo({ top: 0, behavior: "instant" });
    heading.value?.focus({ preventScroll: true });
  }
}
onMounted(open);
// another link in the same tab
watch(
  () => route.hash,
  (hash) => {
    const next = hash.slice(1);
    if (route.name !== "reservierung" || next === code.value) return;
    // a jump to a place on this page is no link: the address gets its code
    // back, so that it can be reloaded and kept
    if (next && code.value && document.getElementById(next)) {
      void router.replace({ hash: `#${code.value}` });
      return;
    }
    code.value = next;
    open();
  },
);

/** Why there is nothing to show, and what to do. */
const notFound = computed(() =>
  problem.value === "incomplete"
    ? t(
        hasPhone.value
          ? "reservation.status.incomplete.textOrCall"
          : "reservation.status.incomplete.text",
      )
    : orCall(t("reservation.status.unknown.text"), "withQuestions"),
);
const isShown = computed(() => !problem.value || problem.value === "failed");
const isEnded = computed(() =>
  ["declined", "cancelled", "over"].includes(reservation.value?.state ?? ""),
);

const isAsking = ref(false);
const focusHeading = () => nextTick(() => heading.value?.focus());
const what = computed(() => {
  const { startsAt, timeZone, day, people } = reservation.value ?? {};
  if (!startsAt || !timeZone || !day || !people) return "";
  return t("reservation.cancel.text", {
    when: visitTime(startsAt, day, timeZone),
    people: t("reservation.shared.people", people),
  });
});
function ask() {
  cancelProblem.value = null;
  isAsking.value = true;
}
async function cancel() {
  if (!(await status.cancel())) return;
  isAsking.value = false;
  void focusHeading();
}
</script>

<template>
  <div
    class="mx-auto flex min-h-svh w-full max-w-xl flex-col gap-6 px-4 pt-6 pb-16 font-body text-sb-ink sm:px-6 sm:pt-12"
  >
    <h1
      ref="heading"
      tabindex="-1"
      class="font-display text-4xl leading-none focus:outline-none sm:text-5xl"
    >
      {{ $t("reservation.status.title") }}
    </h1>
    <template v-if="isShown">
      <SbLoadFailed
        v-if="problem === 'failed'"
        :title="$t('reservation.shared.failedTitle')"
        :text="$t('reservation.status.failedText')"
        :loading="status.isLoading.value"
        @retry="status.reload"
        @leave="focusHeading"
      />
      <ReservationStatus v-else :reservation="reservation" />
      <p v-if="cancelProblem === 'tooLate'" role="alert" class="font-semibold">
        {{ orCall($t("reservation.cancel.tooLate")) }}
      </p>
      <!-- one place for both, so an answer that comes moves nothing -->
      <ReservationKeepLink v-if="!isEnded" :code="code" />
      <div
        v-else-if="config?.reservations"
        class="flex flex-col gap-3 rounded-sb-card bg-sb-muted p-5"
      >
        <p class="min-h-[2lh] text-[17px] font-semibold">
          {{ $t("reservation.status.another") }}
        </p>
        <SbButton variant="secondary" block :to="{ name: 'reservieren' }">{{
          $t("reservation.status.newRequest")
        }}</SbButton>
      </div>
      <TableRequestCallButton block />
      <!-- its room stays: what is below must not move when it goes -->
      <div class="min-h-12">
        <SbButton
          v-if="reservation?.canCancel"
          variant="ghost"
          block
          @click="ask"
          >{{
            $t(
              reservation.state === "confirmed"
                ? "reservation.cancel.reservation"
                : "reservation.cancel.request",
            )
          }}</SbButton
        >
      </div>
    </template>
    <template v-else>
      <!-- in a card like the one before it: wider text would be the LCP, and
           only the browser knows that the link has no code -->
      <div
        v-if="problem === 'incomplete' || problem === 'unknown'"
        class="flex flex-col gap-2 rounded-sb-card bg-sb-muted p-5"
      >
        <h2 class="font-display text-xl">
          {{ $t(`reservation.status.${problem}.title`) }}
        </h2>
        <p>{{ notFound }}</p>
      </div>
      <p v-else>{{ $t("reservation.none.off") }}</p>
      <TableRequestCallButton variant="primary" block />
    </template>
    <SbButton
      v-if="config?.reservations && !isShown"
      variant="ghost"
      block
      :to="{ name: 'reservieren' }"
      >{{ $t("reservation.status.newRequest") }}</SbButton
    >
    <SbConfirmDialog
      v-model:open="isAsking"
      :title="$t('reservation.cancel.title')"
      :description="what"
      :confirm-label="$t('reservation.cancel.confirm')"
      :cancel-label="$t('reservation.cancel.keep')"
      :loading="status.isCancelling.value"
      @confirm="cancel"
    >
      <p
        v-if="cancelProblem === 'failed'"
        role="alert"
        class="rounded-sb-control border-[1.5px] border-sb-danger p-4 text-sm"
      >
        {{ $t("reservation.cancel.failed") }}
      </p>
    </SbConfirmDialog>
  </div>
</template>
