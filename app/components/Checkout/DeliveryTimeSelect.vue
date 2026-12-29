<script setup lang="ts">
import { ref, shallowRef, watch, onMounted, computed } from "vue";
import type { RememberedTime } from "~/utils/rememberedTime";
import type { TodayOpening } from "~/utils/restaurantTime";

const props = defineProps<{
  modelValue?: string;
  valid?: boolean;
  /** The checkout's clock (#653): the time field follows it at once. */
  clock?: Date;
}>();

const emit = defineEmits<{
  (e: "update:modelValue", value: string | null): void;
  /** `preselect`: the time is the earliest one filled in, nobody's choice. */
  (e: "update:valid" | "preselect", value: boolean): void;
  /**
   * `choose`: the guest chose an opening or a time, not the preselection.
   * `ask`: the opening of the time is over, a new one has to be chosen.
   */
  (e: "choose" | "ask"): void;
}>();

// Lead time and wording follow the selected shipping method (shopbite#6).
const { fulfillment, leadTime, isMethodKnown } = useShippingLeadTime();
const { t } = useI18n();
const wording = (key: string, params: Record<string, number | string> = {}) =>
  t(`order.fulfillment.${fulfillment.value}.${key}`, params);

const selected = ref<string>(props.modelValue ?? "");
const now = ref<Date>(shopNow());
followShopClock(() => {
  now.value = shopNow();
}, 60_000);

watch(
  () => props.clock,
  (clock) => {
    if (clock) now.value = clock;
  },
);

// Orders for a later opening of today (#653): the opening the time lies in,
// null before the first one is known.
const chosenOpening = ref<number | null>(null);
/** The guest chose it, or a time in it: an earlier one does not replace it. */
let isOpeningPicked = false;
/** It is over, or the new shipping method takes too long for it. */
const isAskingAgain = ref(false);
/** The time that was taken back then. */
let formerTime = "";
watch(isAskingAgain, (isAsking) => {
  if (isAsking) emit("ask");
});

// Times in the restaurant's time zone; a window running past midnight has
// min > max, which the time input allows (reversed range).
const {
  minTime,
  maxTime,
  isClosedToday,
  isHoliday,
  helperText,
  firstSlotTime,
  isWithinWindow,
  slotFor,
  validate,
  openings,
  openingOf,
  describeOpening,
  opensAgain,
  isForAfterOpening,
  isForLater,
} = useDeliveryTime(now, chosenOpening);

const room = useDeliveryTimeRoom();
const {
  isLoaded: isOpeningHoursLoaded,
  hasFailed: hasOpeningHoursFailed,
  retry: retryOpeningHours,
} = useOpeningHoursData();

const validationError = computed<string | null>(() =>
  selected.value ? validate(selected.value) : null,
);

const isValid = computed<boolean>(() => {
  if (!selected.value) return false;
  if (isHoliday.value === true) return false;
  return validate(selected.value) === null;
});

/**
 * "Ready in about 15 minutes" is wrong for an order hours ahead (#687). With
 * one opening a day the checkout stays as it was.
 */
const isLaterToday = computed(
  () => opensAgain.value && isValid.value && isForLater(selected.value),
);

watch(
  isValid,
  (v) => {
    emit("update:valid", v);
  },
  { immediate: true },
);

watch(
  () => props.modelValue,
  (newValue) => {
    if (typeof newValue === "string" && newValue !== selected.value) {
      selected.value = newValue;
    }
  },
);

// Whether the time is the one filled in here (earliest slot), not one the
// guest chose: it follows the earliest slot, e.g. to an earlier one after a
// switch from delivery to pickup (shopbite#6).
const isPrefilled = ref(false);
watch(isPrefilled, (is) => emit("preselect", is), { flush: "sync" });

function setSelected(time: string): void {
  if (time === selected.value) return;
  selected.value = time;
  emit("update:modelValue", time);
}

function clearSelected(): void {
  if (!selected.value) return;
  selected.value = "";
  emit("update:modelValue", null);
}

/** The shipping method was known, so a change is another method. */
let wasMethodKnown = false;

/** What the guest chose here before a reload or on the way back (#653). */
const remembered = shallowRef<RememberedTime | null>(null);
let rememberedAtFirst: RememberedTime | null = null;
/** The guest chose an opening or a time on this page. */
let hasChosen = false;
/** The guest typed a time that is not possible, and reads why at the field. */
let isMistyped = false;

/**
 * The shop's time is another than this device's (#682), and what is filled in
 * comes from that one: nothing the guest chose, so nothing to ask again for.
 * What was remembered may be possible after all.
 */
function startAnew(): void {
  if (hasChosen) return;
  now.value = shopNow();
  remembered.value = rememberedAtFirst;
  if (rememberedAtFirst) rememberTime(rememberedAtFirst);
  chosenOpening.value = null;
  isOpeningPicked = false;
  isAskingAgain.value = false;
  isPrefilled.value = true;
  followOpenings();
}
watch(shopTimeMoved, startAnew, { flush: "sync" });

