<script setup lang="ts">
import { shopLocale } from "#shopbite-locale";

/**
 * Below the address in the checkout: the delivery area it is in with its
 * minimum order value and the cart's delivery costs, or why the order
 * cannot be delivered there and what the guest can do instead. The order
 * card's cart (`Cart/DeliveryAreas`) announces a refusal, so this is no
 * second live region.
 */
const {
  addressArea,
  feeUnknown,
  isDelivery,
  isChecking,
  refusal,
  refusalText,
} = useDeliveryAreas();
const { shippingCosts } = useCartData();
const { orderer } = useCheckoutOrderer();
const { getFormattedMoney } = useCommercePrice();
const { methods } = useShippingMethodChoice();
const { selection, selectShippingMethod } = useCheckoutMethods();
const { ensureAvailableCheckoutMethods } = useCheckoutMethodGuard();

const pickup = computed(() =>
  methods.value.find((method) => method.fulfillment === "pickup"),
);
/** The guest chose the pickup here: says so where the button was. */
const switched = ref(false);
const isSwitching = ref(false);
const box = ref<HTMLElement | null>(null);
watch(
  () => selection.value?.shippingMethodId,
  (id) => {
    if (id !== pickup.value?.id) switched.value = false;
  },
);

async function switchToPickup() {
  if (!pickup.value || isSwitching.value) return;
  isSwitching.value = true;
  try {
    await selectShippingMethod(pickup.value.id);
    // also loads the cart, now without the refusal
    await ensureAvailableCheckoutMethods();
    switched.value = true;
    // the button is gone: keep the focus here instead of losing it
    await nextTick();
    box.value?.focus();
  } catch (error) {
    console.error("[checkout][pickup]", error);
  } finally {
    isSwitching.value = false;
  }
}
</script>

<template>
  <div
    ref="box"
    tabindex="-1"
    class="mt-4 text-sm empty:hidden focus:outline-none"
  >
    <!-- as high as the answer usually is, which then moves nothing -->
    <p v-if="isChecking" class="min-h-[4lh] sm:min-h-[2lh] text-sb-ink-muted">
      {{ $t("order.deliveryAreas.checking") }}
    </p>
    <div
      v-else-if="refusal && refusalText"
      class="flex gap-3 rounded-sb-control border-[1.5px] border-sb-danger p-4"
    >
      <span class="font-bold text-sb-danger" aria-hidden="true">!</span>
      <div class="flex min-w-0 flex-col items-start gap-3">
        <p>
          <strong class="block">{{ refusalText.title }}</strong>
          {{ refusalText.description }}
          {{
            pickup
              ? $t(
                  refusal.minimum
                    ? "order.deliveryAreas.pickupWithoutMinimum"
                    : "order.deliveryAreas.pickupInstead",
                )
              : refusal.minimum
                ? ""
                : $t("order.deliveryAreas.otherAddress")
          }}
        </p>
        <div class="flex flex-wrap gap-2">
          <SbButton
            v-if="refusal.minimum"
            variant="secondary"
            :to="shopLocale.menuPath"
            >{{ $t("order.shared.toMenu") }}</SbButton
          >
          <SbButton
            v-if="pickup"
            variant="secondary"
            :loading="isSwitching"
            @click="switchToPickup"
            >{{ $t("order.deliveryAreas.switchToPickup") }}</SbButton
          >
        </div>
      </div>
    </div>
    <!-- without an answer about the area the cart still knows the fee -->
    <p v-else-if="isDelivery && orderer" class="min-h-[4lh] sm:min-h-[2lh]">
      <strong v-if="addressArea" class="block">{{
        $t("order.deliveryAreas.served", { area: addressArea.name })
      }}</strong>
      <template v-if="addressArea?.minimumOrderValue.amountMinor">
        {{
          $t("order.deliveryAreas.minimumOrderValue", {
            amount: getFormattedMoney(addressArea.minimumOrderValue),
          })
        }}
        ·
      </template>
      {{
        feeUnknown
          ? $t("order.deliveryAreas.fee", {
              amount: $t("order.deliveryAreas.feeByAddress"),
            })
          : shippingCosts?.amountMinor
            ? $t("order.deliveryAreas.fee", {
                amount: getFormattedMoney(shippingCosts),
              })
            : $t("order.deliveryAreas.freeDelivery")
      }}
    </p>
    <p v-else-if="switched" class="font-bold">
      {{ $t("order.deliveryAreas.pickupChosen") }}
    </p>
  </div>
</template>
