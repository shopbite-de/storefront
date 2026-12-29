/**
 * Orders for a later day (#694): the openings of today and of the next days
 * with the times a guest can wish for, and the moment such a time names. By
 * the rule of the ShopBite plugin (`OrderingWindow`), so whatever is offered
 * here is accepted there; `test/unit/orderDays.spec.ts` compares the two.
 * Used by the checkout and by the server's check. Pure, like
 * `restaurantTime.ts`; only the checkout loads it.
 *
 * - The day of a time is the day its opening began: 00:30 in Friday's
 *   18:00 to 02:00 is Friday's.
 * - Today from the opening time on, and not before now plus the lead time (5
 *   minutes of grace); on a later day from the opening time plus the lead
 *   time, without grace, because those times stand still.
 * - Opening hours are what the clock on the wall shows, lead times are real
 *   minutes. A time the clock skips is none; one that comes twice means the
 *   first pass at which the order can be ready.
 */
import type { CalendarDate, ServiceSchedule } from "../../shared/domain";
import {
  DEFAULT_LEAD_MINUTES,
  isHolidayOn,
  MINUTES_PER_DAY,
  minutesSince,
  openingKey,
  READ_AS_TODAY_MINUTES,
  readyMinutes,
  restaurantNow,
  servicePeriodsOn,
  serviceSpans,
  shiftDate,
  weekdayOfDate,
  WISHED_TIME_STEP,
  type ServiceSpan,
  type TodayOpening,
} from "./restaurantTime";

/** The plugin's limit; a larger number from the backend counts as this. */
export const MAX_PREORDER_DAYS = 14;

/**
 * An opening in which the guest can wish for a time. All minutes count from
 * today's midnight: 18:00 the day after tomorrow is 2 × 1440 + 1080.
 */
export type OrderOpening = TodayOpening &
  Readonly<{
    /** Days from today to the day it began; -1: last night's. */
    day: number;
    /** The first instant (ms) at which an order in it can be wished for. */
    from: number;
  }>;

const MINUTE_MS = 60_000;
const DAY_MS = MINUTES_PER_DAY * MINUTE_MS;

/** How far the wall clock is ahead of UTC at an instant, in ms. */
const offsetAt = (at: number, timeZone: string) => {
  const here = restaurantNow(new Date(at), timeZone);
  return (
    Date.parse(here.date) +
    here.minutes * MINUTE_MS -
    Math.floor(at / MINUTE_MS) * MINUTE_MS
  );
};

/**
 * The instants at which the clock shows a time, `minutes` after the midnight
 * of `date`: one, two in the hour that comes twice, none in the one that is
 * skipped. `instead` is as much later as the clock then skips.
 */
function instantsOf(date: CalendarDate, minutes: number, timeZone: string) {
  const wall = Date.parse(date) + minutes * MINUTE_MS;
  const [before, after] = [-DAY_MS, DAY_MS].map(
    (away) => wall - offsetAt(wall + away, timeZone),
  ) as [number, number];
  return {
    times: [...new Set([before, after])]
      .filter((at) => at + offsetAt(at, timeZone) === wall)
      .sort((a, b) => a - b),
    instead: before,
  };
}

/** The instant of a wished time in an opening; null when it is not possible. */
export function instantIn(
  opening: OrderOpening,
  minutes: number,
  today: CalendarDate,
  timeZone: string,
): number | null {
  const { day, ready, earliest, latest, span, from } = opening;
  const first =
    day > 0 ? earliest : Math.max(span.opens, ready - WISHED_TIME_STEP);
  if (minutes < first || minutes > latest) return null;
  return (
    instantsOf(today, minutes, timeZone).times.find((at) => at >= from) ?? null
  );
}

/**
 * The first time on the grid at or after `minutes` that the guest can choose
 * in an opening; null when there is none.
 */
export function slotIn(
  opening: OrderOpening,
  minutes: number,
  today: CalendarDate,
  timeZone: string,
): number | null {
  const start = Math.max(minutes, opening.earliest);
  let slot = Math.ceil(start / WISHED_TIME_STEP) * WISHED_TIME_STEP;
  for (; slot <= opening.latest; slot += WISHED_TIME_STEP) {
    if (instantIn(opening, slot, today, timeZone) !== null) return slot;
  }
  return null;
}

/**
 * Today's opening ends before a time of the coming night that its comment,
 * which has no date, could not tell from one of last night (`openingsToday`).
 * An order for a later day carries its date.
 */
function readableToday(span: ServiceSpan, now: number): ServiceSpan {
  const last = now + MINUTES_PER_DAY - READ_AS_TODAY_MINUTES;
  if (span.closes <= Math.max(last, MINUTES_PER_DAY)) return span;
  return {
    ...span,
    closes: Math.max(
      last - (last % WISHED_TIME_STEP),
      MINUTES_PER_DAY - WISHED_TIME_STEP,
    ),
  };
}

/** Up to 24:00 an opening ends at 23:55: 00:00 would read as its morning. */
const lastMinute = ({ closes }: ServiceSpan) =>
  closes === MINUTES_PER_DAY ? closes - WISHED_TIME_STEP : closes;

