<script setup lang="ts">
import { ref, watch, onMounted, onUnmounted, computed } from "vue";

const props = defineProps<{
  modelValue?: string;
  valid?: boolean;
  /** The checkout's clock (#653): the time field follows it at once. */
  clock?: Date;
}>();

const emit = defineEmits<{
  (e: "update:modelValue", value: string | null): void;
  (e: "update:valid", value: boolean): void;
}>();

// Lead time and wording follow the selected shipping method (shopbite#6).
const { fulfillment, leadTime } = useShippingLeadTime();
const { t } = useI18n();
const wording = (key: string, params: Record<string, number> = {}) =>
  t(`order.fulfillment.${fulfillment.value}.${key}`, params);

const selected = ref<string>(props.modelValue ?? "");
const now = ref<Date>(new Date());

function refreshCurrentTime(): void {
  now.value = new Date();
}

let timeUpdateInterval: ReturnType<typeof setInterval> | undefined;

onMounted(() => {
  timeUpdateInterval = globalThis.setInterval(refreshCurrentTime, 60_000);
});

onUnmounted(() => {
  if (timeUpdateInterval) {
    globalThis.clearInterval(timeUpdateInterval);
  }
});

const laterToday = useLaterToday();
watch(
  () => props.clock,
  (clock) => {
    if (clock && laterToday.value) now.value = clock;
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
  isForAfterOpening,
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

/** A lead time is known, so another one is another shipping method. */
let isLeadTimeKnown = false;

/**
 * Keeps the time in the opening it was chosen in: an order never moves to a
 * later opening by itself (#653). The time is taken back and asked for again
 * instead, unless the opening is possible again (the guest changed the
 * shipping method and back). Only a choice nobody has made yet follows the
 * lead time when that arrives.
 */
function followOpenings(): void {
  const isMethodLoaded = !isLeadTimeKnown && leadTime.value !== null;
  isLeadTimeKnown ||= leadTime.value !== null;
  const [first] = openings.value;
  if (!first) return clearSelected();
  const isLeft = openings.value.some(({ key }) => key === chosenOpening.value);
  if (isAskingAgain.value) {
    if (!isLeft) return;
    isAskingAgain.value = false;
    setSelected(formerTime);
  } else if (
    chosenOpening.value !== null &&
    !isLeft &&
    (isOpeningPicked || !isMethodLoaded)
  ) {
    isAskingAgain.value = true;
    formerTime = selected.value;
    return clearSelected();
  }
  if (!isOpeningPicked) chosenOpening.value = first.key;
  if (!selected.value || isPrefilled.value) {
    setSelected(firstSlotTime.value ?? "");
    isPrefilled.value = true;
  } else if (!isWithinWindow(selected.value)) {
    setSelected(slotFor(selected.value) ?? "");
  }
}

function pickOpening(key: number): void {
  isAskingAgain.value = false;
  isOpeningPicked = true;
  chosenOpening.value = key;
  isPrefilled.value = true;
  setSelected(firstSlotTime.value ?? "");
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
    () => openings.value.map(({ key }) => key).join(),
  ],
  () => {
    if (laterToday.value) followOpenings();
  },
  { immediate: true },
);

watch(
  [minTime, maxTime],
  () => {
    if (laterToday.value) return;
    if (!minTime.value || !maxTime.value || !firstSlotTime.value) {
      clearSelected();
      return;
    }

    if (!selected.value || isPrefilled.value) {
      setSelected(firstSlotTime.value);
      isPrefilled.value = true;
      return;
    }

    if (!isWithinWindow(selected.value)) {
      const slot = slotFor(selected.value);
      if (slot) setSelected(slot);
      else clearSelected();
    }
  },
  { immediate: true },
);

function handleTimeInput(event: Event): void {
  const value = (event.target as HTMLInputElement).value;
  isPrefilled.value = false;
  if (openings.value.length && value) {
    // a new time that was asked for says its opening as well
    if (isAskingAgain.value) {
      chosenOpening.value = (openingOf(value) ?? openings.value[0]!).key;
      isAskingAgain.value = false;
    }
    isOpeningPicked = true;
  }
  selected.value = value;
  emit("update:modelValue", value || null);
}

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
      <p v-if="leadTime !== null" class="text-sm text-sb-ink-muted">
        {{ wording("leadTimeHint", { minutes: leadTime }) }}
      </p>
      <p v-else-if="laterToday" aria-hidden="true" class="invisible text-sm">
        {{ wording("leadTimeHint", { minutes: 30 }) }}
      </p>
    </template>
    <!-- the room of the form above, so nothing below moves when it arrives -->
    <div v-else-if="room" class="grid grid-cols-[minmax(0,1fr)]">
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
          :model-value="room.openings[0]!.value"
          variant="cards"
          :legend="$t('order.deliveryTime.opening.legend')"
          :options="[...room.openings]"
        />
        <SbField
          id="delivery-time-room"
          :label="wording('wishedTime')"
          :hint="room.hint"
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
