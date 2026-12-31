<script setup lang="ts">
/**
 * Takes a table off this device (#714); the reservation itself stays, which
 * the question before it says.
 */
const props = defineProps<{ id: string }>();
const emit = defineEmits<{ forgotten: [] }>();

const { forget } = useKeptReservations();
const isAsking = ref(false);
const isRunning = ref(false);
const hasFailed = ref(false);

function ask() {
  hasFailed.value = false;
  isAsking.value = true;
}
async function confirm() {
  isRunning.value = true;
  hasFailed.value = false;
  try {
    await forget(props.id);
    isAsking.value = false;
    emit("forgotten");
  } catch (error) {
    console.error(
      "[reservation] forget",
      domainErrorCode(error) ?? "no answer",
    );
    hasFailed.value = true;
  } finally {
    isRunning.value = false;
  }
}
</script>

<template>
  <div>
    <SbButton variant="ghost" block wrap @click="ask">{{
      $t("reservation.kept.forget")
    }}</SbButton>
    <SbConfirmDialog
      v-model:open="isAsking"
      :title="$t('reservation.kept.forgetTitle')"
      :description="$t('reservation.kept.forgetText')"
      :confirm-label="$t('reservation.kept.forgetConfirm')"
      :loading="isRunning"
      @confirm="confirm"
    >
      <p
        v-if="hasFailed"
        role="alert"
        class="rounded-sb-control border-[1.5px] border-sb-danger p-4 text-sm"
      >
        {{ $t("reservation.kept.forgetFailed") }}
      </p>
    </SbConfirmDialog>
  </div>
</template>