/**
 * Every opening of today and of the next `preorderDays` days that has a time
 * left for an order, in order. Last night's, while it runs, comes first.
 */
export function orderOpenings(
  instant: Date,
  schedule: ServiceSchedule,
  leadMinutes: number | null,
  preorderDays: number,
): readonly OrderOpening[] {
  const { timeZone, holidays, openingHours } = schedule;
  const { date: today, minutes } = restaurantNow(instant, timeZone);
  const lead = leadMinutes ?? DEFAULT_LEAD_MINUTES;
  const minute = Math.floor(instant.getTime() / MINUTE_MS) * MINUTE_MS;
  const readyToday = readyMinutes(instant, timeZone, leadMinutes);

  const openings = servicePeriodsOn(schedule, today).map(
    (whole): OrderOpening => {
      const span = readableToday(whole, minutes);
      return {
        kind: "open",
        key: openingKey(today, span),
        day: span.opens < 0 ? -1 : 0,
        ready: readyToday,
        span,
        earliest: Math.max(readyToday, span.opens),
        latest: lastMinute(span),
        from: minute + (lead - WISHED_TIME_STEP) * MINUTE_MS,
      };
    },
  );
  const days = Math.min(preorderDays, MAX_PREORDER_DAYS);
  for (let day = 1; day <= days; day++) {
    const date = shiftDate(today, day);
    if (isHolidayOn(holidays, date)) continue;
    const midnight = day * MINUTES_PER_DAY;
    for (const span of serviceSpans(openingHours, weekdayOfDate(date))) {
      const { times, instead } = instantsOf(date, span.opens, timeZone);
      const from = (times[0] ?? instead) + lead * MINUTE_MS;
      const ready = minutesSince(
        today,
        restaurantNow(new Date(from), timeZone),
      );
      openings.push({
        kind: "open",
        key: openingKey(date, span),
        day,
        ready,
        span: {
          opens: midnight + span.opens,
          closes: midnight + span.closes,
        },
        earliest: Math.max(ready, midnight + span.opens),
        latest: midnight + lastMinute(span),
        from,
      });
    }
  }
  return openings.filter(
    (opening) => slotIn(opening, opening.earliest, today, timeZone) !== null,
  );
}

/** Why no order can be taken for a wished time. */
export type WishRefusal =
  "past" | "too_soon" | "too_far" | "holiday" | "closed";

/**
 * Whether an order can be taken for a wished time (date and time on the
 * restaurant's clock), and for which moment. The reasons are the plugin's.
 */
export function decideWish(
  wished: Readonly<{
    date: CalendarDate;
    time: Readonly<{ minutes: number }>;
  }>,
  instant: Date,
  schedule: ServiceSchedule,
  leadMinutes: number | null,
  preorderDays: number,
): { at: string; isForLaterDay: boolean } | { refusal: WishRefusal } {
  const { timeZone, holidays, openingHours } = schedule;
  const now = restaurantNow(instant, timeZone);
  const minutes = minutesSince(now.date, {
    date: wished.date,
    minutes: wished.time.minutes,
  });
  for (const opening of orderOpenings(
    instant,
    schedule,
    leadMinutes,
    preorderDays,
  )) {
    const at = instantIn(opening, minutes, now.date, timeZone);
    if (at !== null) {
      return { at: isoIn(at, timeZone), isForLaterDay: opening.day > 0 };
    }
  }

  const { times, instead } = instantsOf(now.date, minutes, timeZone);
  const minute = Math.floor(instant.getTime() / MINUTE_MS) * MINUTE_MS;
  if ((times.at(-1) ?? instead) < minute) return { refusal: "past" };
  const day = Math.floor(minutes / MINUTES_PER_DAY);
  const days = Math.min(preorderDays, MAX_PREORDER_DAYS);
  const isFree = (ahead: number) =>
    isHolidayOn(holidays, shiftDate(now.date, ahead));
  // the opening it lies in may have begun the day before
  for (const ahead of [day - 1, day]) {
    const ofDay = minutes - ahead * MINUTES_PER_DAY;
    const weekday = weekdayOfDate(shiftDate(now.date, ahead));
    const isIn = serviceSpans(openingHours, weekday).some(
      ({ opens, closes }) => opens <= ofDay && ofDay <= closes,
    );
    if (!isIn) continue;
    if (ahead > days) return { refusal: "too_far" };
    if (isFree(ahead) || (ahead <= 0 && isFree(0))) {
      return { refusal: "holiday" };
    }
    return {
      refusal:
        ahead > 0 || minutes >= readyMinutes(instant, timeZone, leadMinutes)
          ? "closed"
          : "too_soon",
    };
  }
  if (day > days) return { refusal: "too_far" };
  return { refusal: isFree(day) ? "holiday" : "closed" };
}

/** ISO 8601 with the restaurant's offset, `2027-01-02T18:30:00+01:00`. */
function isoIn(at: number, timeZone: string): string {
  const offset = offsetAt(at, timeZone);
  const minutes = Math.abs(offset) / MINUTE_MS;
  const pad = (n: number) => String(n).padStart(2, "0");
  const wall = new Date(at + offset).toISOString().slice(0, 19);
  const sign = offset < 0 ? "-" : "+";
  return `${wall}${sign}${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}
