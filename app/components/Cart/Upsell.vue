<script setup lang="ts">
import type { Dish } from "../../../shared/domain";

// One-click suggestions on the order confirmation step (#338): the upsell
// dishes that are not in the cart yet. Renders nothing once every
// suggestion is in the cart, and on a page opened while ordering is paused.
const { loadUpsellDishes, addUpsellDish, isAdding } = useCartUpsell();
const { lines } = useCartData();
const { getFormattedMoney } = useCommercePrice();
const { acceptsOrders, refresh } = useShopConfig();

// Browser only: the server renders without the cart, so filtering there would
// not match the hydrated page. The row follows once the request returns.
const { data: upsellDishes } = useAsyncData("cart-upsell", loadUpsellDishes, {
  server: false,
});

const dishes = computed(() =>
  (upsellDishes.value ?? []).filter(
    (dish) => !lines.value.some((line) => cartLineHoldsDish(line, dish.id)),
  ),
);

// Ordering can stop while the page is open (#734): what the guest has in
// sight stays in its place then, and cannot be added until it goes on. That
// counts only once the live switch has been on here: the value from before
// may be a minute old. The states are the table in CartUpsell.test.ts.
const isLive = ref(false);
onMounted(async () => {
  // shares the checkout's request while it is on its way, else asks itself
  await refresh({ dedupe: "defer" });
  isLive.value = true;
});
const wasOffered = ref(false);
watchEffect(() => {
  if (isLive.value && acceptsOrders.value && dishes.value.length > 0) {
    wasOffered.value = true;
  }
});
const isShown = computed(
  () => dishes.value.length > 0 && (acceptsOrders.value || wasOffered.value),
);

const pausedId = useId();
// not `disabled`, which would take the focus from the button
const whilePaused = computed(() =>
  acceptsOrders.value
    ? {}
    : { "aria-disabled": true, "aria-describedby": pausedId },
);
function add(dish: Dish) {
  if (acceptsOrders.value) addUpsellDish(dish);
}

// Presets: compact rows that fit the narrow order card (#443).
</script>

<template>
  <section
    v-if="isShown"
    aria-labelledby="cart-upsell-title"
    class="flex flex-col gap-1 rounded-sb-card bg-sb-muted p-4 font-body text-sb-ink"
  >
    <!-- paused: in the place of the title, since both do not fit into one line
         on a small phone in every language, and a second one moves the page -->
    <h3
      id="cart-upsell-title"
      :class="
        acceptsOrders
          ? 'text-xs font-bold tracking-[0.14em] text-sb-accent uppercase'
          : 'sr-only'
      "
    >
      {{ $t("order.upsell.title") }}
    </h3>
    <p v-if="!acceptsOrders" :id="pausedId" class="text-xs font-semibold">
      {{ $t("order.upsell.paused") }}
    </p>
    <ul class="flex flex-col">
      <li
        v-for="dish in dishes"
        :key="dish.id"
        class="flex items-center gap-3 border-b border-sb-line py-2.5 last:border-0"
      >
        <span class="flex min-w-0 flex-1 flex-col">
          <span class="font-semibold">{{ dish.name }}</span>
          <span class="text-sm text-sb-ink-muted tabular-nums">{{
            getFormattedMoney(dish.price)
          }}</span>
        </span>
        <SbIconButton
          variant="tint"
          :label="$t('order.upsell.add', { name: dish.name })"
          :disabled="!dish.available"
          :loading="isAdding(dish.id)"
          v-bind="whilePaused"
          @click="add(dish)"
        >
          <SbIcon name="plus" />
        </SbIconButton>
      </li>
    </ul>
  </section>
  <!-- Tinted box with offer cards, so the suggestions do not read as line items. -->
</template>
