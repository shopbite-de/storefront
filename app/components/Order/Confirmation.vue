<script setup lang="ts">
import { shopLocale } from "#shopbite-locale";
import { formatDate } from "~/utils/formatDate";

/**
 * Order confirmation and order page of the presets (#445): what the guest
 * sees right after ordering (`success`) and when opening the order later
 * (`detail`). Loads the order of the session in the browser
 * (`useOrder`, ADR 0001 step 5). While the state of orders is followed
 * (#647, in preview) the page shows it and keeps it up to date.
 */
const props = withDefaults(
  defineProps<{
    orderId: string;
    kind?: "success" | "detail";
  }>(),
  { kind: "detail" },
);

const { order, load } = useOrder(props.orderId);
const contact = useShopContact();
// the restaurant's clock, on the server and in the browser
const { timeZone } = useShopConfig();

const { status, expected } = useOrderStatus(props.orderId, order, timeZone);
// what the page promises before that is over then
const CALL = "order.confirmation.callUs";
const CALL_AFTER = "order.confirmation.callUsAfter";
const THANKS = "order.confirmation.thanks";
const CANCELLED = "order.confirmation.cancelled";
const isCancelled = computed(() => status.value === "cancelled");
const isFinal = computed(() => !!status.value && isFinalStatus(status.value));

// what is below stays out of view until the order is there and pushes it down
const holdsRoom = useState<boolean>(ORDER_ROOM_KEY);

const state = ref<"loading" | "ready" | "failed">("loading");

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
    class="mx-auto flex w-full max-w-2xl flex-col gap-6 font-body text-sb-ink"
  >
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
        v-if="holdsRoom || status"
        tag="h1"
        class="font-display text-4xl leading-tight sm:text-5xl"
      >
        {{ $t(isCancelled ? CANCELLED : THANKS) }}
        <template #reserve>{{ $t(isCancelled ? THANKS : CANCELLED) }}</template>
      </OrderSteadyText>
      <h1 v-else class="font-display text-4xl leading-tight sm:text-5xl">
        {{ $t(THANKS) }}
      </h1>
      <OrderSteadyText v-if="isFinal && order" class="text-lg">
        <i18n-t keypath="order.confirmation.number">
          <template #number>
            <strong class="tabular-nums">{{ order.number }}</strong>
          </template>
        </i18n-t>
        <template #reserve>
          {{ $t("order.confirmation.received") }}
          <i18n-t keypath="order.confirmation.number">
            <template #number>
              <strong class="tabular-nums">{{ order.number }}</strong>
            </template>
          </i18n-t>
        </template>
      </OrderSteadyText>
      <p v-else class="text-lg">
        {{ $t("order.confirmation.received") }}
        <i18n-t v-if="order?.number" keypath="order.confirmation.number">
          <template #number>
            <strong class="tabular-nums">{{ order.number }}</strong>
          </template>
        </i18n-t>
      </p>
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

    <p
      v-if="state === 'loading'"
      role="status"
      :class="['text-sb-ink-muted', holdsRoom && 'min-h-svh']"
    >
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
    <template v-else-if="order">
      <OrderStatus
        v-if="status"
        :status="status"
        :fulfillment="order.fulfillment"
        :expected="expected"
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
    </template>

    <section
      v-if="contact.telephone"
      aria-labelledby="bestellung-anrufen"
      class="flex flex-col items-start gap-3 rounded-sb-card bg-sb-muted p-6 sm:flex-row sm:items-center sm:justify-between"
    >
      <div>
        <h2 id="bestellung-anrufen" class="font-bold">
          {{ $t("order.confirmation.somethingWrong") }}
        </h2>
        <OrderSteadyText v-if="status" class="text-sb-ink-muted">
          {{ $t(isFinal ? CALL_AFTER : CALL) }}
          <template #reserve>{{ $t(isFinal ? CALL : CALL_AFTER) }}</template>
        </OrderSteadyText>
        <p v-else class="text-sb-ink-muted">
          {{ $t(CALL) }}
        </p>
      </div>
      <SbButton variant="secondary" :to="toTelHref(contact.telephone)">
        <SbIcon name="phone" />
        <span class="sr-only">{{ $t("order.confirmation.call") }}</span>
        {{ contact.telephone }}
      </SbButton>
    </section>

    <SbButton variant="ghost" to="/" class="self-start">{{
      $t("order.confirmation.toHome")
    }}</SbButton>
  </div>
</template>
