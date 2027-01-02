<script setup lang="ts">
import type { Reservation } from "../../../shared/domain";

/**
 * "Erinnern" (#748): shows whether messages to this device are on, and opens
 * the window with the switch and what they are. Close to the visit there is
 * no reminder left to come, so the tile promises none. A chunk of its own:
 * only a shop with messages loads it.
 */
const props = defineProps<{
  status: ReturnType<typeof useReservation>;
  reservation: Reservation | null;
  /** The restaurant's clock. */
  now: Date;
}>();
const { t } = useI18n();

const messages = reactive(
  useReservationMessages(
    props.status,
    toRef(() => props.reservation),
    toRef(() => props.now),
  ),
);
const isMounted = ref(false);
const isOpen = ref(false);
useBackCloses(isOpen);
async function open() {
  isMounted.value = true;
  await nextTick();
  isOpen.value = true;
}
const isOn = computed(() => messages.state === "on");
const name = computed(() => {
  const what = t(
    messages.reminds
      ? "reservation.ticket.remindName"
      : "reservation.ticket.notifyName",
  );
  return isOn.value ? t("reservation.ticket.isOn", { what }) : what;
});
</script>

<template>
  <div v-if="messages.isOffered">
    <ReservationTile
      icon="bell"
      :label="
        $t(
          messages.reminds
            ? 'reservation.ticket.remind'
            : 'reservation.ticket.notify',
        )
      "
      :name="name"
      :is-on="isOn"
      aria-haspopup="dialog"
      @click="open"
    />
    <SbSheet
      v-if="isMounted"
      v-model:open="isOpen"
      :title="
        $t(
          messages.reminds
            ? 'reservation.ticket.remindName'
            : 'reservation.ticket.notifyName',
        )
      "
    >
      <ReservationMessages :messages="messages" />
    </SbSheet>
  </div>
</template>
