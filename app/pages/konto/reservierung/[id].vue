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

const { isLoggedIn, hasReservations } = useCustomer();
if (isLoggedIn.value && !hasReservations.value) throw createNotFoundError();

const route = useRoute();
const id = computed(() => String(route.params.id));
const status = useAccountReservation(id);
const { problem } = status;
const { orCall } = useReservationWords();

const header = useTemplateRef<{ focus: () => void }>("header");
const focusHeading = () => nextTick(() => header.value?.focus());
const first = hasReservations.value
  ? await useFirstAccountReservation(id.value)
  : null;
if (first) status.open(first);
onMounted(() => {
  if (hasReservations.value && !first) status.open();
});
</script>

<template>
  <div class="flex min-h-svh max-w-xl flex-col gap-6 font-body text-sb-ink">
    <div>
      <NuxtLink
        :to="{ name: 'konto-reservierungen' }"
        class="mb-4 inline-flex min-h-11 items-center font-semibold text-sb-primary-ink underline underline-offset-4"
        >{{ $t("reservation.account.all") }}</NuxtLink
      >
      <UserAccountHeader
        ref="header"
        class="mb-0"
        :title="$t('reservation.status.title')"
      />
    </div>
    <ReservationView
      v-if="!problem || problem === 'failed'"
      :status="status"
      :move-focus="focusHeading"
    />
    <template v-else>
      <div
        v-if="problem !== 'off'"
        class="flex flex-col gap-2 rounded-sb-card bg-sb-muted p-5"
      >
        <h2 class="font-display text-xl">
          {{ $t("reservation.status.unknown.title") }}
        </h2>
        <p>{{ orCall($t("reservation.account.unknown"), "withQuestions") }}</p>
      </div>
      <p v-else>{{ $t("reservation.none.off") }}</p>
      <TableRequestCallButton variant="primary" block />
    </template>
  </div>
</template>
