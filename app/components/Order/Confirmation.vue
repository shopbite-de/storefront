<script setup lang="ts">
import { shopLocale } from "#shopbite-locale";
import { formatDate } from "~/utils/formatDate";

/**
 * Order confirmation and order page of the presets (#445): what the guest
 * sees right after ordering (`success`) and when opening the order later
 * (`detail`). Loads the order of the session in the browser
 * (`useOrder`, ADR 0001 step 5), shows its state and keeps it up to date
 * (`useOrderStatus`, #647).
 */
const props = withDefaults(
  defineProps<{
    orderId: string;
    kind?: "success" | "detail";
    /** Offers to order it again (#674): on the pages of the account. */
    withOrderAgain?: boolean;
  }>(),
  { kind: "detail", withOrderAgain: false },
);

const { order, load } = useOrder(props.orderId);
const contact = useShopContact();
// the restaurant's clock, on the server and in the browser
const { timeZone } = useShopConfig();

// in the page before the order: no word of the kitchen while closed (#707)
const { refresh: loadHours } = useOpeningHours();
const { refresh: loadHolidays } = useHolidays();
onServerPrefetch(() => Promise.all([loadHours(), loadHolidays()]));

const { status, expected, isForLater } = useOrderStatus(
  props.orderId,
  order,
  timeZone,
);
const wishedDay = useWishedDay();
// for an order hours ahead the kitchen does not start now (#653); before the
// order has loaded, the page does not know
const RECEIVED = "order.confirmation.received";
const RECEIVED_LATER = "order.confirmation.receivedLater";
const received = computed(() => {
  if (isForLater.value) return RECEIVED_LATER;
  return order.value ? RECEIVED : "order.confirmation.receivedOnly";
});
/** The longest of the sentences the page may come to show: it keeps its room. */
const longestReceived = ref(RECEIVED);
watch(
  isForLater,
  (isLater) => {
    if (isLater) longestReceived.value = RECEIVED_LATER;
  },
  { immediate: true, flush: "sync" },
);
// what the page promises before that is over then
const CALL = "order.confirmation.callUs";
const CALL_AFTER = "order.confirmation.callUsAfter";
const THANKS = "order.confirmation.thanks";
const CANCELLED = "order.confirmation.cancelled";
const isCancelled = computed(() => status.value === "cancelled");
const isFinal = computed(() => !!status.value && isFinalStatus(status.value));

const state = ref<"loading" | "ready" | "failed" | "forgotten">("loading");

const { isLoggedIn } = useCustomer();
const forgottenBox = ref<HTMLElement | null>(null);
/** Nothing of the order stays, and nobody asks for its state any more. */
async function showForgotten() {
  order.value = null;
  state.value = "forgotten";
  await nextTick();
  forgottenBox.value?.focus();
}

onMounted(async () => {
  try {
    await load();
    state.value = order.value ? "ready" : "failed";
  } catch (error) {
    console.error("[order][load]", error);
    state.value = "failed";
  }
});
</script>

