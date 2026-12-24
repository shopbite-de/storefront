<script setup lang="ts">
import { shopLocale } from "#shopbite-locale";
// The one-page checkout of the presets shows shipping and payment as
// separate numbered sections (#443).
const props = withDefaults(
  defineProps<{ part?: "both" | "shipping" | "payment" }>(),
  { part: "both" },
);

const {
  selection,
  paymentMethods,
  arePaymentMethodsOutdated,
  loadPaymentMethods,
  followShippingMethod,
  refreshSelection,
  isSaving,
} = useCheckoutMethods();

const { methods: shippingMethods, load: loadShippingMethods } =
  useShippingMethodChoice();
const { refresh: refreshCart } = useCartData();
const { ensureAvailableCheckoutMethods } = useCheckoutMethodGuard();

// Presets: shipping first (payment rules can depend on it), as cards (#443).
const shippingOptions = computed(() =>
  shippingMethods.value.map((method) => ({
    value: method.id,
    label: method.name,
    description: method.description ?? undefined,
  })),
);
// Those of the shipping method before stay in place, but cannot be picked,
// until the new ones are there: nothing jumps meanwhile.
const paymentOptions = computed(() =>
  paymentMethods.value.map((method) => ({
    value: method.id,
    label: method.name,
    description: method.description ?? undefined,
    disabled: arePaymentMethodsOutdated.value,
  })),
);
// Either method changes the cart: the total, and which methods it blocks
// (a blocked one disables the order button). The button loads the cart
// again and does not order at a total the page has not shown.
const {
  chosen: shippingModel,
  failed: shippingFailed,
  reselect: reselectShipping,
  follow: followShipping,
} = useMethodChoice("shippingMethodId", async () => {
  // a payment method it rules out is replaced by an allowed one
  await Promise.all([
    ensureAvailableCheckoutMethods(followShippingMethod),
    followShippingMethod(),
  ]);
});
const {
  chosen: paymentModel,
  failed: paymentFailed,
  reselect: reselectPayment,
} = useMethodChoice("paymentMethodId", refreshCart);

// changed elsewhere, e.g. in another tab: a pick runs it itself
if (props.part !== "payment") {
  watch(arePaymentMethodsOutdated, (areOutdated) => {
    if (areOutdated && !isSaving("shippingMethodId")) void followShipping();
  });
}

// The payment can be out of sight: a change of the shipping method then says
// here which one it is. From the click on, so nothing moves with the answer.
const hasPickedShipping = ref(false);

onMounted(async () => {
  try {
    await Promise.all([
      loadPaymentMethods(),
      loadShippingMethods(),
      selection.value ? undefined : refreshSelection(),
    ]);
    await ensureAvailableCheckoutMethods();
  } catch (error) {
    console.error("[checkout][PaymentAndDelivery][onMounted]", error);
  }
});
</script>

<template>
  <div
    v-if="props.part !== 'both'"
    class="flex flex-col gap-3 font-body text-sb-ink"
  >
    <SbChoiceGroup
      v-if="props.part === 'shipping'"
      v-model="shippingModel"
      :legend="$t('order.paymentAndDelivery.shippingLegend')"
      hide-legend
      variant="cards"
      :options="shippingOptions"
      @update:model-value="hasPickedShipping = true"
      @reselect="reselectShipping"
    />
    <SbChoiceGroup
      v-else
      v-model="paymentModel"
      :legend="$t('order.paymentAndDelivery.paymentLegend')"
      hide-legend
      variant="cards"
      :options="paymentOptions"
      @reselect="reselectPayment"
    />
    <CheckoutMethodNotSaved
      :failed="props.part === 'shipping' ? shippingFailed : paymentFailed"
    />
    <CheckoutPaymentShown v-if="hasPickedShipping" />
    <NuxtLink
      :to="shopLocale.contentPaths.shipping"
      class="inline-flex min-h-11 items-center self-start text-sm font-semibold text-sb-primary-ink underline underline-offset-4 focus-visible:outline-3 focus-visible:outline-sb-focus"
    >
      {{
        props.part === "shipping"
          ? $t("order.paymentAndDelivery.shippingLink")
          : $t("order.paymentAndDelivery.paymentLink")
      }}
    </NuxtLink>
  </div>
  <div v-else class="flex flex-col gap-8 font-body text-sb-ink">
    <section class="flex flex-col gap-3" aria-labelledby="checkout-shipping">
      <div class="flex items-center justify-between gap-3">
        <h2 id="checkout-shipping" class="font-display text-[28px]">
          {{ $t("order.shared.deliveryOrPickup") }}
        </h2>
        <SbButton variant="ghost" :to="shopLocale.contentPaths.shipping">
          {{ $t("order.paymentAndDelivery.shippingExplained") }}
        </SbButton>
      </div>
      <SbChoiceGroup
        v-model="shippingModel"
        :legend="$t('order.paymentAndDelivery.shippingLegend')"
        hide-legend
        variant="cards"
        :options="shippingOptions"
        @update:model-value="hasPickedShipping = true"
        @reselect="reselectShipping"
      />
      <CheckoutMethodNotSaved :failed="shippingFailed" />
      <CheckoutPaymentShown v-if="hasPickedShipping" />
    </section>
    <section class="flex flex-col gap-3" aria-labelledby="checkout-payment">
      <div class="flex items-center justify-between gap-3">
        <h2 id="checkout-payment" class="font-display text-[28px]">
          {{ $t("order.shared.payment") }}
        </h2>
        <SbButton variant="ghost" :to="shopLocale.contentPaths.shipping">
          {{ $t("order.paymentAndDelivery.paymentExplained") }}
        </SbButton>
      </div>
      <SbChoiceGroup
        v-model="paymentModel"
        :legend="$t('order.paymentAndDelivery.paymentLegend')"
        hide-legend
        variant="cards"
        :options="paymentOptions"
        @reselect="reselectPayment"
      />
      <CheckoutMethodNotSaved :failed="paymentFailed" />
    </section>
  </div>
</template>
