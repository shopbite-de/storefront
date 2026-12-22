<script setup lang="ts">
/**
 * Delivery areas in the cart: where the restaurant delivers to while the
 * address is unknown, afterwards what keeps the cart from being delivered.
 * Everything comes with the shop's configuration and the cart, so it is
 * there with the cart's first render and moves nothing. The status region
 * also speaks for the checkout, whose order card shows this cart.
 */
const { areas, awaitsAddress, refusalText } = useDeliveryAreas();
const { getFormattedMoney } = useCommercePrice();
</script>

<template>
  <div class="text-sm">
    <!-- a long list stays folded, so the cart keeps its size -->
    <details v-if="awaitsAddress" :open="areas.length <= 3">
      <summary
        class="flex min-h-11 cursor-pointer items-center font-bold underline-offset-4 hover:underline focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-sb-focus"
      >
        {{ $t("order.deliveryAreas.title") }}
      </summary>
      <ul class="flex flex-col gap-1.5">
        <li
          v-for="area in areas"
          :key="area.id"
          class="flex flex-wrap justify-between gap-x-3"
        >
          <span>{{ area.name }}</span>
          <span class="text-sb-ink-muted tabular-nums">
            <template v-if="area.minimumOrderValue.amountMinor">
              {{
                $t("order.deliveryAreas.from", {
                  amount: getFormattedMoney(area.minimumOrderValue),
                })
              }}
              ·
            </template>
            {{
              area.deliveryFee.amountMinor
                ? $t("order.deliveryAreas.fee", {
                    amount: getFormattedMoney(area.deliveryFee),
                  })
                : $t("order.deliveryAreas.freeDelivery")
            }}
          </span>
        </li>
      </ul>
    </details>
    <div role="status">
      <p v-if="refusalText" class="flex gap-3">
        <span class="font-bold text-sb-danger" aria-hidden="true">!</span>
        <span>
          <strong class="block">{{ refusalText.title }}</strong>
          {{ refusalText.description }}
        </span>
      </p>
    </div>
  </div>
</template>