<template>
  <div
    class="mx-auto flex min-h-svh w-full max-w-2xl flex-col gap-6 font-body text-sb-ink"
  >
    <!-- a screen high, so the footer stays out of view whatever is loaded -->
    <header v-if="kind === 'success'" class="flex flex-col items-start gap-3">
      <span
        :class="[
          'flex size-14 items-center justify-center rounded-full',
          isCancelled
            ? 'bg-sb-muted text-sb-ink'
            : 'bg-sb-primary-tint text-sb-primary-ink',
        ]"
      >
        <SbIcon :name="isCancelled ? 'info' : 'check'" :size="28" />
      </span>
      <OrderSteadyText
        tag="h1"
        class="font-display text-4xl leading-tight sm:text-5xl"
      >
        {{ $t(isCancelled ? CANCELLED : THANKS) }}
        <template #reserve>{{ $t(isCancelled ? THANKS : CANCELLED) }}</template>
      </OrderSteadyText>
      <OrderSteadyText v-if="isFinal && order" class="text-lg">
        <i18n-t keypath="order.confirmation.number">
          <template #number>
            <strong class="tabular-nums">{{ order.number }}</strong>
          </template>
        </i18n-t>
        <template #reserve>
          {{ $t(longestReceived) }}
          <i18n-t keypath="order.confirmation.number">
            <template #number>
              <strong class="tabular-nums">{{ order.number }}</strong>
            </template>
          </i18n-t>
        </template>
      </OrderSteadyText>
      <OrderSteadyText v-else class="text-lg">
        {{ $t(received) }}
        <i18n-t v-if="order?.number" keypath="order.confirmation.number">
          <template #number>
            <strong class="tabular-nums">{{ order.number }}</strong>
          </template>
        </i18n-t>
        <template v-if="longestReceived !== received && order" #reserve>
          {{ $t(longestReceived) }}
          <i18n-t keypath="order.confirmation.number">
            <template #number>
              <strong class="tabular-nums">{{ order.number }}</strong>
            </template>
          </i18n-t>
        </template>
      </OrderSteadyText>
    </header>
    <header v-else class="flex flex-col gap-1">
      <p class="text-sm font-bold tracking-wide text-sb-accent uppercase">
        {{ $t("order.confirmation.kicker") }}
      </p>
      <h1 class="font-display text-4xl leading-tight tabular-nums sm:text-5xl">
        {{ order?.number || $t("order.shared.yourOrder") }}
      </h1>
      <p v-if="order?.placedAt" class="text-sb-ink-muted">
        {{ formatDate(order.placedAt, shopLocale.language, timeZone) }}
      </p>
    </header>

    <p v-if="state === 'loading'" role="status" class="text-sb-ink-muted">
      {{ $t("order.shared.loadingOrder") }}
    </p>
    <div
      v-else-if="state === 'failed'"
      role="alert"
      class="flex flex-col items-start gap-4 rounded-sb-card border-[1.5px] border-sb-danger bg-sb-surface p-6"
    >
      <p>
        <strong class="block">{{ $t("order.confirmation.loadFailed") }}</strong>
        <template v-if="kind === 'success'">
          {{ $t("order.confirmation.receivedAnyway") }}
        </template>
        {{ $t("order.confirmation.reload") }}
      </p>
    </div>
    <div
      v-else-if="state === 'forgotten'"
      ref="forgottenBox"
      role="status"
      tabindex="-1"
      class="rounded-sb-card border border-sb-line bg-sb-surface p-6"
    >
      <strong class="block">{{ $t("order.forget.doneTitle") }}</strong>
      {{ $t("order.forget.doneText") }}
    </div>
    <template v-else-if="order">
      <OrderStatus
        v-if="status"
        :status="status"
        :fulfillment="order.fulfillment"
        :expected="expected"
        :day="wishedDay(order)"
        :is-for-later="isForLater"
      />
      <OrderAgain
        v-if="withOrderAgain && order.lines.length"
        :order-id="order.id"
        :number="order.number"
        primary
      />
      <section
        aria-labelledby="bestellung-details"
        class="rounded-sb-card border border-sb-line bg-sb-surface p-6"
      >
        <h2 id="bestellung-details" class="mb-4 font-display text-2xl">
          {{ $t("order.shared.yourOrder") }}
        </h2>
        <OrderDetail :order="order" :has-status-above="!!status" />
      </section>
      <OrderForget
        v-if="order.isKeptInBrowser && !isLoggedIn"
        @forgotten="showForgotten"
      />
    </template>

    <!-- not before the order, which would push it down -->
    <section
      v-if="contact.telephone && state !== 'loading'"
      aria-labelledby="bestellung-anrufen"
      class="flex flex-col items-start gap-3 rounded-sb-card bg-sb-muted p-6 sm:flex-row sm:items-center sm:justify-between"
    >
      <div>
        <h2 id="bestellung-anrufen" class="font-bold">
          {{ $t("order.confirmation.somethingWrong") }}
        </h2>
        <OrderSteadyText class="text-sb-ink-muted">
          {{ $t(isFinal ? CALL_AFTER : CALL) }}
          <template #reserve>{{ $t(isFinal ? CALL : CALL_AFTER) }}</template>
        </OrderSteadyText>
      </div>
      <SbButton variant="secondary" :to="toTelHref(contact.telephone)">
        <SbIcon name="phone" />
        <span class="sr-only">{{ $t("order.confirmation.call") }}</span>
        {{ contact.telephone }}
      </SbButton>
    </section>

    <SbButton
      v-if="state !== 'loading'"
      variant="ghost"
      to="/"
      class="self-start"
      >{{ $t("order.confirmation.toHome") }}</SbButton
    >
  </div>
</template>
