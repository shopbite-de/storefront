<script setup lang="ts">
const {
  lines,
  discounts,
  shippingCosts,
  total,
  isEmpty,
  isLoading,
  hasFailed,
} = useCartData();

withDefaults(
  defineProps<{
    withQuantityInput?: boolean;
    withDeleteButton?: boolean;
    withToCartButton?: boolean;
    withUpsell?: boolean;
    /** Off where the page has a `CartChanges` of its own. */
    withChanges?: boolean;
  }>(),
  {
    withQuantityInput: true,
    withDeleteButton: true,
    withToCartButton: false,
    withUpsell: false,
    withChanges: true,
  },
);

const { getFormattedMoney } = useCommercePrice();
const freeShipping = computed(() => !shippingCosts.value?.amountMinor);
// `leave`: its last line went away with the focus, and maybe the cart too
const emit = defineEmits(["go-to-cart", "leave"]);

const root = useTemplateRef<HTMLElement>("root");
const takeFocus = () => nextTick(() => root.value?.focus());
const list = useTemplateRef<HTMLElement>("list");
const { expectRemoval } = useRowFocus(list, () => {
  takeFocus();
  emit("leave");
});

// What is told of a gone dish takes its place (#660), and at least its
// room; an emptied cart keeps its height until that is read.
const { changes, forget } = useCartChanges();
const rows = computed(() => cartRows(lines.value, changes.value));
const isEmptied = computed(() => isEmpty.value && rows.value.length > 0);
const roomOf = new Map<string, number>();
let room = 0;
watch(rows, (next, before) => {
  // the page still shows the rows from before
  before.forEach(({ id, line }, index) => {
    if (!line || !next.some((row) => row.id === id && row.gone)) return;
    const row = list.value?.children[index] as HTMLElement | undefined;
    if (row) roomOf.set(id, row.offsetHeight);
  });
  if (isEmptied.value && before.some(({ line }) => line)) {
    room = root.value?.offsetHeight ?? 0;
  }
});

function read(id: string, index: number) {
  expectRemoval(isEmptied.value ? null : index);
  forget(id);
  // the next message, else the way to the menu
  if (isEmpty.value) {
    nextTick(() =>
      root.value?.querySelector<HTMLElement>("button, a")?.focus(),
    );
  }
}
</script>

<template>
  <div
    ref="root"
    tabindex="-1"
    class="flex h-full flex-col justify-between gap-5 font-body text-sb-ink focus:outline-none"
    :style="isEmptied && room ? { minHeight: `${room}px` } : undefined"
  >
    <CartChanges v-if="withChanges" />
    <div v-if="rows.length" ref="list" class="flex flex-col">
      <template v-for="({ id, line, gone }, index) in rows" :key="id">
        <CartGoneDish
          v-if="gone"
          :change="gone"
          :style="{ minHeight: `${roomOf.get(id) ?? 0}px` }"
          @read="read(id, index)"
        />
        <CartItem
          v-else
          :line="line"
          :with-quantity-input="withQuantityInput"
          :with-delete-button="withDeleteButton"
        />
      </template>
    </div>
    <CartLoadFailed v-if="hasFailed" @leave="takeFocus" />
    <CartLoading v-else-if="isLoading" />
    <div v-else-if="isEmpty" class="flex flex-col items-start gap-3 py-2">
      <p class="text-sb-ink-muted">{{ $t("order.quickView.empty") }}</p>
      <SbButton variant="secondary" to="/" @click="emit('go-to-cart')">{{
        $t("order.shared.toMenu")
      }}</SbButton>
    </div>
    <div v-if="!isEmpty" class="flex flex-col gap-3">
      <LazyCartUpsell v-if="withUpsell" />
      <dl class="flex flex-col gap-2 text-[15px] tabular-nums">
        <div
          v-for="discount in discounts"
          :key="discount.code ?? discount.name"
          class="flex justify-between text-sb-ink-muted"
        >
          <dt>{{ discount.name }}</dt>
          <dd>{{ getFormattedMoney(discount.amount) }}</dd>
        </div>
        <div class="flex justify-between text-sb-ink-muted">
          <dt>{{ $t("order.quickView.shipping") }}</dt>
          <dd :class="freeShipping ? 'font-semibold text-sb-primary-ink' : ''">
            {{
              freeShipping
                ? $t("order.quickView.free")
                : getFormattedMoney(shippingCosts)
            }}
          </dd>
        </div>
        <div
          class="flex justify-between border-t border-sb-line pt-2.5 text-lg font-bold"
        >
          <dt>{{ $t("order.shared.total") }}</dt>
          <dd>{{ getFormattedMoney(total) }}</dd>
        </div>
      </dl>
      <SbButton
        v-if="withToCartButton"
        block
        size="lg"
        :to="{ name: 'bestellung-kasse' }"
        @click="emit('go-to-cart')"
      >
        {{ $t("order.quickView.toCheckout") }}
        <template #trailing><SbIcon name="chevron-right" /></template>
      </SbButton>
    </div>
  </div>
</template>
