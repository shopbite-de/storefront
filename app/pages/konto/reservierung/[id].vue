<script setup lang="ts">
import { addReservationMessages } from "../../../../i18n/runtime/reservation";

// One of the customer's tables (#746): the address names it, the login opens
// it. How it is shown and cancelled is that of its link (`ReservationView`).
addReservationMessages();
definePageMeta({ layout: "account" });

const { t } = useI18n();
useSeoMeta({
  title: t("reservation.status.title"),
  robots: "noindex, nofollow",
});

const { isLoggedIn } = useCustomer();
const route = useRoute();
const id = computed(() => String(route.params.id));
const status = useAccountReservation(id);
const { problem } = status;
const { hasPhone } = useReservationWords();

const first = isLoggedIn.value
  ? await useFirstAccountReservation(id.value)
  : null;
if (first) status.open(first);
onMounted(() => {
  if (isLoggedIn.value && !first) status.open();
});

/** Why there is no table to show. */
const notice = computed(() => {
  if (!problem.value || problem.value === "failed") return null;
  if (problem.value === "off") {
    return {
      title: t("reservation.status.title"),
      texts: [t("reservation.none.off")],
    };
  }
  return {
    title: t("reservation.status.unknown.title"),
    texts: [
      t("reservation.account.unknown"),
      ...(hasPhone.value ? [t("reservation.shared.withQuestions")] : []),
    ],
  };
});
</script>

<template>
  <div class="flex min-h-svh max-w-xl flex-col gap-4 font-body text-sb-ink">
    <NuxtLink
      :to="{ name: 'konto-reservierungen' }"
      class="inline-flex min-h-11 items-center self-start font-semibold text-sb-primary-ink underline underline-offset-4"
      >{{ $t("reservation.account.all") }}</NuxtLink
    >
    <ReservationView :status="status" :notice="notice" />
  </div>
</template>
