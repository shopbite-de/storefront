<script setup lang="ts">
/**
 * Ends the access of this browser to a guest's order the shop itself has
 * forgotten the guest of (`Order.isKeptInBrowser`, #700): the header offers
 * no logout then. It is the logout all the same.
 */
const emit = defineEmits<{ forgotten: [] }>();

const { logout } = useCustomer();
const isRunning = ref(false);
const hasFailed = ref(false);

async function forget() {
  isRunning.value = true;
  hasFailed.value = false;
  try {
    await logout(true);
    emit("forgotten");
  } catch (error) {
    console.error("[order][forget]", domainErrorCode(error) ?? "no answer");
    hasFailed.value = true;
  } finally {
    isRunning.value = false;
  }
}
</script>

<template>
  <div class="flex flex-col items-start gap-2">
    <SbButton variant="secondary" wrap :loading="isRunning" @click="forget">{{
      $t("order.forget.button")
    }}</SbButton>
    <p v-if="hasFailed" role="alert" class="text-sm text-sb-danger">
      {{ $t("order.forget.failed") }}
    </p>
  </div>
</template>
