<script setup lang="ts">
import type { Reorder, ReorderedLine } from "../../../shared/domain";

/**
 * What became of an earlier order that was ordered again (#674), above the
 * cart in the cart sheet: how many dishes arrived, which are missing and
 * why, which are there more often than they were ordered, and which cost
 * something else than last time. It goes when the sheet closes.
 */
const props = defineProps<{ result: Reorder }>();
// `leave`: a link leads to another page
const emit = defineEmits<{ leave: [] }>();

const { t } = useI18n();
const { getFormattedMoney } = useCommercePrice();
const { result: shown } = useOrderAgainResult();
onUnmounted(() => {
  shown.value = null;
});

const added = computed(() =>
  props.result.lines.reduce((sum, line) => sum + line.added, 0),
);
const missing = computed(() =>
  props.result.lines.filter(
    ({ problem }) => problem && problem !== "more_in_cart",
  ),
);
const toCheck = computed(() =>
  props.result.lines.filter(
    ({ problem, changed }) =>
      problem === "more_in_cart" || (!problem && changed.length),
  ),
);
const repriced = computed(() =>
  props.result.lines.flatMap(({ price, ...line }) =>
    price ? [{ ...line, price }] : [],
  ),
);
const inCart = (lines: readonly { quantity: number }[]) =>
  lines.reduce((sum, line) => sum + line.quantity, 0);
// what has come without an extra was not there before either
const hadDishes = computed(
  () =>
    inCart(props.result.cart.lines) >
    added.value + inCart(props.result.lines.flatMap(({ changed }) => changed)),
);

const summary = computed(() => {
  const { orderNumber: number } = props.result;
  return added.value
    ? t("order.again.added", { count: added.value, number }, added.value)
    : t("order.again.nothingAdded", { number });
});

/** As the receipt names it, with the chosen size: `Pizza +Extra (Groß)`. */
function nameOf(
  line: Pick<ReorderedLine, "name" | "variant" | "removedIngredients"> &
    Pick<ReorderedLine, "extras" | "orderedAs">,
) {
  const label = line.orderedAs ?? cartLineLabel(line);
  const choices = line.variant.map(({ option }) => option).join(", ");
  return choices ? `${label} (${choices})` : label;
}

const reason = (line: ReorderedLine) =>
  t(`order.again.problem.${line.problem!}`, {
    subject: line.subject ?? "",
    added: line.added,
    quantity: line.quantity,
    max: props.result.lines.length - tooMany.value,
  });
/** The dish without an extra, which is in the cart as well. */
const others = (line: ReorderedLine) =>
  line.changed
    .map((dish) =>
      t("order.again.changed", { quantity: dish.quantity, name: nameOf(dish) }),
    )
    .join(" ");
const tooMany = computed(
  () =>
    props.result.lines.filter(({ problem }) => problem === "too_many_lines")
      .length,
);

// a live region is read when its words change, not when it appears
const spoken = ref("");
onMounted(() => {
  const timer = setTimeout(() => {
    const notes =
      missing.value.length +
      toCheck.value.length +
      repriced.value.length +
      (props.result.isUnsettled ? 1 : 0);
    spoken.value = notes
      ? `${summary.value} ${t("order.again.notes", { count: notes }, notes)}`
      : summary.value;
  }, 300);
  onBeforeUnmount(() => clearTimeout(timer));
});
</script>

<template>
  <section
    :aria-label="$t('order.again.resultLabel')"
    class="mb-3 flex flex-col gap-3 rounded-sb-card bg-sb-muted p-4 font-body text-[15px] text-sb-ink"
  >
    <p role="status" class="sr-only">{{ spoken }}</p>
    <p>
      <strong class="block">{{ summary }}</strong>
      <template v-if="hadDishes">{{ $t("order.again.kept") }}</template>
    </p>
    <p v-if="result.isUnsettled" class="font-semibold">
      {{ $t("order.again.unsettled") }}
    </p>
    <div v-if="toCheck.length">
      <h3 class="font-bold">{{ $t("order.again.toCheck") }}</h3>
      <ul class="flex flex-col gap-2 pt-1">
        <li v-for="line in toCheck" :key="line.id">
          <span class="block font-semibold [overflow-wrap:anywhere]">{{
            nameOf(line)
          }}</span>
          <template v-if="line.problem">{{ reason(line) }}</template>
          {{ others(line) }}
        </li>
      </ul>
    </div>
    <div v-if="missing.length">
      <h3 class="font-bold">{{ $t("order.again.missing") }}</h3>
      <ul class="flex flex-col gap-2 pt-1">
        <li v-for="line in missing" :key="line.id">
          <span class="block font-semibold [overflow-wrap:anywhere]"
            ><span class="tabular-nums">{{ line.quantity }}×</span>
            {{ nameOf(line) }}</span
          >
          {{ reason(line) }}
          {{ others(line) }}
          <NuxtLink
            v-if="line.dishNumber"
            :to="{
              name: 'suche',
              query: { q: line.name, produkt: line.dishNumber },
            }"
            class="inline-flex min-h-6 items-center font-semibold text-sb-primary-ink underline underline-offset-4 focus-visible:outline-3 focus-visible:outline-sb-focus"
            @click="emit('leave')"
            >{{ $t("order.again.chooseAnew")
            }}<span class="sr-only">{{
              $t("order.again.chooseWhich", { name: line.name })
            }}</span></NuxtLink
          >
        </li>
      </ul>
    </div>
    <div v-if="repriced.length">
      <h3 class="font-bold">{{ $t("order.again.changedPrices") }}</h3>
      <ul class="flex flex-col gap-2 pt-1">
        <li v-for="line in repriced" :key="line.id">
          <span class="block font-semibold [overflow-wrap:anywhere]">{{
            nameOf(line)
          }}</span>
          <span class="tabular-nums">{{
            $t("order.again.price", {
              now: getFormattedMoney(line.price.now),
              before: getFormattedMoney(line.price.before),
            })
          }}</span>
        </li>
      </ul>
    </div>
  </section>
</template>
