import { computed, type Ref } from "vue";
import { shopLocale } from "#shopbite-locale";
import type { ServiceSchedule, ShopConfig } from "../../shared/domain";
import type { TodayOpening, WishedTimeWindow } from "../utils/restaurantTime";
import { SHOP_CONFIG_KEY } from "./useShopConfig";

/** A weekday (1 = Monday … 7 = Sunday) written out in the shop's locale. */
function longWeekday(weekday: number): string {
  // 1 January 2024 was a Monday
  return new Intl.DateTimeFormat(shopLocale.language, {
    weekday: "long",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(2024, 0, weekday)));
}

/**
 * The wished time choice of the checkout ("Wann?"): the window in which
 * the guest can choose a time now, in the restaurant's time zone, after the
 * lead time of the selected shipping method (shopbite#6, 30 minutes until
 * it is known), never on a holiday. Within today's spans only (yesterday's
 * late-night span included), as the ShopBite plugin accepts an order;
 * times are `HH:MM` on the 5-minute grid, and a window running past
 * midnight ends at e.g. 01:30 (the time input's min > max).
 *
 * `openings` are all openings of today that are left (#653), and the window
 * is the one `chosen` names (`TodayOpening.key`), else the first. `given` replaces the schedule the
 * page has loaded (`useDeliveryTimeRoom`).
 */
