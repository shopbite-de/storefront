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
addReservationMessages();

const { t } = useI18n();
useSeoMeta({
  title: t("reservation.status.title"),
  robots: "noindex, nofollow",
});

const route = useRoute();
const router = useRouter();
/**
 * What the address names: a code, `~<id>` of a kept one, or nothing. `~` alone
 * comes from a message (#748) about a table that is not known any more.
 */
const ofAddress = (hash: string) => hash.slice(1).replace(/^~$/, "");
const isFromMessage = ref(route.hash === "#~");
const link = ref(ofAddress(route.hash));
const code = ref(link.value);
const status = useReservation(code);
const { problem } = status;
const { hasPhone } = useReservationWords();

const ticket = useTemplateRef<{ focus: (how?: FocusOptions) => void }>(
  "ticket",
);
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
    ticket.value?.focus({ preventScroll: true });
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
  void nextTick(() => ticket.value?.focus());
}
// another link in the same tab
watch(
  () => route.hash,
  (hash) => {
    const next = ofAddress(hash);
    // `#~`: a tap on a message, also on this page after it let go of the table
    if (route.name !== "reservierung") return;
    if (next === link.value && hash !== "#~") return;
    // a jump to a place on this page is no link: the address gets its own
    // back, so that it can be reloaded
    if (next && code.value && document.getElementById(next)) {
      setAddress();
      return;
    }
    code.value = link.value = next;
    isFromMessage.value = hash === "#~";
    open();
  },
);

/** Why there is no table to show, and what to do. */
const notice = computed(() => {
  const mayCall = hasPhone.value ? [t("reservation.shared.withQuestions")] : [];
  if (isForgotten.value) {
    return {
      title: t("reservation.kept.gone.title"),
      texts: [t("reservation.kept.forgotten")],
    };
  }
  if (isChoosing.value || !problem.value || problem.value === "failed") {
    return null;
  }
  if (problem.value === "off") {
    return {
      title: t("reservation.status.title"),
      texts: [t("reservation.none.off")],
    };
  }
  if (isFromMessage.value) {
    return {
      title: t("reservation.kept.gone.title"),
      texts: [t("reservation.kept.gone.text"), ...mayCall],
    };
  }
  return problem.value === "incomplete"
    ? {
        title: t("reservation.status.incomplete.title"),
        texts: [
          t(
            hasPhone.value
              ? "reservation.status.incomplete.textOrCall"
              : "reservation.status.incomplete.text",
          ),
        ],
      }
    : {
        title: t("reservation.status.unknown.title"),
        texts: [t("reservation.status.unknown.text"), ...mayCall],
      };
});
</script>

<template>
  <div
    class="mx-auto flex min-h-svh w-full max-w-xl flex-col gap-6 px-4 pt-5 pb-16 font-body text-sb-ink sm:px-6 sm:pt-12"
  >
    <ReservationView
      ref="ticket"
      :status="status"
      :code="code"
      :notice="notice"
      :is-choosing="isChoosing"
    >
      <template #choose><ReservationKept variant="list" /></template>
      <template #forget>
        <ReservationForget
          v-if="status.keptId.value"
          :id="status.keptId.value"
          @forgotten="letGo"
        />
      </template>
      <template v-if="isForgotten && kept.length" #more>
        <ReservationKept variant="list" />
      </template>
    </ReservationView>
  </div>
</template>
