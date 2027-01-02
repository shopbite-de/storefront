<script setup lang="ts">
import { addReservationMessages } from "../../../i18n/runtime/reservation";
import type { AccountReservation } from "../../../shared/domain";

// The customer's tables (#746): what is to come first, then the past ones.
addReservationMessages();
definePageMeta({ layout: "account" });

const { t } = useI18n();
useSeoMeta({
  title: t("reservation.account.title"),
  robots: "noindex, nofollow",
});

const { isLoggedIn } = useCustomer();
const { page, isOff, isOffered, load } = useAccountReservations();
const { visitTime, tableName } = useReservationWords();

const route = useRoute();
const number = computed(() => {
  const asked = Number(route.query.page);
  return Number.isInteger(asked) && asked > 1 && asked <= 1_000 ? asked : 1;
});
const pages = computed(() =>
  page.value ? Math.max(1, Math.ceil(page.value.total / page.value.limit)) : 1,
);
/** The page before stays until the next one is there. */
const shown = computed<typeof page.value>((last) =>
  page.value?.page === number.value
    ? page.value
    : page.value && last
      ? last
      : null,
);
/**
 * None in accounts although guests can ask for a table: an older plugin,
 * which does not put there what is asked for from here on either.
 */
const isUnkept = computed(() => isOff.value && isOffered.value);
const isEmpty = computed(
  () => isUnkept.value || (!!shown.value && !shown.value.total),
);
const groups = computed(() =>
  [
    { title: "reservation.account.upcoming" as const, isUpcoming: true },
    { title: "reservation.account.past" as const, isUpcoming: false },
  ].flatMap(({ title, isUpcoming }) => {
    const rows = (shown.value?.reservations ?? []).filter(
      (one) => one.isUpcoming === isUpcoming,
    );
    return rows.length ? [{ title, rows }] : [];
  }),
);

const isLoading = ref(false);
const hasFailed = ref(false);
let askedAt = -Infinity;
let asked = 0;
async function read(): Promise<void> {
  const mine = ++asked;
  askedAt = performance.now();
  isLoading.value = true;
  try {
    await load(number.value);
    if (mine === asked) hasFailed.value = false;
  } catch (error) {
    console.error(
      "[account] reservations",
      domainErrorCode(error) ?? "no answer",
    );
    // what is shown stays, and is asked for again on the way back
    if (mine === asked) hasFailed.value = shown.value?.page !== number.value;
  }
  if (mine !== asked) return;
  isLoading.value = false;
  // fewer than there were
  if (page.value && !isOff.value && number.value > pages.value) {
    const last = pages.value > 1 ? { page: pages.value } : {};
    await navigateTo(
      { name: "konto-reservierungen", query: last },
      { replace: true },
    );
  }
}

const header = useTemplateRef<{ focus: () => void }>("header");
const focusHeading = () => nextTick(() => header.value?.focus());
watch(number, async () => {
  await read();
  if (!hasFailed.value) void focusHeading();
});

/** Another device or tab may have changed one: as on the page of one. */
function comeBack() {
  if (document.visibilityState !== "visible" || !isLoggedIn.value) return;
  if (performance.now() - askedAt >= STATUS_PAUSE_MS) void read();
}
const restore = (event: PageTransitionEvent) => {
  if (event.persisted) comeBack();
};
onMounted(() => {
  document.addEventListener("visibilitychange", comeBack);
  window.addEventListener("pageshow", restore);
  if (isLoggedIn.value) void read();
});
onBeforeUnmount(() => {
  asked++;
  document.removeEventListener("visibilitychange", comeBack);
  window.removeEventListener("pageshow", restore);
});

