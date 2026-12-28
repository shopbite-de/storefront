<script setup lang="ts">
/**
 * "Order again" on an earlier order of the account (#674). While the
 * restaurant takes no orders it says so instead, like the menu's cards. A
 * failure is told here; what went into the cart, and what did not, is told
 * in the cart sheet (`Order/AgainResult.vue`).
 */
const props = defineProps<{
  orderId: string;
  number: string;
  primary?: boolean;
}>();

const { acceptsOrders } = useShopConfig();
const { orderAgain, isRunning, isWaiting, failure } = useOrderAgain(
  props.orderId,
);

const FAILURES = {
  unknown: "order.again.failed",
  logged_out: "order.again.loggedOut",
  not_found: "order.again.notFound",
} as const;
</script>

<template>
  <div class="flex flex-col items-start gap-2 font-body">
    <p
      v-if="!acceptsOrders"
      class="flex min-h-11 items-center text-sm font-semibold text-sb-ink-muted"
    >
      {{ $t("menu.bonCard.notOrdering") }}
    </p>
    <SbButton
      v-else
      :variant="primary ? 'primary' : 'secondary'"
      :loading="isRunning"
      :disabled="isWaiting"
      @click="orderAgain"
    >
      <span
        >{{ $t("order.again.button")
        }}<span class="sr-only">{{
          $t("order.again.which", { number })
        }}</span></span
      >
    </SbButton>
    <p v-if="failure" role="alert" class="text-sm text-sb-danger">
      {{ $t(FAILURES[failure]) }}
      <NuxtLink
        v-if="failure === 'logged_out'"
        :to="{ name: 'anmelden' }"
        class="font-semibold underline underline-offset-4"
        >{{ $t("order.again.login") }}</NuxtLink
      >
    </p>
  </div>
</template>
