<script setup lang="ts">
import { shopLocale } from "#shopbite-locale";
import type { KeptReservation } from "../shared/domain";
import Footer from "~/components/Footer.vue";

// The footer is below the fold on every page; its hydration waits until it
// scrolls into view (#314).
const FooterWhenVisible = hydrateWhenVisible(Footer);

// The session's customer (ADR 0001, step 6), rendered on the server so the
// header knows the login on the first paint. The price format (currency,
// locale) is the shop's configuration (`useShopConfig` below, step 7); the
// page reads no backend context of the visitor any more.
const { isLoggedIn, refresh: refreshCustomer } = useCustomer();
await useAsyncData("customer", () =>
  refreshCustomer().catch((error) => {
    // the code only: the error of a request carries its options
    console.error("[account] customer", domainErrorCode(error) ?? "no answer");
    return null;
  }),
);

// Opening hours, holidays, the switch that accepts orders and the lead
// times feed the store status (HeaderStoreStatus), the wished time choice
// and the order buttons. The server renders them from its caches; after
// hydration the browser loads their live values (useLiveShopData).
useOpeningHours();
useHolidays();
useShopConfig();
useShippingMethods();
useLiveShopData();

// The cart (ADR 0001, step 4) is loaded in the browser; a login or logout
// changes the visitor's session (Shopware merges the guest's cart into the
// customer's), so the cart is loaded again.
const { refresh: refreshCart } = useCartData();
const loadCart = () =>
  refreshCart().catch((error) => console.error("[cart] refresh", error));
// Wishlist entries (#467, ADR 0001 step 7): loaded in the browser, not
// during SSR. A login moves the guest entries into the account, a logout
// shows the guest's.
const { load: loadWishlist, mergeGuestEntries } = useWishlistEntries();
onMounted(loadWishlist);
// a login or logout replaces the visitor's backend context: the methods
// of the next order may change with it
const { selection, refreshSelection } = useCheckoutMethods();
watch(isLoggedIn, (loggedIn, before) => {
  if (loggedIn === before) return;
  if (loggedIn) mergeGuestEntries();
  else loadWishlist();
  loadCart();
  if (selection.value) {
    refreshSelection().catch((error) =>
      console.error("[checkout] selection", error),
    );
  }
});

onMounted(loadCart);

// A new visitor gets the storefront session before the first write (ADR
// 0001, step 5): a write cut off by a navigation still lands in it. The
// server render tells whether the request brought a session (the
// browser cannot read it, it is HttpOnly; `plugins/visitor-has-session`
// asks whether it unseals).
const hasSession = useState("visitor-has-session", () => !import.meta.server);
onMounted(() => {
  if (hasSession.value) return;
  hasSession.value = true;
  queuedWrite(() =>
    limitedFetch("/api/session", { method: "POST" }, SESSION_LIMIT_MS),
  ).catch((error) => console.error("[session] start", error));
});

/**
 * The skip link moves the focus, not the address: a fragment may be more
 * than a place on the page (the secret code of a reservation, #714).
 */
function skipToContent() {
  const content = document.getElementById("inhalt");
  content?.focus({ preventScroll: true });
  content?.scrollIntoView();
}

const route = useRoute();

// Tables this device keeps (#714), known from the server's render: a shop
// or visitor without one loads and asks nothing for it. The two pages about
// tables show them themselves.
const kept = useState<readonly KeptReservation[] | undefined>(
  "kept-reservations",
);
const showsKept = computed(
  () =>
    !!kept.value?.some(({ state }) => state !== "off") &&
    route.name !== "reservieren" &&
    route.name !== "reservierung",
);

const siteConfig = useSiteConfig();
const { site, shopBite } = useRuntimeConfig().public;

// Pages with a backend SEO URL (categories) override the canonical link.
const canonicalUrl = computed(() => toAbsoluteUrl(siteConfig.url, route.path));

// One language per shop (ADR 0002): the shop's locale code.
const { locale } = useI18n();

useHead({
  htmlAttrs: {
    lang: locale,
  },
  titleTemplate: (title) =>
    formatPageTitle(title, site.name, site.titleTemplate),
  link: [
    {
      rel: "icon",
      type: "image/png",
      href: "/favicon.ico",
    },
    {
      rel: "canonical",
      key: "canonical",
      href: canonicalUrl,
    },
  ],
});

useSeoMeta({
  ogUrl: canonicalUrl,
  ogType: "website",
  ogSiteName: site.name,
  ogLocale: shopLocale.language.replace("-", "_"),
  ogImage: site.ogImage
    ? toAbsoluteUrl(siteConfig.url, site.ogImage)
    : undefined,
  twitterCard: "summary_large_image",
});
</script>

<template>
  <NuxtPwaManifest />
  <NuxtLoadingIndicator />

  <div>
    <!-- First focusable element: skips header and navigation (#455). -->
    <a
      href="#inhalt"
      class="sr-only z-[60] rounded-md bg-neutral-950 px-4 py-3 font-semibold text-white focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      @click.prevent="skipToContent"
      >{{ $t("common.skipToContent") }}</a
    >
    <LazyDemoBanner v-if="shopBite.feature.demoBanner" />
    <Header />
    <LazyReservationKept v-if="showsKept" variant="bar" />
    <main id="inhalt" tabindex="-1" class="min-h-[60vh] focus:outline-none">
      <NuxtLayout>
        <NuxtPage />
      </NuxtLayout>
    </main>
    <FooterWhenVisible />
    <CartBar />
  </div>
</template>