const TONES = {
  requested: "neutral",
  confirmed: "open",
  declined: "closed",
  expired: "closed",
  cancelled: "closed",
  over: "neutral",
} as const satisfies Record<AccountReservation["state"], string>;
function where({ people, tables }: AccountReservation): string {
  const [first] = tables;
  const words = t("reservation.shared.people", people);
  if (!first) return words;
  const names = tables
    .filter(({ room }) => room === first.room)
    .map(({ name }) => name);
  return `${words} · ${tableName(names.join(" + "), first.room)}`;
}
const toPage = (wanted: number) => ({
  name: "konto-reservierungen" as const,
  query: wanted > 1 ? { page: wanted } : {},
});
const PAGE_LINK =
  "inline-flex min-h-11 items-center rounded-sb-control px-4 font-semibold text-sb-primary-ink underline underline-offset-4 focus-visible:outline-3 focus-visible:outline-sb-focus";
</script>

<template>
  <div class="min-h-svh font-body text-sb-ink">
    <UserAccountHeader
      ref="header"
      :title="$t('reservation.account.title')"
      :description="isUnkept ? undefined : $t('reservation.account.which')"
    />
    <p v-if="isOff && !isOffered">{{ $t("reservation.none.off") }}</p>
    <div v-else class="flex flex-col gap-6" :aria-busy="isLoading || undefined">
      <SbLoadFailed
        v-if="hasFailed"
        :title="$t('reservation.shared.failedTitle')"
        :text="$t('reservation.account.failedText')"
        :loading="isLoading"
        @retry="read"
        @leave="focusHeading"
      />
      <p
        v-else-if="!shown && !isUnkept"
        role="status"
        class="text-sb-ink-muted"
      >
        {{ $t("reservation.account.loading") }}
      </p>
      <div
        v-if="isEmpty"
        class="flex flex-col items-start gap-4 rounded-sb-card border border-sb-line bg-sb-surface p-6"
      >
        <p>{{ $t("reservation.account.empty") }}</p>
        <SbButton v-if="isOffered" :to="{ name: 'reservieren' }">{{
          $t("reservation.invite.action")
        }}</SbButton>
      </div>
      <p v-else-if="shown && shown.page <= pages && !groups.length">
        {{ $t("reservation.account.unreadable") }}
      </p>
      <section
        v-for="group in groups"
        :key="group.title"
        class="flex flex-col gap-3"
      >
        <h2 class="font-display text-xl">{{ $t(group.title) }}</h2>
        <ul
          class="flex flex-col overflow-hidden rounded-sb-card border border-sb-line bg-sb-surface"
        >
          <li
            v-for="one in group.rows"
            :key="one.id"
            class="border-b border-sb-line last:border-b-0"
          >
            <NuxtLink
              :to="{ name: 'konto-reservierung-id', params: { id: one.id } }"
              class="flex items-center justify-between gap-3 p-4 hover:bg-sb-muted focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-sb-focus sm:p-5"
            >
              <span
                class="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-2"
              >
                <span class="flex min-w-0 flex-col gap-1">
                  <span class="font-bold">{{
                    visitTime(one.startsAt, one.day, one.timeZone)
                  }}</span>
                  <span class="text-sm text-sb-ink-muted">{{
                    where(one)
                  }}</span>
                </span>
                <SbStatusPill :tone="TONES[one.state]">{{
                  $t(`reservation.status.${one.state}.title`)
                }}</SbStatusPill>
              </span>
              <SbIcon name="chevron-right" class="shrink-0" />
            </NuxtLink>
          </li>
        </ul>
      </section>
      <nav
        v-if="shown && pages > 1"
        :aria-label="$t('reservation.account.pages')"
        class="flex flex-wrap items-center justify-between gap-2"
      >
        <NuxtLink
          v-if="shown.page > 1"
          :to="toPage(shown.page - 1)"
          :class="PAGE_LINK"
          >{{ $t("reservation.account.previous") }}</NuxtLink
        >
        <p role="status" class="mx-auto text-sm text-sb-ink-muted">
          {{ $t("reservation.account.page", { page: shown.page, pages }) }}
        </p>
        <NuxtLink
          v-if="shown.page < pages"
          :to="toPage(shown.page + 1)"
          :class="PAGE_LINK"
          >{{ $t("reservation.account.next") }}</NuxtLink
        >
      </nav>
    </div>
  </div>
</template>
