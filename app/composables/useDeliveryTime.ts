import { computed, type Ref } from "vue";
import { shopLocale } from "#shopbite-locale";
import type { ServiceSchedule, ShopConfig } from "../../shared/domain";
import type { TodayOpening, WishedTimeWindow } from "../utils/restaurantTime";
import {
  instantIn,
  orderOpenings,
  slotIn,
  type OrderOpening,
} from "../utils/orderDays";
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
 *
 * While the restaurant takes orders for later days (`preorderDays`, #694)
 * the openings of those days follow today's. The same `HH:MM` is possible on
 * several of them, so a time means the one in the `chosen` opening. The next
 * day is never chosen by itself: with nothing left today, `needsDay`.
 */
export function useDeliveryTime(
  now: Ref<Date>,
  chosen?: Readonly<Ref<number | null>>,
  given?: Readonly<Ref<ServiceSchedule | null>>,
) {
  const { leadTime, kitchenTime, fulfillment } = useShippingLeadTime();
  const schedule = given ?? useServiceSchedule().schedule;
  const { t } = useI18n();
  const wording = (key: string) =>
    t(`order.fulfillment.${fulfillment.value}.${key}`);

  const { data: config } = useNuxtData<ShopConfig>(SHOP_CONFIG_KEY);
  const preorderDays = computed(() => config.value?.preorderDays ?? 0);
  const isPreorder = computed(() => preorderDays.value > 0);
  /**
   * Hours, holidays and configuration are there. A failed request empties hours
   * and holidays; of the configuration the last good answer stays.
   */
  const isKnown = computed(() => Boolean(schedule.value && config.value));
  const openings = computed<readonly (TodayOpening | OrderOpening)[]>(() => {
    if (!schedule.value) return [];
    return isPreorder.value
      ? orderOpenings(
          now.value,
          schedule.value,
          kitchenTime.value,
          preorderDays.value,
        )
      : openingsToday(now.value, schedule.value, leadTime.value);
  });
  const isLaterDay = (opening: TodayOpening | OrderOpening) =>
    "day" in opening && opening.day > 0;
  /** The one an order is for as long as the guest chooses none. */
  const nextOpening = computed(() =>
    openings.value.find((opening) => !isLaterDay(opening)),
  );
  /** Nothing is left today, but on a later day. */
  const needsDay = computed(
    () => openings.value.length > 0 && !nextOpening.value,
  );

  /** How many days after today an opening began; NaN before the hours load. */
  const daysAhead = (key: number) =>
    schedule.value
      ? openingDay(key) -
        Date.parse(restaurantNow(now.value, schedule.value.timeZone).date) /
          86_400_000
      : NaN;

  /** The day of the chosen opening, while it has one left. */
  const shownDay = computed<number | null>(() => {
    const key = chosen?.value ?? null;
    const day = key === null ? null : openingDay(key);
    return openings.value.some((opening) => openingDay(opening.key) === day)
      ? day
      : null;
  });
  const openingsOfDay = computed(() =>
    openings.value.filter(({ key }) => openingDay(key) === shownDay.value),
  );

  const choice = computed<WishedTimeWindow | null>(() => {
    const own = openings.value.find(({ key }) => key === chosen?.value);
    if (own) return own;
    if (openings.value.length) {
      if (!isPreorder.value) return openings.value[0]!;
      const isUnchosen = (chosen?.value ?? null) === null;
      return (isUnchosen ? nextOpening.value : openingsOfDay.value[0]) ?? null;
    }
    if (!schedule.value) return null;
    const today = wishedTimeWindow(now.value, schedule.value, leadTime.value);
    // a method that takes a whole day
    return isPreorder.value && today.kind === "open"
      ? { kind: "none_left" }
      : today;
  });

  /** Today has several openings: only then the checkout says more (#653). */
  const opensAgain = computed(
    () =>
      schedule.value !== null && opensSeveralTimes(now.value, schedule.value),
  );
  /** Closed now: no text says "in about 30 minutes" (#702, #707). */
  const isClosed = computed(
    () => schedule.value !== null && isClosedAt(now.value, schedule.value),
  );
  /**
   * Closed now, and the order is for an opening of today still to come. Not
   * while ordering is paused: nobody can order now for later then.
   */
  const isForAfterOpening = computed(
    () =>
      (opensAgain.value || isPreorder.value) &&
      config.value?.acceptsOrders !== false &&
      openings.value.length > 0 &&
      isClosed.value,
  );

  /** Open now, and the restaurant takes orders. */
  const isOpenNow = computed(
    () =>
      schedule.value !== null &&
      !isClosed.value &&
      config.value?.acceptsOrders !== false,
  );

  /** "Heute Mittag" and "bis 14:30 Uhr", for the choice between openings. */
  function describeOpening(opening: TodayOpening | OrderOpening) {
    const { ready, span, earliest } = opening;
    const to = formatClosing(span.closes);
    if (isLaterDay(opening)) {
      return {
        label: t(`order.deliveryTime.day.${partOfDay(span)}`),
        description: t("order.deliveryTime.opening.range", {
          from: formatClock(earliest),
          to,
        }),
      };
    }
    const from = formatClock(span.opens);
    return {
      label: t(`order.deliveryTime.opening.${partOfDay(span)}`),
      description:
        ready > span.opens
          ? t("order.deliveryTime.opening.until", { to })
          : t("order.deliveryTime.opening.range", { from, to }),
    };
  }

  const isTaken = (opening: TodayOpening | OrderOpening, minutes: number) =>
    "from" in opening
      ? instantIn(opening, minutes, schedule.value!.timeZone) !== null
      : takesTime(opening, minutes);

  /**
   * The opening left in which the server would take this time; with orders
   * for later days only the one named by `key`, else the chosen one.
   */
  function openingOf(time: string, key = chosen?.value ?? undefined) {
    return openings.value.find((opening) => {
      if (isPreorder.value && opening.key !== key) return false;
      const minutes = minutesInWindow(time, opening.earliest, opening.latest);
      return minutes !== null && isTaken(opening, minutes);
    });
  }

  const dayName = (date: string) => longDay(date, shopLocale.language);
  /** "Samstag, 2. Januar": the day an opening began, also one that is gone. */
  const dayOf = (key: number) =>
    dayName(new Date(openingDay(key) * 86_400_000).toISOString().slice(0, 10));

  /**
   * "am Samstag, 2. Januar"; a time after midnight is on the next day, in
   * the night of the day the guest chose.
   */
  const describeLaterDay = ({ date }: OrderOpening, minutes: number) =>
    minutes < MINUTES_PER_DAY
      ? t("order.deliveryTime.day.on", { day: dayName(date) })
      : t("order.deliveryTime.day.inTheNightTo", {
          day: dayName(shiftDate(date, 1)),
        });

  /** The days with an opening left, for the choice between them. */
  const days = computed(() =>
    openings.value.flatMap((opening, index) => {
      const day = openingDay(opening.key);
      const before = openings.value[index - 1];
      if (!("day" in opening) || (before && openingDay(before.key) === day)) {
        return [];
      }
      const date = dayName(opening.date);
      const label =
        opening.day < 0
          ? t("order.deliveryTime.opening.night")
          : opening.day === 0
            ? t("order.deliveryTime.day.today")
            : opening.day === 1
              ? t("order.deliveryTime.day.tomorrow", { date })
              : date;
      return [{ value: String(day), label }];
    }),
  );
  /** The most openings one of the days has: the choice keeps their room. */
  const mostOpenings = computed(() =>
    Math.max(
      0,
      ...days.value.map(
        ({ value }) =>
          openings.value.filter(({ key }) => String(openingDay(key)) === value)
            .length,
      ),
    ),
  );
  /** The longest `describeTime()` may become: its line keeps that room. */
  const longestDescription = computed(() =>
    openings.value
      .flatMap((opening) =>
        "day" in opening && opening.day > 0
          ? [describeLaterDay(opening, opening.latest)]
          : [],
      )
      .reduce(
        (longest, one) => (one.length > longest.length ? one : longest),
        "",
      ),
  );

  /** "heute Abend", for a time in one of the openings left. */
  function describeTime(time: string): string | null {
    const opening = openingOf(time);
    const minutes =
      opening && minutesInWindow(time, opening.earliest, opening.latest);
    if (!opening || minutes === null || minutes === undefined) return null;
    if ("day" in opening && opening.day > 0) {
      return describeLaterDay(opening, minutes);
    }
    return t(`order.deliveryTime.chosen.${partOfDayAt(minutes)}`);
  }

  /** The first time the restaurant could have the order ready now. */
  const earliestLeft = computed<string | null>(() => {
    const [first] = openings.value;
    const slot = first ? slotFrom(first, first.earliest) : null;
    return slot === null ? null : formatClock(slot);
  });
  /** Its day, "heute" too, while there are several to choose from (#694). */
  const earliestDay = computed<string | null>(() => {
    const [first] = openings.value;
    if (!first || !("day" in first)) return null;
    const slot = slotFrom(first, first.earliest) ?? 0;
    const date = shiftDate(first.date, slot < MINUTES_PER_DAY ? 0 : 1);
    return date === restaurantNow(now.value, schedule.value!.timeZone).date
      ? t("order.deliveryTime.day.todayInText")
      : dayName(date);
  });

  /** The first slot of an opening at or after `minutes`. */
  function slotFrom(opening: TodayOpening | OrderOpening, minutes: number) {
    return "from" in opening
      ? slotIn(opening, minutes, schedule.value!.timeZone)
      : firstSlot(minutes, opening.latest);
  }

  /** The hint of an opening that is not the next one: the guest chose it. */
  const describeRange = (opening: TodayOpening | OrderOpening) =>
    t("order.deliveryTime.opening.possible", {
      from: formatClock(
        isPreorder.value
          ? (slotFrom(opening, opening.earliest) ?? opening.earliest)
          : opening.earliest,
      ),
      to: formatClosing(opening.span.closes),
    });

  /** The open window with at least one slot on the grid. */
  const open = computed(() => {
    const current = choice.value;
    if (current?.kind !== "open") return null;
    if ("from" in current) return current;
    return firstSlot(current.earliest, current.latest) === null
      ? null
      : current;
  });

  /** `undefined` until opening hours and holidays are loaded. */
  const isHoliday = computed<boolean | undefined>(() => {
    if (needsDay.value) return false;
    return choice.value ? choice.value.kind === "holiday" : undefined;
  });

  const minTime = computed<string | null>(() =>
    open.value ? formatClock(open.value.earliest) : null,
  );
  const maxTime = computed<string | null>(() =>
    open.value ? formatClock(open.value.latest) : null,
  );

  const isClosedToday = computed<boolean>(() => open.value === null);

  const helperText = computed<string>(() => {
    const current = choice.value;
    if (isPreorder.value && openings.value.length) {
      return open.value
        ? describeRange(open.value as OrderOpening)
        : t("order.deliveryTime.day.first");
    }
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

  /**
   * The longest `helperText` may become: once the first possible time lies
   * after the opening (#702), by the clock or a slower method (#707). Its line
   * keeps that room. With several openings always the first one's, also while
   * a later one is chosen: that hint is short, and the choice of it must not
   * give the room back.
   */
  const nextHelperText = computed<string | null>(() => {
    const [first] = openings.value;
    if (!open.value || !first || isPreorder.value) return null;
    const { ready, span } = first;
    if (ready > span.opens && open.value === first) return null;
    const from = formatClock(Math.max(span.opens, 0));
    return t("order.deliveryTime.earliestToday", {
      time: from,
      range: `${from} – ${formatClosing(span.closes)}`,
    });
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
    const slot = slotFrom(open.value as TodayOpening, open.value.earliest);
    return slot === null ? null : formatClock(slot);
  });

  /** Not one that the clock skips in the night it is set forward. */
  const isOnClock = (minutes: number) =>
    !open.value ||
    !("from" in open.value) ||
    instantIn(open.value as OrderOpening, minutes, schedule.value!.timeZone) !==
      null;

  /** Whether a chosen time lies in the window. */
  function isWithinWindow(time: string): boolean {
    const minutes = minutesOf(time);
    return (
      minutes !== null &&
      open.value !== null &&
      minutes >= open.value.earliest &&
      minutes <= open.value.latest &&
      isOnClock(minutes)
    );
  }

  /** A chosen time moved into the window, on the grid. */
  function slotFor(time: string): string | null {
    if (!open.value) return null;
    const { earliest, latest } = open.value;
    const minutes = minutesOf(time) ?? earliest;
    const clamped = Math.min(Math.max(minutes, earliest), latest);
    const opening = open.value as TodayOpening;
    const slot = slotFrom(opening, clamped) ?? slotFrom(opening, earliest);
    return slot === null ? null : formatClock(slot);
  }

  /**
   * A time of last night's opening from before midnight, which has passed:
   * read as one of today it would be after the opening's end.
   */
  function isBeforeMidnight(time: string): boolean {
    const [last] = openings.value;
    if (!last || last !== open.value || last.span.opens >= 0) return false;
    const minutes = minutesInWindow(time, 0, MINUTES_PER_DAY) ?? 0;
    return minutes >= last.span.opens + MINUTES_PER_DAY;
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
    if (isBeforeMidnight(selectedTime)) {
      return t("order.deliveryTime.passed", { time: minTime.value ?? "" });
    }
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
    if (!isOnClock(minutes)) return t("order.deliveryTime.invalidTime");
    return null;
  }

  /**
   * A chosen time as the order's wished time: its service date (tomorrow
   * for a time past midnight in a window running into the night) and
   * `HH:MM`; `null` outside `HH:MM` and for a time in none of the openings
   * left: the checkout asks for a new one then.
   */
  function wishedTimeFor(
    time: string,
    key?: number,
  ): { date: string; time: string } | null {
    const opening = openingOf(time, key);
    const minutes = opening
      ? minutesInWindow(time, opening.earliest, opening.latest)
      : null;
    if (!opening || minutes === null || !schedule.value) return null;
    const today =
      "date" in opening
        ? opening.date
        : restaurantNow(now.value, schedule.value.timeZone).date;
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
    return (
      minutesUntilKitchen(
        order,
        leadTime.value,
        timeZone,
        now.value,
        schedule.value,
      ) > 0
    );
  }

  return {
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
    wishedTimeFor,
    isForLater,
    openings,
    openingOf,
    describeOpening,
    describeRange,
    describeTime,
    earliestLeft,
    earliestDay,
    isPreorder,
    preorderDays,
    isKnown,
    daysAhead,
    dayOf,
    needsDay,
    nextOpening,
    days,
    shownDay,
    openingsOfDay,
    mostOpenings,
    longestDescription,
    opensAgain,
    isForAfterOpening,
    isClosed,
    isOpenNow,
  };
}