export function useDeliveryTime(
  now: Ref<Date>,
  chosen?: Readonly<Ref<number | null>>,
  given?: Readonly<Ref<ServiceSchedule | null>>,
) {
  const { leadTime, fulfillment } = useShippingLeadTime();
  const schedule = given ?? useServiceSchedule().schedule;
  const { t } = useI18n();
  const wording = (key: string) =>
    t(`order.fulfillment.${fulfillment.value}.${key}`);

  const { data: config } = useNuxtData<ShopConfig>(SHOP_CONFIG_KEY);
  const openings = computed<readonly TodayOpening[]>(() =>
    schedule.value
      ? openingsToday(now.value, schedule.value, leadTime.value)
      : [],
  );

  const choice = computed<WishedTimeWindow | null>(
    () =>
      openings.value.find(({ key }) => key === chosen?.value) ??
      openings.value[0] ??
      (schedule.value
        ? wishedTimeWindow(now.value, schedule.value, leadTime.value)
        : null),
  );

  /** Today has several openings: only then the checkout says more (#653). */
  const opensAgain = computed(
    () =>
      schedule.value !== null && opensSeveralTimes(now.value, schedule.value),
  );
  /**
   * Closed now, and the order is for an opening of today still to come. Not
   * while ordering is paused: nobody can order now for later then.
   */
  const isForAfterOpening = computed(
    () =>
      opensAgain.value &&
      config.value?.acceptsOrders !== false &&
      openings.value.length > 0 &&
      isClosedAt(now.value, schedule.value!),
  );

  /** "Heute Mittag" and "bis 14:30 Uhr", for the choice between openings. */
  function describeOpening({ ready, span }: TodayOpening) {
    const from = formatClock(span.opens);
    const to = formatClosing(span.closes);
    return {
      label: t(`order.deliveryTime.opening.${partOfDay(span)}`),
      description:
        ready > span.opens
          ? t("order.deliveryTime.opening.until", { to })
          : t("order.deliveryTime.opening.range", { from, to }),
    };
  }

  /** The opening left in which the server would take this time. */
  function openingOf(time: string): TodayOpening | undefined {
    return openings.value.find((opening) => {
      const minutes = minutesInWindow(time, opening.earliest, opening.latest);
      return minutes !== null && takesTime(opening, minutes);
    });
  }

  /** "heute Abend", for a time in one of the openings left. */
  function describeTime(time: string): string | null {
    const opening = openingOf(time);
    const minutes =
      opening && minutesInWindow(time, opening.earliest, opening.latest);
    if (!opening || minutes === null || minutes === undefined) return null;
    return t(`order.deliveryTime.chosen.${partOfDayAt(minutes)}`);
  }

  /** The first time the restaurant could have the order ready now. */
  const earliestLeft = computed<string | null>(() => {
    const [first] = openings.value;
    const slot = first ? firstSlot(first.earliest, first.latest) : null;
    return slot === null ? null : formatClock(slot);
  });

  /** The hint of an opening that is not the next one: the guest chose it. */
  const describeRange = ({ earliest, span }: TodayOpening) =>
    t("order.deliveryTime.opening.possible", {
      from: formatClock(earliest),
      to: formatClosing(span.closes),
    });

  /** The open window with at least one slot on the grid. */
  const open = computed(() => {
    const current = choice.value;
    if (current?.kind !== "open") return null;
    return firstSlot(current.earliest, current.latest) === null
      ? null
      : current;
  });

  /** `undefined` until opening hours and holidays are loaded. */
  const isHoliday = computed<boolean | undefined>(() =>
    choice.value ? choice.value.kind === "holiday" : undefined,
  );

  const minTime = computed<string | null>(() =>
    open.value ? formatClock(open.value.earliest) : null,
  );
  const maxTime = computed<string | null>(() =>
    open.value ? formatClock(open.value.latest) : null,
  );

  const isClosedToday = computed<boolean>(() => open.value === null);

  const helperText = computed<string>(() => {
    const current = choice.value;
    if (!current) return t("order.deliveryTime.loading");
    switch (current.kind) {
      case "holiday":
        return t("order.deliveryTime.holiday");
      case "closing_day":
        return t("order.deliveryTime.closingDay", {
          weekday: longWeekday(current.weekday),
        });
      case "none_left":
        return wording("noneLeftToday");
    }
    if (!open.value) {
      return wording("noneAvailableNow");
    }
    const { ready, span } = current;
    // today's part: a span carried over from last night starts at 00:00
    const range = `${formatClock(Math.max(span.opens, 0))} – ${formatClosing(span.closes)}`;
    const later = openings.value.slice(1).find((other) => other === current);
    if (later) return describeRange(later);
    if (ready <= span.opens)
      return t("order.deliveryTime.nextPeriod", { range });
    return t(
      ready < MINUTES_PER_DAY
        ? "order.deliveryTime.earliestToday"
        : "order.deliveryTime.earliest",
      { time: formatClock(ready), range },
    );
  });

  /** The chosen time as minutes of the window, `null` outside `HH:MM`. */
  function minutesOf(time: string): number | null {
    return open.value
      ? minutesInWindow(time, open.value.earliest, open.value.latest)
      : null;
  }

  /** The first slot of the window, to prefill the choice. */
  const firstSlotTime = computed<string | null>(() => {
    if (!open.value) return null;
    const slot = firstSlot(open.value.earliest, open.value.latest);
    return slot === null ? null : formatClock(slot);
  });

  /** Whether a chosen time lies in the window. */
  function isWithinWindow(time: string): boolean {
    const minutes = minutesOf(time);
    return (
      minutes !== null &&
      open.value !== null &&
      minutes >= open.value.earliest &&
      minutes <= open.value.latest
    );
  }

  /** A chosen time moved into the window, on the grid. */
  function slotFor(time: string): string | null {
    if (!open.value) return null;
    const { earliest, latest } = open.value;
    const minutes = minutesOf(time) ?? earliest;
    const clamped = Math.min(Math.max(minutes, earliest), latest);
    const slot = firstSlot(clamped, latest) ?? firstSlot(earliest, latest);
    return slot === null ? null : formatClock(slot);
  }

  /**
   * A human-readable error for a chosen time, or null if it is valid (or
   * empty).
   */
  function validate(selectedTime: string | null | undefined): string | null {
    if (!selectedTime) return null;
    if (!/^\d{2}:\d{2}$/.test(selectedTime)) {
      return t("order.deliveryTime.invalidFormat");
    }
    if (!open.value) return helperText.value;
    const minutes = minutesOf(selectedTime);
    if (minutes === null) return t("order.deliveryTime.invalidTime");
    if (minutes < open.value.earliest) {
      return t("order.deliveryTime.tooEarly", { time: minTime.value ?? "" });
    }
    if (minutes > open.value.latest) {
      return t("order.deliveryTime.tooLate", {
        time: formatClosing(open.value.latest),
      });
    }
    if (minutes % WISHED_TIME_STEP !== 0) {
      return t("order.deliveryTime.notOnGrid");
    }
    return null;
  }

  /**
   * A chosen time as the order's wished time: its service date (tomorrow
   * for a time past midnight in a window running into the night) and
   * `HH:MM`; `null` outside `HH:MM` and for a time in none of the openings
   * left: the checkout asks for a new one then.
   */
  function wishedTimeFor(time: string): { date: string; time: string } | null {
    const opening = openingOf(time);
    const minutes = opening
      ? minutesInWindow(time, opening.earliest, opening.latest)
      : null;
    if (minutes === null || !schedule.value) return null;
    const today = restaurantNow(now.value, schedule.value.timeZone).date;
    return {
      date: minutes >= MINUTES_PER_DAY ? shiftDate(today, 1) : today,
      time: formatClock(minutes % MINUTES_PER_DAY),
    };
  }

  /**
   * Whether the kitchen need not start yet with an order for this time, as
   * the order's own page will say it (`minutesUntilKitchen`).
   */
  function isForLater(time: string): boolean {
    const wished = wishedTimeFor(time);
    const minutes = wished && minutesInWindow(wished.time, 0, MINUTES_PER_DAY);
    if (!wished || minutes === null || !schedule.value) return false;
    const order = {
      placedAt: now.value.toISOString(),
      wishedTime: { date: wished.date, time: { minutes } },
    };
    const { timeZone } = schedule.value;
    return minutesUntilKitchen(order, leadTime.value, timeZone, now.value) > 0;
  }

  return {
    minTime,
    maxTime,
    isClosedToday,
    isHoliday,
    helperText,
    firstSlotTime,
    isWithinWindow,
    slotFor,
    validate,
    wishedTimeFor,
    isForLater,
    openings,
    openingOf,
    describeOpening,
    describeRange,
    describeTime,
    earliestLeft,
    opensAgain,
    isForAfterOpening,
  };
}
