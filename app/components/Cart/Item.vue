<script setup lang="ts">
import type { CartLine } from "../../../shared/domain";

interface Props {
  line?: CartLine | null;
  withQuantityInput?: boolean;
  withDeleteButton?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  line: null,
  withQuantityInput: true,
  withDeleteButton: true,
});

const { setQuantity, removeLine, isMutating } = useCartMutations();
const { getFormattedMoney } = useCommercePrice();

// Optimistic local quantity: the input reflects the customer's clicks
// immediately while the (queued, coalesced) request is in flight, and is
// re-synced from the cart once no mutation is running.
const localQuantity = ref(props.line?.quantity ?? 1);
watch([() => props.line?.quantity, isMutating], ([cartQuantity, mutating]) => {
  if (!mutating && cartQuantity !== undefined) {
    localQuantity.value = cartQuantity;
  }
});

const quantity = computed({
  get: () => localQuantity.value,
  set: (value: number) => {
    if (!props.line?.id) return;
    localQuantity.value = value;
    setQuantity(props.line.id, value);
  },
});

const formattedPrice = computed(() =>
  props.line?.totalPrice.amountMinor
    ? getFormattedMoney(props.line.totalPrice)
    : "",
);

const label = computed(() => (props.line ? cartLineLabel(props.line) : ""));

// Presets: stepper that turns into a remove button at 1 (#443).
const options = computed(() => props.line?.variant ?? []);

// What the shop changed in this line (#660); `Cart/Changes.vue` reads it out.
const { changes, forget } = useCartChanges();
const textOf = useCartChangeText();
const news = computed(() =>
  changes.value.filter(({ subjectId }) => subjectId === props.line?.id),
);
const newsId = useId();
const root = useTemplateRef<HTMLElement>("root");

function read(press: MouseEvent) {
  const { line } = props;
  if (!line) return;
  // the button goes, and the focus with it
  const next = root.value && focusAfterReading(root.value);
  passFocusOn(next, () => forget(line.id), press);
}

const handleRemoveItem = () => {
  if (!props.line) return;
  removeLine(props.line.id);
};
</script>

<template>
  <div ref="root" class="cart-item font-body text-sb-ink">
    <div
      v-if="line"
      class="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 border-b border-sb-line py-4"
    >
      <h3
        data-dish-name
        tabindex="-1"
        class="scroll-my-[5px] rounded-sb-control text-base font-bold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-sb-focus"
      >
        <span v-if="!withQuantityInput" class="tabular-nums"
          >{{ quantity }}×
        </span>
        {{ label }}
      </h3>
      <span class="font-semibold tabular-nums">{{ formattedPrice }}</span>
      <p
        v-for="option in options"
        :key="option.group + option.option"
        class="col-span-full text-sm text-sb-ink-muted"
      >
        {{ option.group }}: {{ option.option }}
      </p>
      <div
        v-if="withQuantityInput || withDeleteButton || news.length"
        class="col-span-full flex items-center justify-between gap-3"
      >
        <SbStepper
          v-if="withQuantityInput"
          v-model="quantity"
          :item-name="label || $t('order.cartItem.fallbackName')"
          :max="100"
          :removable="withDeleteButton"
          @remove="handleRemoveItem"
        />
        <SbIconButton
          v-else-if="withDeleteButton"
          :label="$t('order.cartItem.remove', { name: label })"
          :loading="isMutating"
          @click="handleRemoveItem"
        >
          <SbIcon name="trash" />
        </SbIconButton>
        <!-- next to the stepper and below it: neither moves away -->
        <SbButton
          v-if="news.length"
          data-reads-change
          class="-my-0.5 scroll-my-[5px]"
          variant="secondary"
          :aria-describedby="newsId"
          @click="read"
          >{{ $t("order.cartChanges.read") }}</SbButton
        >
      </div>
      <div
        v-if="news.length"
        :id="newsId"
        class="col-span-full -mb-3 rounded-sb-control bg-sb-primary-tint px-3 py-1 text-sm leading-snug"
      >
        <p v-for="change in news" :key="`${change.code}-${change.extraName}`">
          {{ textOf(change, true) }}
        </p>
      </div>
    </div>
    <p v-else class="py-4 text-center text-sb-ink-muted">
      {{ $t("order.cartItem.empty") }}
    </p>
  </div>
</template>
