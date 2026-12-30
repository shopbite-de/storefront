/**
 * What the form for a table lets a guest wish for (#714): the days the
 * backend takes requests for, and the times of a day. Only a help for the
 * eye, by the opening hours the shop shows anyway: whether a table is free,
 * and when guests are taken at all, the backend alone says.
 */
import type { CalendarDate, ServiceSchedule } from "../../shared/domain";
import {
  formatClock,
  isHolidayOn,
  MINUTES_PER_DAY,
  restaurantNow,
  serviceSpans,
  shiftDate,
  weekdayOfDate,
} from "./restaurantTime";

const STEP = 30;
/** Without opening hours: from noon to the last half hour. */
const ANY_TIME = { opens: 12 * 60, closes: MINUTES_PER_DAY - STEP };
/** Most guests come for dinner. */
const USUAL_TIME = "19:00";

/** Minutes of the day (after midnight: above 1440) guests can wish for. */
function minutesOf(
  day: CalendarDate,
  now: Date,
  timeZone: string,
  schedule: ServiceSchedule | null,
): number[] {
  if (schedule && isHolidayOn(schedule.holidays, day)) return [];
  const spans = schedule
    ? serviceSpans(schedule.openingHours, weekdayOfDate(day))
    : [ANY_TIME];
  const today = restaurantNow(now, timeZone);
  const from = day === today.date ? today.minutes : -1;
  const minutes = spans.flatMap(({ opens, closes }) => {
    const times = [opens];
    for (
      let next = (Math.floor(opens / STEP) + 1) * STEP;
      next < closes;
      next += STEP
    ) {
      times.push(next);
    }
    return times;
  });
  return [...new Set(minutes)].filter((minute) => minute > from);
}

/** The times of a day as "HH:MM"; one after midnight is in its night. */
export const wishTimes = (
  ...of: Parameters<typeof minutesOf>
): readonly string[] => [...new Set(minutesOf(...of).map(formatClock))];

/** Those of them that are after midnight, on the next day's date. */
export const nightTimes = (
  ...of: Parameters<typeof minutesOf>
): readonly string[] =>
  minutesOf(...of)
    .filter((minute) => minute >= MINUTES_PER_DAY)
    .map(formatClock);

export type WishDay = Readonly<{ date: CalendarDate; isOpen: boolean }>;

/** Today and the days a guest can ask for. */
export function wishDays(
  now: Date,
  timeZone: string,
  schedule: ServiceSchedule | null,
  daysAhead: number,
): readonly WishDay[] {
  const { date: today } = restaurantNow(now, timeZone);
  return Array.from({ length: daysAhead + 1 }, (_, ahead) => {
    const date = shiftDate(today, ahead);
    return {
      date,
      isOpen: wishTimes(date, now, timeZone, schedule).length > 0,
    };
  });
}

/** The time of the list that is nearest to `time`, dinner by default. */
export function nearestTime(
  times: readonly string[],
  time: string = USUAL_TIME,
): string {
  const minutes = (clock: string) => {
    const [hours, rest] = clock.split(":").map(Number) as [number, number];
    return hours * 60 + rest;
  };
  return times.reduce(
    (best, other) =>
      best &&
      Math.abs(minutes(best) - minutes(time)) <=
        Math.abs(minutes(other) - minutes(time))
        ? best
        : other,
    "",
  );
}

/** "HH:MM" of a moment on the restaurant's clock. */
export const clockOf = (moment: string, timeZone: string): string =>
  formatClock(restaurantNow(new Date(moment), timeZone).minutes);
