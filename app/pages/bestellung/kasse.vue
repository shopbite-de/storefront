<script setup lang="ts">
import { shopLocale } from "#shopbite-locale";

// One-page checkout (#443): delivery or pickup, time, customer data,
// payment and the order on one page.
const { t } = useI18n();
useSeoMeta({
  title: t("order.checkoutPage.title"),
  robots: "noindex, nofollow",
});

const { isEmpty, isLoading: isCartLoading, hasFailed, refresh } = useCartData();
const { changes, forget } = useCartChanges();
// Neither empty nor filled until the first load has answered or failed; the
// server never knows the cart, so the browser starts the same way.
const isMounted = ref(false);
const isLoading = computed(() => !isMounted.value || isCartLoading.value);
// the time choice arrives without pushing the form down (#653)
prepareDeliveryTimeRoom();

const { message } = useCheckoutOrderMessage();
const heading = useTemplateRef<HTMLElement>("heading");
const messages = useTemplateRef<HTMLElement>("messages");
const focusHeading = () => nextTick(() => heading.value?.focus());
// the last dish sold out: the checkout goes, maybe with the focus in it
watch(isEmpty, (empty) => {
  if (empty && changes.value.length) focusHeading();
});

// a held key reads one message, not all
useRowFocus(messages, focusHeading);
function read(id: string, index: number, press: MouseEvent) {
  const row = messages.value?.children[index];
  const next = (row && focusAfterReading(row)) ?? heading.value;
  passFocusOn(next, () => forget(id), press);
}

// A full navigation right after adding a dish can load this page while the
// write is still landing (also before step 5): look again a few times.
onMounted(() => {
  isMounted.value = true;
  // a message of an earlier visit of the page is over
  message.value = null;
  if (!cartWrittenWithin(10_000)) return;
  for (const delay of [1500, 3500]) {
    setTimeout(() => {
      if (isEmpty.value) refresh().catch(() => {});
    }, delay);
  }
});
</script>

<template>
  <div class="flex flex-col gap-6 py-2 font-body text-sb-ink sm:gap-8">
    <h1
      ref="heading"
      tabindex="-1"
      class="font-display text-4xl leading-none focus:outline-none sm:text-5xl"
    >
      {{ $t("order.checkoutPage.title") }}
    </h1>
    <!-- the mismatch: see SbForm -->
    <noscript data-allow-mismatch="text">{{
      $t("order.checkoutPage.needsJavaScript")
    }}</noscript>
    <!-- one element from the server until the cart is there: painted again,
         it would be the page's largest content only then -->
    <div
      v-if="isLoading"
      class="checkout-loading max-w-2xl font-display text-2xl leading-snug"
      aria-busy="true"
    >
      {{ $t("order.checkoutPage.loading") }}
    </div>
    <div v-else-if="isEmpty" class="flex flex-col gap-4">
      <!-- e.g. the order another tab placed a moment ago -->
      <CheckoutOrderMessage />
      <CartChanges />
      <div v-if="changes.length" ref="messages">
        <CartGoneDish
          v-for="(change, index) in changes"
          :key="`${change.subjectId}`"
          :change="change"
          @read="read(change.subjectId!, index, $event)"
        />
      </div>
      <CartLoadFailed v-if="hasFailed" @leave="focusHeading" />
      <div
        v-else
        class="flex flex-col items-start gap-4 rounded-sb-card border border-sb-line bg-sb-surface p-6"
      >
        <p>{{ $t("order.checkoutPage.empty") }}</p>
        <SbButton :to="shopLocale.menuPath">{{
          $t("order.shared.toMenu")
        }}</SbButton>
      </div>
    </div>
    <CheckoutSummary v-else @leave="focusHeading" />
  </div>
</template>

<style>
.checkout-loading {
  height: 24rem;
}

/*
 * Where the footer goes is known with the cart: far below a filled checkout,
 * near an empty one. Shown before, it would jump. After 10 s (no answer, or
 * the scripts did not load) it comes back all the same; without scripts it
 * stays.
 */
@media (scripting: enabled) {
  main:has(.checkout-loading) ~ footer {
    animation: checkout-footer-back 10s step-end;
  }
}

/* Nothing loads then: <noscript> says so. */
@media (scripting: none) {
  .checkout-loading {
    display: none;
  }
}

@keyframes checkout-footer-back {
  from {
    visibility: hidden;
  }
}
</style>
