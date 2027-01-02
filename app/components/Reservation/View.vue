<script setup lang="ts">
import type { TicketHead } from "~/composables/useReservationTicket";

/**
 * The ticket of a table (#759), how it stands and what the guest can do: the
 * same behind its link (#714) and in the account (#746). The states are the
 * table in `test/nuxt/ReservationView.test.ts`; change it there first.
 */
const props = defineProps<{
  status: ReturnType<typeof useReservation>;
  /** The secret of its link, or `~<id>`; not given in the account. */
  code?: string;
  /** There is no table to show, and why; `texts` stand where it would be. */
  notice?: Readonly<{ title: string; texts: readonly string[] }> | null;
  /** Several are kept: the slot `choose` has them. */
  isChoosing?: boolean;
}>();

const { t } = useI18n();
const { config } = useShopConfig();
const { visitTime, orCall, hasPhone } = useReservationWords();
// one page keeps one of them for as long as it is there

const {
  reservation: known,
  problem,
  cancelProblem,
  keptId,
  isLoading,
  isCancelling,
  calendar,
} = props.status;
const reservation = computed(() => (props.notice ? null : known.value));
// at first the server's moment, if the page is the server's
const { now } = useTableClock(() => {});
const { head: ofState, rooms } = useReservationTicket(reservation, now);

const hasFailed = computed(() => !props.notice && problem.value === "failed");
const isOver = computed(() =>
  ["declined", "cancelled", "over"].includes(reservation.value?.state ?? ""),
);
const isEnded = computed(() => !!props.notice || isOver.value);
const head = computed<TicketHead>(() => {
  if (ofState.value && !props.isChoosing) return ofState.value;
  const isAnswer = !!props.notice || props.isChoosing || hasFailed.value;
  return {
    tone: "ended",
    icon: isAnswer ? "info" : "clock",
    title:
      props.notice?.title ??
      t(
        props.isChoosing
          ? "reservation.ticket.which"
          : "reservation.status.title",
      ),
    texts: isAnswer ? [] : [t("reservation.status.loadingText")],
  };
});

/** Until the visit begins, on a page that stays open too. */
const entry = computed(() => {
  const begins = Date.parse(reservation.value?.startsAt ?? "");
  return begins > now.value.getTime() ? calendar.value.file : null;
});
/**
 * The sentence below the ticket: what is wrong in the guest's calendar, or
 * how to find this page again. The first one is there from the first paint
 * on and is the page's largest text: whatever comes with an answer and is
 * larger would be its largest paint, seconds later.
 */
const note = computed<readonly string[]>(() => {
  if (props.notice || props.isChoosing) return [];
  if (entry.value && calendar.value.isChanged) {
    return [
      `${t("reservation.calendar.changed")} ${t("reservation.calendar.old")}`,
      t("reservation.calendar.again"),
    ];
  }
  if (calendar.value.isLeft) return [t("reservation.calendar.left")];
  // nobody has answered: the telephone is the way that is left
  if (reservation.value?.state === "expired" && hasPhone.value) {
    return [t("reservation.shared.pleaseCall")];
  }
  if (!isOver.value) {
    return [
      t(
        props.code === undefined
          ? "reservation.ticket.noMailAccount"
          : "reservation.ticket.noMail",
      ),
    ];
  }
  const canAskAgain =
    !!config.value?.reservations && reservation.value?.state !== "over";
  return canAskAgain ? [t("reservation.status.another")] : [];
});

const ticket = useTemplateRef<{ focus: (how?: FocusOptions) => void }>(
  "ticket",
);
/** What had the focus is gone: the heading takes it. */
const moveFocus = () => void nextTick(() => ticket.value?.focus());
defineExpose({ focus: (how?: FocusOptions) => ticket.value?.focus(how) });

const isAsking = ref(false);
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
  if (!(await props.status.cancel())) return;
  isAsking.value = false;
  moveFocus();
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <ReservationTicket
      ref="ticket"
      :head="head"
      :rooms="isChoosing ? [] : rooms"
      :is-loading="!reservation && isLoading"
      :telling="(isOver && keptId) || undefined"
    >
      <div class="flex flex-col gap-5 p-5">
        <slot v-if="isChoosing" name="choose" />
        <template v-else>
          <div
            v-if="notice"
            class="flex min-h-[6.375rem] flex-col justify-center gap-1 text-[0.9375rem]"
          >
            <p v-for="text in notice.texts" :key="text">{{ text }}</p>
          </div>
          <SbLoadFailed
            v-else-if="hasFailed"
            :title="$t('reservation.shared.failedTitle')"
            :text="$t('reservation.status.failedText')"
            :loading="isLoading"
            @retry="status.reload"
            @leave="moveFocus"
          />
          <ReservationFacts v-else :reservation="reservation" />
          <ReservationTiles
            :status="status"
            :reservation="reservation"
            :now="now"
            :entry="entry"
            :code="code"
            :is-ended="isEnded"
            :move-focus="moveFocus"
            @entry-asked="status.entryAsked"
          />
        </template>
      </div>
    </ReservationTicket>
    <div
      v-if="!notice && !isChoosing"
      aria-live="polite"
      :class="[
        'px-2 text-center text-sb-ink-muted',
        status.hasRoomForCalendar.value ? 'min-h-[3lh]' : 'min-h-[2lh]',
      ]"
    >
      <p
        v-for="(text, index) in note"
        :key="index"
        :class="note.length > 1 && 'text-[0.9375rem]'"
      >
        {{ text }}
      </p>
    </div>
    <div v-if="!isEnded && !isChoosing" class="flex flex-col items-center">
      <!-- its room is there before the answer and after the last chance -->
      <div class="flex min-h-11 items-center">
        <p
          v-if="cancelProblem === 'tooLate'"
          role="alert"
          class="text-center font-semibold"
        >
          {{ orCall($t("reservation.cancel.tooLate")) }}
        </p>
        <SbButton
          v-else-if="reservation?.canCancel"
          variant="quiet"
          wrap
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
      <slot name="forget" />
    </div>
    <p
      v-else-if="cancelProblem === 'tooLate'"
      role="alert"
      class="text-center font-semibold"
    >
      {{ orCall($t("reservation.cancel.tooLate")) }}
    </p>
    <slot name="more" />
    <SbConfirmDialog
      v-model:open="isAsking"
      :title="$t('reservation.cancel.title')"
      :description="what"
      :confirm-label="$t('reservation.cancel.confirm')"
      :cancel-label="$t('reservation.cancel.keep')"
      :loading="isCancelling"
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
