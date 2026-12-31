/**
 * The restaurant's clock (ADR 0001): store status and wished times are
 * computed in the restaurant's time zone from the domain's opening hours
 * and holidays, never from the visitor's or the server's clock. Pure and
 * free of Nuxt imports, so the server (llms.txt) can use it too.
 *
 * App code imports only types from shared/domain (a value import broke the
 * server bundle of shops in 2.0.1), so the few calendar helpers needed here
 * are app-local.
 */
import type {
  CalendarDate,
  Holiday,
  OpeningHours,
  ServiceSchedule,
  Weekday,
} from "../../shared/domain";

export const MINUTES_PER_DAY = 1440;

/** Minutes between two wished times. */
export const WISHED_TIME_STEP = 5;

/** Assumed when a shipping method has no lead time. */
export const DEFAULT_LEAD_MINUTES = 30;

export type RestaurantNow = Readonly<{
  date: CalendarDate;
  weekday: Weekday;
  /** Minutes since the restaurant's midnight, seconds dropped. */
  minutes: number;
}>;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let format = formatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(timeZone, format);
  }
  return format;
}

const utcDay = (date: CalendarDate) => new Date(`${date}T00:00:00Z`);

export function weekdayOfDate(date: CalendarDate): Weekday {
  return (((utcDay(date).getUTCDay() + 6) % 7) + 1) as Weekday;
}