function keepChoice(): void {
  if (chosenOpening.value === null || !selected.value) forgetTime();
  // after midnight today may open once: an older choice must not outlive this
  else if (opensAgain.value || rememberedTime()) {
    rememberTime({
      opening: chosenOpening.value,
      time: selected.value,
      isFilledIn: isPrefilled.value,
    });
  }
}

const dayOf = (key: number) => Math.floor(key / MINUTES_PER_DAY);

/**
 * Takes up the remembered choice, if it is still possible. Of a time that was
 * only filled in that is the opening: its earliest time follows the clock and
 * the shipping method as before the reload (#692). Returns whether the time is
 * settled with it.
 */
function takeUpRemembered(next: TodayOpening): boolean {
  if (!remembered.value) return false;
  const { opening: key, time, isFilledIn } = remembered.value;
  const opening = openings.value.find((left) => left.key === key);
  const isPossible = isFilledIn
    ? opening !== undefined
    : openingOf(time)?.key === key;
  // the lead time that decides is not there yet
  if (!isPossible && !isMethodKnown.value) return false;
  remembered.value = null;
  if (!isPossible) forgetTime();
  if (opening) {
    chosenOpening.value = key;
    isOpeningPicked = true;
    isPrefilled.value = isFilledIn || !isPossible;
    setSelected(isPrefilled.value ? (firstSlotTime.value ?? "") : time);
    return false;
  }
  // over since then: asked for again, like on an open page. A choice of
  // another day says nothing about this one.
  if (dayOf(key) !== dayOf(next.key)) return false;
  chosenOpening.value = key;
  isOpeningPicked = true;
  isAskingAgain.value = true;
  isPrefilled.value = isFilledIn;
  formerTime = time;
  clearSelected();
  return true;
}

/**
 * Keeps the time in the opening it was chosen in: an order never moves to a
 * later opening by itself (#653). The time is taken back and asked for again
 * instead, unless the opening is possible again (the guest changed the
 * shipping method and back). Only a choice nobody has made yet follows the
 * shipping method when that arrives (a method may have no lead time).
 * The same with one opening a day: the next one may be 16 hours away.
 */
function followOpenings(): void {
  const isMethodLoaded = !wasMethodKnown && isMethodKnown.value;
  wasMethodKnown ||= isMethodKnown.value;
  const [first] = openings.value;
  if (!first) return clearSelected();
  if (takeUpRemembered(first)) return;
  const isLeft = openings.value.some(({ key }) => key === chosenOpening.value);
  if (isAskingAgain.value) {
    if (!isLeft) return;
    isAskingAgain.value = false;
    setSelected(formerTime);
    if (isOpeningPicked) keepChoice();
  } else if (
    chosenOpening.value !== null &&
    !isLeft &&
    (isOpeningPicked || !isMethodLoaded)
  ) {
    isAskingAgain.value = true;
    formerTime = selected.value;
    forgetTime();
    return clearSelected();
  }
  if (!isOpeningPicked) chosenOpening.value = first.key;
  isMistyped &&= validate(selected.value) !== null;
  if (!selected.value || isPrefilled.value) {
    setSelected(firstSlotTime.value ?? "");
    isPrefilled.value = true;
  } else if (!isMistyped && !isWithinWindow(selected.value)) {
    setSelected(slotFor(selected.value) ?? "");
  }
}

function pickOpening(key: number): void {
  hasChosen = true;
  isAskingAgain.value = false;
  isOpeningPicked = true;
  chosenOpening.value = key;
  isPrefilled.value = true;
  remembered.value = null;
  setSelected(firstSlotTime.value ?? "");
  keepChoice();
  emit("choose");
}

const openingOptions = computed(() =>
  openings.value.map((opening) => ({
    value: String(opening.key),
    ...describeOpening(opening),
  })),
);
const openingChoice = computed({
  // none while a new time is asked for
  get: () =>
    chosenOpening.value === null || isAskingAgain.value
      ? ""
      : String(chosenOpening.value),
  set: (key) => {
    if (key) pickOpening(Number(key));
  },
});

watch(
  [
    minTime,
    maxTime,
    leadTime,
    isMethodKnown,
    () => openings.value.map(({ key }) => key).join(),
  ],
  followOpenings,
  { immediate: true },
);

function handleTimeInput(event: Event): void {
  const value = (event.target as HTMLInputElement).value;
  hasChosen = true;
  isPrefilled.value = false;
  if (openings.value.length && value) {
    // a new time that was asked for says its opening as well
    if (isAskingAgain.value) {
      chosenOpening.value = (openingOf(value) ?? openings.value[0]!).key;
      isAskingAgain.value = false;
    }
    isOpeningPicked = true;
  }
  remembered.value = null;
  selected.value = value;
  isMistyped = validate(value) !== null;
  emit("update:modelValue", value || null);
  keepChoice();
  emit("choose");
}

// after hydration: the server does not know it
onMounted(() => {
  remembered.value = rememberedAtFirst = rememberedTime();
  if (remembered.value) followOpenings();
});

