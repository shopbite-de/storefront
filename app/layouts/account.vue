<script setup lang="ts">
const route = useRoute();

// Account navigation (#445).
// By route name: the paths are the shop's locale's (ADR 0002).
const LINKS = [
  { label: "account.nav.overview", to: { name: "konto" }, current: ["konto"] },
  {
    label: "account.nav.orders",
    to: { name: "konto-bestellungen" },
    current: ["konto-bestellungen", "konto-bestellung-id"],
  },
  {
    label: "account.nav.reservations",
    to: { name: "konto-reservierungen" },
    current: ["konto-reservierungen", "konto-reservierung-id"],
  },
  {
    label: "account.nav.profile",
    to: { name: "konto-profil" },
    current: ["konto-profil"],
  },
  {
    label: "account.nav.addresses",
    to: { name: "konto-adressen" },
    current: ["konto-adressen"],
  },
];
const isCurrent = (current: string[]) => current.includes(String(route.name));
const { isLoggedIn, hasReservations, logout } = useCustomer();

// Table reservations (#746). Whether the link is there can become known
// late: then it changes with the next page, not below the guest's finger.
const { isShown, load: loadReservations } = useAccountReservations();
const showsReservations = ref(isShown.value);
watch(
  () => route.path,
  () => {
    showsReservations.value = isShown.value;
  },
);
const links = computed(() =>
  LINKS.filter(
    ({ to }) => to.name !== "konto-reservierungen" || showsReservations.value,
  ),
);

// A message leads to its table (#748), also when the login has ended: then it
// goes on there after the next one. Not for somebody who has left.
const { returnTo } = useLoginReturn();
const left = tablesLeft();
function goToLogin() {
  if (route.name === "konto-reservierung-id" && tablesLeft() === left) {
    returnTo(route.fullPath);
  }
  navigateTo({ name: "anmelden" });
}

onMounted(() => {
  if (!isLoggedIn.value) {
    goToLogin();
    return;
  }
  // the list asks itself, and for the page it shows
  if (!hasReservations.value || isCurrent(["konto-reservierungen"])) return;
  loadReservations().catch((error) =>
    console.error(
      "[account] reservations",
      domainErrorCode(error) ?? "no answer",
    ),
  );
});

watch(isLoggedIn, (newValue) => {
  if (!newValue) goToLogin();
});

const logoutHandler = () => {
  logout().catch((error) =>
    console.error("[account] logout", domainErrorCode(error) ?? "no answer"),
  );
};
</script>
<template>
  <div
    class="mx-auto w-full max-w-(--sb-container) px-4 pt-8 pb-16 font-body text-sb-ink sm:px-6 sm:pt-12 lg:grid lg:grid-cols-[200px_minmax(0,1fr)] lg:gap-12 lg:px-8"
  >
    <nav
      :aria-label="$t('account.shared.customerAccount')"
      class="mb-8 lg:mb-0"
    >
      <ul
        class="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 lg:sticky lg:top-24 lg:mx-0 lg:flex-col lg:overflow-visible lg:px-0"
      >
        <li v-for="link in links" :key="link.to.name" class="shrink-0">
          <NuxtLink
            :to="link.to"
            :aria-current="isCurrent(link.current) ? 'page' : undefined"
            class="flex min-h-11 items-center rounded-sb-control px-4 font-semibold whitespace-nowrap hover:bg-sb-muted focus-visible:outline-3 focus-visible:outline-sb-focus aria-[current=page]:bg-sb-primary-tint aria-[current=page]:text-sb-primary-ink"
            >{{ $t(link.label) }}</NuxtLink
          >
        </li>
        <li class="shrink-0 lg:mt-4 lg:border-t lg:border-sb-line lg:pt-4">
          <button
            type="button"
            class="flex min-h-11 w-full items-center rounded-sb-control px-4 font-semibold whitespace-nowrap text-sb-ink-muted hover:bg-sb-muted focus-visible:outline-3 focus-visible:outline-sb-focus"
            @click="logoutHandler"
          >
            {{ $t("account.nav.logout") }}
          </button>
        </li>
      </ul>
    </nav>
    <div class="min-w-0">
      <slot />
    </div>
  </div>
</template>