export function shiftDate(date: CalendarDate, days: number): CalendarDate {
  const day = utcDay(date);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

/** Date, weekday and wall-clock minutes of an instant in a time zone. */
export function restaurantNow(instant: Date, timeZone: string): RestaurantNow {
  const parts = Object.fromEntries(
    formatter(timeZone)
      .formatToParts(instant)
      .map((part) => [part.type, part.value]),
  );
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  return {
    date,
    weekday: weekdayOfDate(date),
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

export function isHolidayOn(
  holidays: readonly Holiday[],
  date: CalendarDate,
): boolean {
  return holidays.some(
    (entry) => entry.firstDay <= date && date <= entry.lastDay,
  );
}

/** `HH:MM` of minutes since a midnight; past midnight it starts over. */
export function formatClock(minutes: number): string {
  const day = ((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(day / 60))}:${pad(day % 60)}`;
}

/** A closing time: the end of the day (1440) is `24:00`. */
export function formatClosing(minutes: number): string {
  return minutes === MINUTES_PER_DAY ? "24:00" : formatClock(minutes);
}

/**
 * A stretch of service as the restaurant entered it: minutes since the
 * midnight of its weekday; a late-night opening ends after 1440.
 */
export type ServiceSpan = Readonly<{ opens: number; closes: number }>;

const nextWeekday = (weekday: Weekday) => ((weekday % 7) + 1) as Weekday;
const previousWeekday = (weekday: Weekday) =>
  (((weekday + 5) % 7) + 1) as Weekday;

type Row = ServiceSpan & Readonly<{ isAfterMidnight: boolean }>;

function rowsOf(hours: OpeningHours, weekday: Weekday): Row[] {
  return hours.intervals
    .filter((entry) => entry.weekday === weekday)
    .map(({ interval, isAfterMidnight = false }) => ({
      opens: interval.opens.minutes,
      closes: interval.closes.minutes,
      isAfterMidnight,
    }))
    .sort((a, b) => a.opens - b.opens);
}

const runsUpToMidnight = ({ opens, closes }: Row) =>
  closes === MINUTES_PER_DAY && opens > 0;

/**
 * The rows from 00:00 in which only the evening before goes on: those the
 * domain split off at midnight, and any other that does not last all day when
 * the evening before has a row that was entered up to 24:00.
 */
function nightRows(evening: readonly Row[], morning: readonly Row[]): Row[] {
  const split = morning.filter((row) => row.isAfterMidnight);
  const isEnteredInTwo = evening.filter(runsUpToMidnight).length > split.length;
  return morning.filter(
    (row) =>
      row.isAfterMidnight ||
      (isEnteredInTwo && row.opens === 0 && row.closes < MINUTES_PER_DAY),
  );
}

/**
 * The spans of a weekday with a late-night opening joined again: the
 * domain splits it at midnight (Fri 17:00–24:00, Sat 00:00–01:30), the
 * guest reads it as Fri 17:00–01:30. With several rows from 00:00 the night
 * ends with the longest, and none of them is an opening of the next weekday
 * (`OpeningHours::ownServices()` of the ShopBite plugin, #722).
 */
export function serviceSpans(
  hours: OpeningHours,
  weekday: Weekday,
): ServiceSpan[] {
  const own = rowsOf(hours, weekday);
  const ofLastNight = nightRows(rowsOf(hours, previousWeekday(weekday)), own);
  const nightEnds = Math.max(
    0,
    ...nightRows(own, rowsOf(hours, nextWeekday(weekday))).map(
      ({ closes }) => closes,
    ),
  );
  return own
    .filter((row) => !ofLastNight.includes(row))
    .map((row) => ({
      opens: row.opens,
      closes: runsUpToMidnight(row) ? row.closes + nightEnds : row.closes,
    }));
}

/**
 * What the restaurant serves on a date, in minutes since that date's
 * midnight: the day's own spans and the part of yesterday's late-night
 * span after midnight. Like the ShopBite plugin's ordering window: nothing
 * on a holiday, and yesterday's span only when yesterday was no holiday.
 */
export function servicePeriodsOn(
  schedule: ServiceSchedule,
  date: CalendarDate,
): ServiceSpan[] {
  const { openingHours, holidays } = schedule;
  if (isHolidayOn(holidays, date)) return [];
  const yesterday = shiftDate(date, -1);
  const carried = isHolidayOn(holidays, yesterday)
    ? []
    : serviceSpans(openingHours, weekdayOfDate(yesterday))
        .filter((span) => span.closes > MINUTES_PER_DAY)
        .map((span) => ({
          opens: span.opens - MINUTES_PER_DAY,
          closes: span.closes - MINUTES_PER_DAY,
        }));
  return [...carried, ...serviceSpans(openingHours, weekdayOfDate(date))].sort(
    (a, b) => a.opens - b.opens,
  );
}

/**
 * The words of the next opening in the shop's language (messages
 * `common.storeStatus.nextOpening.*`); this file is imported by the server,
 * so the caller translates.
 */
export type NextOpeningWords = {
  /** Full weekday names, Monday first. */
  weekdays: readonly string[];
  today: (time: string) => string;
  tomorrow: (time: string) => string;
  later: (parts: {
    weekday: string;
    day: string;
    month: string;
    time: string;
  }) => string;
};

/** Whether the restaurant is open now, as the status pill says it. */
export type StoreStatusText =
  | { open: true; closesAt: string }
  | { open: false; nextOpening: string | null };

/** How far ahead the next opening is looked for (long holidays). */
const NEXT_OPENING_DAYS = 60;

function nextOpening(
  schedule: ServiceSchedule,
  now: RestaurantNow,
  words: NextOpeningWords,
): string | null {
  for (let offset = 0; offset < NEXT_OPENING_DAYS; offset++) {
    const date = shiftDate(now.date, offset);
    if (isHolidayOn(schedule.holidays, date)) continue;
    const spans = serviceSpans(schedule.openingHours, weekdayOfDate(date));
    const next =
      offset === 0 ? spans.find((span) => span.opens > now.minutes) : spans[0];
    if (!next) continue;
    const time = formatClock(next.opens);
    if (offset === 0) return words.today(time);
    if (offset === 1) return words.tomorrow(time);
    const [, month = "", day = ""] = date.split("-");
    const weekday = words.weekdays[weekdayOfDate(date) - 1] ?? "";
    return words.later({ weekday, day, month, time });
  }
  return null;
}

/**
 * Open (with the closing time of the current span) or closed (with the
 * next opening), in the restaurant's time zone.
 */
export function storeStatusAt(
  instant: Date,
  schedule: ServiceSchedule,
  words: NextOpeningWords,
): StoreStatusText {
  const now = restaurantNow(instant, schedule.timeZone);
  const current = servicePeriodsOn(schedule, now.date).find(
    (span) => span.opens <= now.minutes && now.minutes <= span.closes,
  );
  if (current) return { open: true, closesAt: formatClosing(current.closes) };
  return { open: false, nextOpening: nextOpening(schedule, now, words) };
}

/**
 * Now plus the lead time, in minutes since today's midnight on the clock on
 * the wall. The kitchen needs real minutes: in the night the clock is set
 * forward, half an hour after 01:50 is 03:20. (Set back, the clock would name
 * a time that seems over; the later one is offered then.)
 */
export function readyMinutes(
  instant: Date,
  timeZone: string,
  leadMinutes: number | null,
): number {
  const now = restaurantNow(instant, timeZone);
  const lead = leadMinutes ?? DEFAULT_LEAD_MINUTES;
  const ready = new Date(instant.getTime() + lead * 60_000);
  return Math.max(
    now.minutes + lead,
    minutesSince(now.date, restaurantNow(ready, timeZone)),
  );
}

/** Minutes on the wall clock since the midnight of `date`. */
export const minutesSince = (
  date: CalendarDate,
  at: Pick<RestaurantNow, "date" | "minutes">,
): number =>
  (utcDay(at.date).getTime() - utcDay(date).getTime()) / 60_000 + at.minutes;

/**
 * The wished times a guest can choose now, as the ShopBite plugin accepts
 * an order: today (yesterday's late-night span included), not on a
 * holiday, within the span in which the order can be ready (now plus the
 * lead time) or the next one today. Minutes since today's midnight; a span
 * running past midnight ends after 1440, one up to 24:00 at 23:55.
 * Pre-orders for a later service day are not offered (the plugin refuses
 * them).
 */
export type WishedTimeWindow =
  | Readonly<{ kind: "holiday" }>
  /** No opening today at all (weekly closing day). */
  | Readonly<{ kind: "closing_day"; weekday: Weekday }>
  /** Today's spans end before an order could be ready. */
  | Readonly<{ kind: "none_left" }>
  | Readonly<{
      kind: "open";
      /** Now plus the lead time. */
      ready: number;
      /** The span the window lies in. */
      span: ServiceSpan;
      /** First and last minute the guest may choose. */
      earliest: number;
      latest: number;
    }>;

export function wishedTimeWindow(
  instant: Date,
  schedule: ServiceSchedule,
  leadMinutes: number | null,
): WishedTimeWindow {
  const now = restaurantNow(instant, schedule.timeZone);
  if (isHolidayOn(schedule.holidays, now.date)) return { kind: "holiday" };
  const periods = servicePeriodsOn(schedule, now.date);
  if (periods.length === 0) {
    return { kind: "closing_day", weekday: now.weekday };
  }
  const ready = readyMinutes(instant, schedule.timeZone, leadMinutes);
  const span =
    periods.find((period) => period.opens <= ready && ready <= period.closes) ??
    periods.find((period) => period.opens > ready);
  // A span up to the end of the day ends at the day's last slot: 00:00
  // would read as this morning in the time input.
  const latest =
    span?.closes === MINUTES_PER_DAY
      ? MINUTES_PER_DAY - WISHED_TIME_STEP
      : span?.closes;
  if (!span || latest === undefined) return { kind: "none_left" };
  const earliest = Math.max(ready, span.opens);
  if (earliest > latest) return { kind: "none_left" };
  return { kind: "open", ready, span, earliest, latest };
}

/** An opening of today with the times a guest can wish for in it. */
export type TodayOpening = Extract<WishedTimeWindow, { kind: "open" }> &
  Readonly<{
    /**
     * Names the opening for as long as it lasts: the minutes of its start on
     * the restaurant's calendar, the same before and after midnight.
     */
    key: number;
  }>;

/**
 * How far before the order a time in its comment is still read as today's
 * (`readComment` of the Shopware adapter: more than 30 minutes before is
 * tomorrow's), rounded up to the grid.
 */
export const READ_AS_TODAY_MINUTES = 35;

/** The start of an opening on the restaurant's calendar (`TodayOpening.key`). */
export const openingKey = (date: CalendarDate, span: ServiceSpan) =>
  utcDay(date).getTime() / 60_000 + span.opens;

/** The day an opening began (`TodayOpening.key`), in days on that calendar. */
export const openingDay = (key: number) => Math.floor(key / MINUTES_PER_DAY);

/**
 * Every opening of today in which an order can still be ready, first the
 * one `wishedTimeWindow` offers (#653). Empty when none is left, on a
 * closing day and on a holiday; `wishedTimeWindow` says which.
 *
 * - An opening without a slot on the grid is left out.
 * - After midnight the opening of last night is the only one while an order
 *   can be ready in it: its day is yesterday, and so are its later openings.
 * - An opening that runs past midnight ends before a time the order's
 *   comment could not tell from one of last night (it has no date).
 */
export function openingsToday(
  instant: Date,
  schedule: ServiceSchedule,
  leadMinutes: number | null,
): readonly TodayOpening[] {
  const now = restaurantNow(instant, schedule.timeZone);
  const ready = readyMinutes(instant, schedule.timeZone, leadMinutes);
  const lastReadable = now.minutes + MINUTES_PER_DAY - READ_AS_TODAY_MINUTES;
  const openings = servicePeriodsOn(schedule, now.date)
    .map((span): TodayOpening => {
      const isReadable =
        span.closes < MINUTES_PER_DAY ||
        (span.closes > MINUTES_PER_DAY && span.closes <= lastReadable);
      const latest = isReadable
        ? span.closes
        : Math.max(
            // 00:00 would read as this morning
            MINUTES_PER_DAY - WISHED_TIME_STEP,
            span.closes > MINUTES_PER_DAY
              ? lastReadable - (lastReadable % WISHED_TIME_STEP)
              : 0,
          );
      return {
        kind: "open",
        key: openingKey(now.date, span),
        ready,
        // the closing time the guest reads, unless the comment ends it before
        span:
          span.closes > MINUTES_PER_DAY && !isReadable
            ? { ...span, closes: latest }
            : span,
        earliest: Math.max(ready, span.opens),
        latest,
      };
    })
    .filter(({ earliest, latest }) => firstSlot(earliest, latest) !== null);
  const lastNight = openings.find(({ span }) => span.opens < 0);
  return lastNight ? [lastNight] : openings;
}

/** Whether the restaurant is closed now, as `storeStatusAt` says it. */
export function isClosedAt(instant: Date, schedule: ServiceSchedule): boolean {
  const now = restaurantNow(instant, schedule.timeZone);
  return !servicePeriodsOn(schedule, now.date).some(
    ({ opens, closes }) => opens <= now.minutes && now.minutes <= closes,
  );
}

/** Whether today has several openings of its own (not last night's). */
export function opensSeveralTimes(
  instant: Date,
  schedule: ServiceSchedule,
): boolean {
  const { date } = restaurantNow(instant, schedule.timeZone);
  const own = servicePeriodsOn(schedule, date).filter(
    ({ opens }) => opens >= 0,
  );
  return own.length > 1;
}

/**
 * Whether the server takes a time (minutes of the opening's day) in this
 * opening. One grid step of grace before the earliest time, because the
 * browser's clock moves on once a minute; none before the opening starts.
 */
export function takesTime(
  { ready, span, latest }: TodayOpening,
  minutes: number,
): boolean {
  return (
    minutes >= Math.max(span.opens, ready - WISHED_TIME_STEP) &&
    minutes <= latest
  );
}

export type PartOfDay = "night" | "morning" | "noon" | "afternoon" | "evening";

/** Until when a time of day is one of the night. */
const NIGHT_ENDS = 5 * 60;

/**
 * The part of the day an opening is in, by its middle; one that starts in
 * the night is the night's.
 */
export function partOfDay({ opens, closes }: ServiceSpan): PartOfDay {
  if (opens >= 0 && opens < NIGHT_ENDS) return "night";
  // last night's opening, seen from today
  const day = opens < 0 ? MINUTES_PER_DAY : 0;
  const middle = (opens + closes) / 2 + day;
  if (middle < 11 * 60) return "morning";
  if (middle < 15 * 60) return "noon";
  if (middle < 17.5 * 60) return "afternoon";
  return "evening";
}

/** The part of the day of a time, whatever its opening is called. */
export function partOfDayAt(minutes: number): PartOfDay {
  const ofDay =
    ((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  if (ofDay < NIGHT_ENDS) return "night";
  if (ofDay < 11 * 60) return "morning";
  if (ofDay < 15 * 60) return "noon";
  return ofDay < 17 * 60 ? "afternoon" : "evening";
}

/**
 * The first slot on the 5-minute grid within [earliest, latest]: rounded
 * up, else the last slot before `latest`; `null` if the window has none.
 */
export function firstSlot(earliest: number, latest: number): number | null {
  const rounded = Math.ceil(earliest / WISHED_TIME_STEP) * WISHED_TIME_STEP;
  if (rounded <= latest) return rounded;
  const last = Math.floor(latest / WISHED_TIME_STEP) * WISHED_TIME_STEP;
  return last >= earliest ? last : null;
}

/**
 * A chosen `HH:MM` as minutes of the window's frame: in a window running
 * past midnight 00:30 is 1470. Outside the window it is the reading
 * nearest to it, so a message can say "too early" or "too late". `null`
 * for anything not `HH:MM`.
 */
export function minutesInWindow(
  time: string,
  earliest: number,
  latest: number,
): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!match) return null;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  if (latest <= MINUTES_PER_DAY) return minutes;
  const distance = (candidate: number) =>
    candidate < earliest
      ? earliest - candidate
      : Math.max(0, candidate - latest);
  const later = minutes + MINUTES_PER_DAY;
  return distance(later) < distance(minutes) ? later : minutes;
}