/** The opening the form will show once the hours are there. */
const expectedOpening = computed(() => {
  const all = room.value?.openings ?? [];
  const key = String(remembered.value?.opening);
  return all.find(({ value }) => value === key) ?? all[0];
});

// Presets: the base components and plain text instead of badges (#443).
</script>

<template>
  <div class="flex flex-col gap-3 font-body text-sb-ink">
    <div
      v-if="hasOpeningHoursFailed"
      role="alert"
      class="flex flex-col items-start gap-3 rounded-sb-control border-[1.5px] border-sb-danger p-4 text-sm"
    >
      <span>
        <strong class="block">{{ $t("order.shared.hoursFailed") }}</strong>
        {{ wording("noTimeWithoutHours") }}
      </span>
      <SbButton variant="secondary" @click="retryOpeningHours">{{
        $t("order.deliveryTime.retry")
      }}</SbButton>
    </div>
    <p
      v-else-if="isOpeningHoursLoaded && isHoliday === true"
      role="status"
      class="rounded-sb-control bg-sb-muted p-4 font-semibold"
    >
      {{ $t("order.deliveryTime.holidayNotice") }}
    </p>
    <template v-else-if="isOpeningHoursLoaded">
      <p v-if="isForAfterOpening" class="rounded-sb-control bg-sb-muted p-4">
        {{ wording("afterOpening") }}
      </p>
      <p
        v-if="isAskingAgain && openings.length"
        role="alert"
        class="flex gap-3 rounded-sb-control border-[1.5px] border-sb-danger p-4 text-sm"
      >
        <span class="font-bold text-sb-danger" aria-hidden="true">!</span>
        <span>{{ $t("order.deliveryTime.chooseAgain") }}</span>
      </p>
      <SbChoiceGroup
        v-if="openingOptions.length > 1"
        v-model="openingChoice"
        variant="cards"
        :legend="$t('order.deliveryTime.opening.legend')"
        :options="openingOptions"
      />
      <SbField
        id="delivery-time"
        v-slot="{ id, describedBy, invalid }"
        :label="wording('wishedTime')"
        :hint="validationError ? undefined : helperText"
        :error="validationError ?? undefined"
      >
        <ClientOnly>
          <input
            :id="id"
            type="time"
            :min="minTime ?? undefined"
            :max="maxTime ?? undefined"
            step="300"
            :value="selected"
            :disabled="isClosedToday"
            :aria-describedby="describedBy"
            :aria-invalid="invalid || undefined"
            class="min-h-[50px] w-full max-w-48 rounded-sb-control border-[1.5px] border-sb-control bg-sb-surface px-3.5 font-body text-lg font-semibold text-sb-ink tabular-nums focus-visible:outline-3 focus-visible:outline-offset-1 focus-visible:outline-sb-focus disabled:opacity-60 aria-invalid:border-sb-danger"
            @input="handleTimeInput"
          />
        </ClientOnly>
      </SbField>
      <OrderSteadyText
        v-if="isLaterToday && leadTime !== null"
        class="text-sm text-sb-ink-muted"
      >
        {{ wording("laterHint", { time: selected }) }}
        <template #reserve>{{
          wording("leadTimeHint", { minutes: leadTime })
        }}</template>
      </OrderSteadyText>
      <p v-else-if="leadTime !== null" class="text-sm text-sb-ink-muted">
        {{ wording("leadTimeHint", { minutes: leadTime }) }}
      </p>
      <p
        v-else-if="!isMethodKnown"
        aria-hidden="true"
        class="invisible text-sm"
      >
        {{ wording("leadTimeHint", { minutes: 30 }) }}
      </p>
    </template>
    <!-- the room of the form above, so nothing below moves when it arrives -->
    <div
      v-else-if="room && expectedOpening"
      class="grid grid-cols-[minmax(0,1fr)]"
    >
      <p
        class="col-start-1 row-start-1 text-sm text-sb-ink-muted"
        aria-busy="true"
      >
        {{ $t("order.deliveryTime.hoursLoading") }}
      </p>
      <div
        aria-hidden="true"
        inert
        class="invisible col-start-1 row-start-1 flex flex-col gap-3"
        data-testid="delivery-time-room"
      >
        <p v-if="room.isForAfterOpening" class="p-4">
          {{ wording("afterOpening") }}
        </p>
        <SbChoiceGroup
          v-if="room.openings.length > 1"
          :model-value="expectedOpening.value"
          variant="cards"
          :legend="$t('order.deliveryTime.opening.legend')"
          :options="[...room.openings]"
        />
        <SbField
          id="delivery-time-room"
          :label="wording('wishedTime')"
          :hint="expectedOpening.hint"
        >
          <span class="block min-h-[50px]" />
        </SbField>
        <p class="text-sm">
          {{ wording("leadTimeHint", { minutes: leadTime ?? 30 }) }}
        </p>
      </div>
    </div>
    <p v-else class="text-sm text-sb-ink-muted" aria-busy="true">
      {{ $t("order.deliveryTime.hoursLoading") }}
    </p>
  </div>
</template>
