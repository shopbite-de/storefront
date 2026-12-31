<script setup lang="ts">
import { isNavigationFailure, NavigationFailureType } from "vue-router";
import { addReservationMessages } from "../../i18n/runtime/reservation";
import type {
  FollowedReservation,
  RequestedReservation,
} from "../../shared/domain";

// A reservation behind its secret link (#714): the code is the fragment, so
// it reaches no server address, no log and no statistics (`trackingUrl()`).
// Without a code the page opens the one this device keeps, or lets choose
// (`useKeptReservations`). Its code then comes with the answer and stays out
// of the address; "Link kopieren" has it.
assertReservationsOn();
addReservationMessages();

const { t } = useI18n();
useSeoMeta({
  title: t("reservation.status.title"),
  robots: "noindex, nofollow",
});

const route = useRoute();
const router = useRouter();
/** What the address names: a code, `~<id>` of a kept one, or nothing. */
const link = ref(route.hash.slice(1));
const code = ref(link.value);
const status = useReservation(code);
const { reservation, problem, cancelProblem } = status;
const { config } = useShopConfig();
const { visitTime, hasPhone, orCall } = useReservationWords();

const heading = useTemplateRef<HTMLElement>("heading");
const answered = useState<(RequestedReservation & FollowedReservation) | null>(
  "table-answer",
);
const { kept, all: allKept } = useKeptReservations();
/** Several are kept, and the address names none. */
const isChoosing = ref(false);
const isForgotten = ref(false);
function open() {
  const known = answered.value;
  answered.value = null;
  isForgotten.value = false;
  isChoosing.value = !code.value && kept.value.length > 1;
  const only = kept.value[0] ?? allKept.value[0];
  if (!code.value && only && !isChoosing.value) {
    // so that it can be reloaded also when no list has it any more
    code.value = link.value = `~${only.id}`;
    setAddress();
  }
  status.open(known?.code === code.value ? known : null);
  // from the form: the router looked for the code as a place on the page
  if (known) {
    window.scrollTo({ top: 0, behavior: "instant" });
    heading.value?.focus({ preventScroll: true });
  }
}
onMounted(open);
// opened by its id: from here on asked for by its code, and its link is known
watch(status.keptCode, (known) => {
  if (known && code.value.startsWith("~")) code.value = known;
});

// The address changes only while the guest stays here: a replace would cancel
// the way to another page, or end up on it.
let isLeaving = false;
onBeforeRouteLeave(() => {
  isLeaving = true;
});
onScopeDispose(
  router.afterEach((_to, _from, failure) => {
    // given up for yet another page
    if (isNavigationFailure(failure, NavigationFailureType.cancelled)) return;
    isLeaving = false;
    // stayed after all
    if (failure) setAddress();
  }),
);
function setAddress() {
  const { name, hash } = router.currentRoute.value;
  const wanted = link.value ? `#${link.value}` : "";
  if (isLeaving || name !== "reservierung" || hash === wanted) return;
  void router.replace({ hash: wanted });
}

/** Off this device: the page lets go of the code too. */
function letGo() {
  code.value = link.value = "";
  status.open();
  isForgotten.value = true;
  setAddress();
  void focusHeading();
}
// another link in the same tab
watch(
  () => route.hash,
  (hash) => {
    const next = hash.slice(1);
    if (route.name !== "reservierung" || next === link.value) return;
    // a jump to a place on this page is no link: the address gets its own
    // back, so that it can be reloaded
    if (next && code.value && document.getElementById(next)) {
      setAddress();
      return;
    }
    code.value = link.value = next;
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

// "Ihr Tisch" is over: told once
const vTelling = useTelling();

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
    <template v-if="isForgotten">
      <p>{{ $t("reservation.kept.forgotten") }}</p>
      <ReservationKept v-if="kept.length" variant="list" />
      <TableRequestCallButton block />
    </template>
    <ReservationKept v-else-if="isChoosing" variant="list" />
    <template v-else-if="isShown">
      <SbLoadFailed
        v-if="problem === 'failed'"
        :title="$t('reservation.shared.failedTitle')"
        :text="$t('reservation.status.failedText')"
        :loading="status.isLoading.value"
        @retry="status.reload"
        @leave="focusHeading"
      />
      <div v-else v-telling="(isEnded && status.keptId.value) || undefined">
        <ReservationStatus :reservation="reservation" />
      </div>
      <p v-if="cancelProblem === 'tooLate'" role="alert" class="font-semibold">
        {{ orCall($t("reservation.cancel.tooLate")) }}
      </p>
      <!-- about as high in the end as before it, so that the footer stays -->
      <div class="flex min-h-[26rem] flex-col gap-6">
        <template v-if="!isEnded">
          <!-- its room is there before the answer and after the last chance -->
          <div class="min-h-[47px]">
            <SbButton
              v-if="reservation?.canCancel"
              variant="secondary"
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
          <ReservationKeepLink :code="code" />
          <TableRequestCallButton block />
          <ReservationForget
            v-if="status.keptId.value"
            :id="status.keptId.value"
            @forgotten="letGo"
          />
        </template>
        <template v-else>
          <div
            v-if="config?.reservations"
            class="flex flex-col gap-3 rounded-sb-card bg-sb-muted p-5"
          >
            <p class="text-[17px] font-semibold">
              {{ $t("reservation.status.another") }}
            </p>
            <SbButton variant="secondary" block :to="{ name: 'reservieren' }">{{
              $t("reservation.status.newRequest")
            }}</SbButton>
          </div>
          <TableRequestCallButton block />
        </template>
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
      v-if="config?.reservations && !isShown && !isChoosing && !isForgotten"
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
