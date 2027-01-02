<script setup lang="ts">
/**
 * A reservation, how it stands and what the guest can do: the same behind
 * its link (#714) and in the account (#746), which differ in the slots.
 */
const props = defineProps<{
  status: ReturnType<typeof useReservation>;
  /**
   * What had the focus is gone: the page's heading takes it. No event, since
   * a refusal to cancel can take this component off the page as well.
   */
  moveFocus: () => void;
}>();

const { t } = useI18n();
const { config } = useShopConfig();
const { visitTime, orCall } = useReservationWords();
// one page keeps one of them for as long as it is there

const { reservation, problem, cancelProblem, keptId, isLoading, isCancelling } =
  props.status;

const isEnded = computed(() =>
  ["declined", "cancelled", "over"].includes(reservation.value?.state ?? ""),
);
const isAsking = ref(false);
const { now } = useTableClock(() => {});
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
  props.moveFocus();
}
</script>

<template>
  <SbLoadFailed
    v-if="problem === 'failed'"
    :title="$t('reservation.shared.failedTitle')"
    :text="$t('reservation.status.failedText')"
    :loading="isLoading"
    @retry="status.reload"
    @leave="moveFocus"
  />
  <ReservationStatus
    v-else
    :reservation="reservation"
    :kept="keptId"
    :calendar="status.calendar.value"
    :move-focus="moveFocus"
    @entry-asked="status.entryAsked"
  />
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
      <slot name="keep" />
      <!-- Messages to the device (#748): as high as the longest of what stands
           there, from the first paint on, because they are offered with the
           first answer. Below the page's largest text, which they would
           outdo: theirs comes seconds later. -->
      <div
        v-if="status.hasRoomForMessages.value"
        class="grid grid-cols-[minmax(0,1fr)]"
      >
        <div aria-hidden="true" class="invisible col-start-1 row-start-1">
          <p class="min-h-11 py-2.5 pr-16 font-semibold">
            {{ $t("reservation.messages.name") }}
          </p>
          <p class="text-sm">{{ $t("reservation.messages.confirmed.both") }}</p>
        </div>
        <div
          aria-hidden="true"
          class="invisible col-start-1 row-start-1 text-sm"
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
      <TableRequestCallButton block />
      <slot name="forget" />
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
</template>
