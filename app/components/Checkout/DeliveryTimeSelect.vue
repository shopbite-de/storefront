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
  /**
   * `preselect`: the time is the earliest one filled in, nobody's choice.
   * `update:onlyToday`: the guest had chosen a later day and the shop takes
   * orders for today only by now (#694): what they choose instead is said to
   * be for today.
   */
  (e: "update:valid" | "preselect" | "update:onlyToday", value: boolean): void;
  /** The opening the time is in; null while a day has to be chosen (#694). */
  (e: "update:opening", key: number | null): void;
  /** The guest chose an opening or a time, not the preselection. */
  (e: "choose"): void;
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

// Times in the restaurant's time zone; a window running past midnight has
// min > max, which the time input allows (reversed range).
const {
  minTime,
  maxTime,
  isClosedToday,
  isHoliday,
  helperText,
  nextHelperText,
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
  isClosed,
  isOpenNow,
  isPreorder,
  needsDay,
  nextOpening,
  days,
  shownDay,
  openingsOfDay,
  describeTime,
  daysAhead,
  dayOf,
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
 * "Ready in about 15 minutes" is wrong for an order hours ahead (#687), and
 * for any order while the restaurant is closed (#702, #707).
 */
const isLaterToday = computed(
  () => isValid.value && (isForLater(selected.value) || isClosed.value),
);

/**
 * The line below the time; empty while the method is not known, and while
 * closed without a possible time: the minutes would be wrong.
 */
const leadTimeLine = computed(() => {
  if (leadTime.value === null) return "";
  if (isClosed.value && !isValid.value) return "";
  return isLaterToday.value
    ? wording("laterHint", { time: selected.value })
    : wording("leadTimeHint", { minutes: leadTime.value });
});
/** All it may become, also with the other method: its room (#702). */
const leadTimeLines = computed(() =>
  (["delivery", "pickup"] as const).flatMap((way) => [
    t(`order.fulfillment.${way}.leadTimeHint`, {
      minutes: leadTime.value ?? 30,
    }),
    t(`order.fulfillment.${way}.laterHint`, { time: "00:00" }),
  ]),
);

/** The sentence of both methods: on some phones one is a line longer. */
const afterOpeningTexts = computed(() => [
  t("order.fulfillment.delivery.afterOpening"),
  t("order.fulfillment.pickup.afterOpening"),
]);

/**
 * Said on this page: once the shop opens the box says that instead, and stays
 * as high (#707). Paused, or closed with nothing left today, it is only room.
 */
const wasForAfterOpening = ref(false);
watch(
  isForAfterOpening,
  (is) => {
    wasForAfterOpening.value ||= is;
  },
  { immediate: true },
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

watch(
  () => (shownDay.value === null ? null : chosenOpening.value),
  (key) => emit("update:opening", key),
  { flush: "sync" },
);

/** The chosen opening was one of a later day when the guest chose it. */
const isLaterDayChosen = ref(false);

/** The shipping method was known, so a change is another method. */
let wasMethodKnown = false;

/** What the guest chose here before a reload or on the way back (#653). */
const remembered = shallowRef<RememberedTime | null>(null);
let rememberedAtFirst: RememberedTime | null = null;
let dropsAtFirst = 0;
/** The guest chose an opening or a time on this page. */
let hasChosen = false;
/**
 * The guest typed the time (#708): no other one replaces it. While it is not
 * possible it stays, with the reason at the field.
 */
let isTyped = false;

/** How often the choice started anew: what was left before does not count. */
const startsAnew = ref(0);

/**
 * The shop's time is another than this device's (#682), and what is filled in
 * comes from that one: nothing the guest chose, so nothing to ask again for.
 * What was remembered may be possible after all, unless it was ordered or its
 * cart is gone meanwhile.
 */
function startAnew(): void {
  startsAnew.value++;
  if (hasChosen) {
    const key = chosenOpening.value;
    if (!isPreorder.value || key === null || isLaterDayChosen.value) return;
    now.value = shopNow();
    // the day chosen as "today" is another one: it stays possible, but the
    // guest did not choose that (#694)
    if (daysAhead(key) <= 0) return;
    chosenOpening.value = null;
    isOpeningPicked = true;
    isAskingAgain.value = true;
    formerTime = "";
    forgetTime();
    return clearSelected();
  }
  now.value = shopNow();
  if (timeDrops() !== dropsAtFirst) rememberedAtFirst = null;
  remembered.value = rememberedAtFirst;
  if (rememberedAtFirst) rememberTime(rememberedAtFirst);
  chosenOpening.value = null;
  isOpeningPicked = false;
  isAskingAgain.value = false;
  isPrefilled.value = true;
  followOpenings();
}
watch(shopTimeMoved, startAnew, { flush: "sync" });
// another cart: the time was chosen for the one before (#716)
watch(
  cartsGone,
  () => {
    hasChosen = false;
    isLaterDayChosen.value = false;
    announced.value = "";
    startAnew();
  },
  { flush: "sync" },
);

/**
 * No order moves to another day without the guest choosing that (#694): a
 * choice that lost its day stays kept until there is a new one, so a reload
 * of the page that asks for it asks again.
 */
const staysKept = () => isPreorder.value || isLaterDayChosen.value;

/** Of a later day the opening alone is a choice, also with the time emptied. */
const keptTime = () =>
  selected.value ||
  (isLaterDayChosen.value && isPreorder.value && firstSlotTime.value);

function keepChoice(): void {
  // nothing new is chosen yet
  if (isAskingAgain.value) return;
  const time = keptTime();
  if (chosenOpening.value === null || !time) forgetTime();
  // With one opening a day only a typed time is a choice (#716). After midnight
  // today may open once: an older choice must not outlive this one.
  else if (
    isTyped ||
    isPreorder.value ||
    opensAgain.value ||
    rememberedTime()
  ) {
    rememberTime({
      opening: chosenOpening.value,
      time,
      isFilledIn: !isTyped || !selected.value,
      ...(isLaterDayChosen.value && { isLaterDay: true }),
    });
  }
}

/**
 * Takes up the remembered choice, if its opening is still possible. Of a time
 * that was only filled in that is the opening: its earliest time follows the
 * clock and the shipping method as before the reload (#692). Returns whether
 * the time is settled with it.
 */
function takeUpRemembered(next: TodayOpening): boolean {
  if (!remembered.value) return false;
  const { opening: key, time, isFilledIn } = remembered.value;
  const opening = openings.value.find((left) => left.key === key);
  const isPossible = isFilledIn
    ? opening !== undefined
    : openingOf(time, key)?.key === key;
  const isLaterDay = remembered.value.isLaterDay === true;
  // "today" by a wrong device clock is another day by now
  if (!isLaterDay && daysAhead(key) > 0) {
    remembered.value = null;
    forgetTime();
    return false;
  }
  // the lead time that decides is not there yet; until it is, today's time
  // must not stand there for the one of a later day
  if (!isPossible && !isMethodKnown.value && !isLaterDay) return false;
  remembered.value = null;
  isLaterDayChosen.value = isLaterDay;
  const takeUp = () => {
    chosenOpening.value = key;
    isOpeningPicked = true;
    isTyped = !isFilledIn;
    // the times of a later day stand still
    isPrefilled.value = isFilledIn && !isLaterDay;
  };
  if (opening) {
    takeUp();
    setSelected(isPrefilled.value ? (firstSlotTime.value ?? "") : time);
    return false;
  }
  if (!staysKept()) forgetTime();
  // over since then: asked for again, like on an open page. In a shop that
  // takes orders for today only, a choice of the day before says nothing
  // about this one.
  if (!staysKept() && openingDay(key) !== openingDay(next.key)) return false;
  takeUp();
  isAskingAgain.value = true;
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
 * The same with one opening a day: the next one may be 16 hours away. With
 * orders for later days (#694) nothing is chosen while nothing is left today.
 */
function followOpenings(): void {
  const isMethodLoaded = !wasMethodKnown && isMethodKnown.value;
  wasMethodKnown ||= isMethodKnown.value;
  const [first] = openings.value;
  if (!first) {
    // what the guest chose comes back with its opening
    if (isOpeningPicked && selected.value) {
      isAskingAgain.value = true;
      formerTime = selected.value;
    }
    return clearSelected();
  }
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
    if (!staysKept()) forgetTime();
    return clearSelected();
  }
  if (!isOpeningPicked) {
    chosenOpening.value = nextOpening.value?.key ?? null;
    if (!nextOpening.value) return clearSelected();
  }
  if (!selected.value || isPrefilled.value) {
    setSelected(firstSlotTime.value ?? "");
    isPrefilled.value = true;
    isTyped = false;
  } else if (!isTyped && !isWithinWindow(selected.value)) {
    setSelected(slotFor(selected.value) ?? "");
  }
}

function pickOpening(key: number): void {
  hasChosen = true;
  isAskingAgain.value = false;
  isOpeningPicked = true;
  chosenOpening.value = key;
  // the times of a later day stand still: what is filled in is the choice
  isLaterDayChosen.value = daysAhead(key) > 0;
  isPrefilled.value = !isLaterDayChosen.value;
  isTyped = false;
  remembered.value = null;
  setSelected(firstSlotTime.value ?? "");
  keepChoice();
  emit("choose");
  if (isPreorder.value) {
    announced.value = t("order.detail.wishedDayTime", {
      day: describeTime(selected.value) ?? "",
      time: selected.value,
    });
  }
}

/** For a screen reader: a new day or opening comes with a new time. */
const announced = ref("");
const dayChoice = computed({
  get: () => (shownDay.value === null ? "" : String(shownDay.value)),
  set: (day) => {
    const first = openings.value.find(
      ({ key }) => String(openingDay(key)) === day,
    );
    if (first) pickOpening(first.key);
  },
});

/** What is left of the chosen day. */
const openingsToChoose = computed(() =>
  isPreorder.value ? openingsOfDay.value : openings.value,
);
const openingOptions = computed(() =>
  openingsToChoose.value.map((opening) => ({
    value: String(opening.key),
    ...describeOpening(opening),
  })),
);
/** One opening is no choice: it is set, and the field names its limits. */
const isOpeningChoice = computed(() => openingOptions.value.length > 1);
/**
 * As many cards as the day has had here. An opening may end while the guest is
 * about to press something further down: its card keeps the room until another
 * day is chosen, so the order button does not move under the finger (#745).
 * What was there by a guessed lead time or a wrong clock does not count.
 */
const openingsRoom = computed<{ of: string | null; count: number }>(
  (before) => {
    const [first] = openingsToChoose.value;
    const of =
      first && isMethodKnown.value
        ? `${openingDay(first.key)}/${startsAnew.value}`
        : null;
    const had = of !== null && before?.of === of ? before.count : 0;
    return { of, count: Math.max(had, openingsToChoose.value.length) };
  },
);
/** The line in the place of the cards, once one of them is left. */
const onlyLeft = computed(() => {
  const [only] = openingOptions.value;
  return only && !isOpeningChoice.value && openingsRoom.value.count > 1
    ? t("order.deliveryTime.opening.onlyLeft", {
        opening: only.label,
        times: only.description,
      })
    : null;
});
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

const openingsPlace = useTemplateRef<HTMLElement>("openingsPlace");
const onlyOpening = useTemplateRef<HTMLElement>("onlyOpening");
/** The line has the focus, so a screen reader reads it anyway. */
const isLineFocused = ref(false);
/** What of it was announced instead. */
let toldLeft = "";
// A card that goes does not take the focus with it. After `followOpenings`:
// what is asked for then is an alert, which needs no second message.
watch(
  () => openingOptions.value.map(({ value }) => value).join(),
  async () => {
    const focused = document.activeElement;
    const place = openingsPlace.value;
    const hadFocus = place !== null && place.contains(focused);
    isLineFocused.value = hadFocus && onlyLeft.value !== null;
    // not what a choice of the guest has just said
    if (announced.value === toldLeft) announced.value = "";
    toldLeft = "";
    if (onlyLeft.value && !hadFocus && !isAskingAgain.value) {
      announced.value = toldLeft = onlyLeft.value;
    }
    if (!hadFocus) return;
    const cards = [...place.querySelectorAll<HTMLElement>('[role="radio"]')];
    const after = cards.slice(cards.indexOf(focused as HTMLElement) + 1);
    await nextTick();
    if (focused?.isConnected) return;
    const isLeft = (card: HTMLElement) =>
      card.isConnected && !card.closest("[inert]");
    const next =
      onlyOpening.value ??
      cards.find(
        (card) => isLeft(card) && card.getAttribute("aria-checked") === "true",
      ) ??
      after.find(isLeft) ??
      cards.find(isLeft);
    next?.focus({ preventScroll: true });
  },
);

function handleTimeInput(event: Event): void {
  const value = (event.target as HTMLInputElement).value;
  hasChosen = true;
  isPrefilled.value = false;
  if (openings.value.length && value) {
    // a new time that was asked for says its opening as well
    if (isAskingAgain.value) {
      const left = openingsToChoose.value;
      const opening =
        left.find(({ key }) => openingOf(value, key)?.key === key) ?? left[0];
      // the day is gone: that comes first
      if (!opening) return;
      chosenOpening.value = opening.key;
      isLaterDayChosen.value = daysAhead(opening.key) > 0;
      isAskingAgain.value = false;
    }
    isOpeningPicked = true;
  }
  remembered.value = null;
  selected.value = value;
  isTyped = true;
  emit("update:modelValue", value || null);
  keepChoice();
  emit("choose");
}

// after hydration: the server does not know it
onMounted(() => {
  dropsAtFirst = timeDrops();
  remembered.value = rememberedAtFirst = rememberedTime();
  if (remembered.value) followOpenings();
});

/** A later day was chosen, and the shop takes orders for today only by now. */
const isDayLost = computed(() => {
  if (isPreorder.value) return false;
  const kept = remembered.value;
  if (kept)
    return (
      kept.isLaterDay === true &&
      !openings.value.some(({ key }) => key === kept.opening)
    );
  return (
    isLaterDayChosen.value &&
    chosenOpening.value !== null &&
    daysAhead(chosenOpening.value) !== 0
  );
});
/** Said until the page is left, so that nobody takes today for that day. */
const isOnlyToday = ref(false);
watch(
  [isDayLost, isPreorder],
  ([isLost, takesOtherDays]) => {
    if (isLost) isOnlyToday.value = true;
    else if (takesOtherDays) isOnlyToday.value = false;
  },
  { immediate: true },
);
watch(isOnlyToday, (is) => emit("update:onlyToday", is), { flush: "sync" });

/** A later day was chosen, and no day at all has a time left by now (#698). */
const lostDay = computed(() => {
  if (!isPreorder.value || openings.value.length) return null;
  const kept = remembered.value;
  const key = kept ? kept.opening : chosenOpening.value;
  const isLaterDay = kept ? kept.isLaterDay : isLaterDayChosen.value;
  return isLaterDay && key !== null ? dayOf(key) : null;
});
/** The day comes first: a time without one would be nobody's choice. */
const isDayMissing = computed(
  () =>
    isPreorder.value &&
    isAskingAgain.value &&
    openings.value.length > 0 &&
    shownDay.value === null,
);

/** What the guest is asked for when the choice is no longer possible. */
const chooseAgain = computed(() => {
  if (isDayLost.value) return t("order.deliveryTime.day.askForToday");
  if (!isPreorder.value || shownDay.value !== null) {
    return t("order.deliveryTime.chooseAgain");
  }
  return isLaterDayChosen.value
    ? t("order.deliveryTime.day.askForAnother")
    : t("order.deliveryTime.day.ask");
});

/** The opening the form will show once the hours are there. */
const expectedOpening = computed(() => {
  const all = room.value?.openings ?? [];
  const key = String(remembered.value?.opening);
  return all.find(({ value }) => value === key) ?? all[0];
});
/** And how many that day has: of the remembered choice, else the first. */
const expectedCount = computed(() => {
  const days = room.value?.days;
  if (!days) return 0;
  const kept = remembered.value;
  const day = kept ? openingDay(kept.opening) : days.preselected;
  return days.openingDays.filter((one) => one === day).length;
});

// Presets: the base components and plain text instead of badges (#443).
</script>

<template>
  <div class="flex flex-col gap-3 font-body text-sb-ink">
    <p
      v-if="isOpeningHoursLoaded && lostDay"
      role="alert"
      class="flex gap-3 rounded-sb-control border-[1.5px] border-sb-danger p-4 text-sm"
    >
      <span class="font-bold text-sb-danger" aria-hidden="true">!</span>
      <span>{{ $t("order.deliveryTime.day.gone", { day: lostDay }) }}</span>
    </p>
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
      <OrderSteadyText
        v-if="isForAfterOpening || wasForAfterOpening"
        role="status"
        class="rounded-sb-control bg-sb-muted p-4"
        :class="{ invisible: !isForAfterOpening && !isOpenNow }"
        :texts="afterOpeningTexts"
        >{{
          isForAfterOpening
            ? wording("afterOpening")
            : isOpenNow
              ? $t("order.deliveryTime.openNow")
              : ""
        }}</OrderSteadyText
      >
      <p
        v-if="isAskingAgain && openings.length && !onlyLeft"
        role="alert"
        class="flex gap-3 rounded-sb-control border-[1.5px] border-sb-danger p-4 text-sm"
      >
        <span class="font-bold text-sb-danger" aria-hidden="true">!</span>
        <span>{{ chooseAgain }}</span>
      </p>
      <p
        v-else-if="isOnlyToday"
        :role="openings.length ? undefined : 'alert'"
        class="rounded-sb-control bg-sb-muted p-4 text-sm"
      >
        {{ $t("order.deliveryTime.day.noOther") }}
        <template v-if="openings.length">{{
          $t("order.deliveryTime.day.isForToday")
        }}</template>
      </p>
      <template v-if="isPreorder && days.length">
        <CheckoutDaySelect
          v-model="dayChoice"
          :options="days"
          :is-today-over="needsDay"
        />
      </template>
      <p role="status" class="sr-only">{{ announced }}</p>
      <div
        v-if="openingsRoom.count > 1"
        ref="openingsPlace"
        class="grid grid-cols-[minmax(0,1fr)] items-start"
      >
        <SbChoiceGroup
          v-if="isOpeningChoice"
          v-model="openingChoice"
          class="col-start-1 row-start-1"
          variant="cards"
          :legend="$t('order.deliveryTime.opening.legend')"
          :options="openingOptions"
        />
        <!-- the alert stands here too: above, it would push the rest down -->
        <p
          v-else-if="onlyLeft"
          ref="onlyOpening"
          tabindex="-1"
          :role="isAskingAgain && !isLineFocused ? 'alert' : undefined"
          class="col-start-1 row-start-1 flex items-center gap-3 self-stretch rounded-sb-control border-[1.5px] p-4 text-sm focus:outline-none"
          :class="
            isAskingAgain
              ? 'border-sb-danger'
              : 'justify-center border-dashed border-sb-line text-center text-sb-ink-muted'
          "
        >
          <span
            v-if="isAskingAgain"
            class="font-bold text-sb-danger"
            aria-hidden="true"
            >!</span
          >
          <span
            ><template v-if="isAskingAgain">{{ chooseAgain }}{{ " " }}</template
            >{{ onlyLeft }}</span
          >
        </p>
        <CheckoutOpeningsRoom
          v-if="openingOptions.length < openingsRoom.count"
          :count="openingsRoom.count"
        />
      </div>
      <SbField
        id="delivery-time"
        :label="wording('wishedTime')"
        :hint="
          validationError
            ? undefined
            : isDayMissing
              ? $t('order.deliveryTime.day.first')
              : helperText
        "
        :error="validationError ?? undefined"
      >
        <template v-if="nextHelperText" #hint>
          <OrderSteadyText tag="span" :texts="[nextHelperText]">{{
            helperText
          }}</OrderSteadyText>
        </template>
        <!-- the room of the hint: a typed time may get too early by itself -->
        <template #error>
          <OrderSteadyText tag="span" class="min-w-0 flex-1 leading-[19.5px]">
            {{ validationError }}
            <template #reserve>
              <span class="-ml-5 block text-[13px] font-normal">{{
                nextHelperText ?? helperText
              }}</span>
            </template>
          </OrderSteadyText>
        </template>
        <template #default="{ id, describedBy, invalid }">
          <ClientOnly>
            <input
              :id="id"
              type="time"
              :min="minTime ?? undefined"
              :max="maxTime ?? undefined"
              step="300"
              :value="selected"
              :disabled="isClosedToday || isDayMissing"
              :aria-describedby="describedBy"
              :aria-invalid="invalid || undefined"
              class="min-h-[50px] w-full max-w-48 rounded-sb-control border-[1.5px] border-sb-control bg-sb-surface px-3.5 font-body text-lg font-semibold text-sb-ink tabular-nums focus-visible:outline-3 focus-visible:outline-offset-1 focus-visible:outline-sb-focus disabled:opacity-60 aria-invalid:border-sb-danger"
              @input="handleTimeInput"
            />
          </ClientOnly>
        </template>
      </SbField>
      <OrderSteadyText
        v-if="leadTime !== null || !isMethodKnown"
        class="text-sm text-sb-ink-muted"
        :texts="leadTimeLines"
        >{{ leadTimeLine }}</OrderSteadyText
      >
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
        <OrderSteadyText
          v-if="room.isForAfterOpening"
          class="p-4"
          :texts="afterOpeningTexts"
        />
        <template v-if="room.days">
          <SbField
            id="delivery-day-room"
            :label="$t('order.deliveryTime.day.legend')"
            :hint="room.days.hint"
          >
            <span class="block min-h-[50px]" />
          </SbField>
          <div v-if="expectedCount > 1" class="grid">
            <CheckoutOpeningsRoom :count="expectedCount" />
          </div>
        </template>
        <SbChoiceGroup
          v-else-if="room.openings.length > 1"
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
        <OrderSteadyText class="text-sm" :texts="leadTimeLines" />
      </div>
    </div>
    <p v-else class="text-sm text-sb-ink-muted" aria-busy="true">
      {{ $t("order.deliveryTime.hoursLoading") }}
    </p>
  </div>
</template>
