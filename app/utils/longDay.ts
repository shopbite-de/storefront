import type { CalendarDate } from "../../shared/domain";

/** "Samstag, 2. Januar": a day of the restaurant's calendar in `language`. */
export function longDay(date: CalendarDate, language: string): string {
  return new Intl.DateTimeFormat(language, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}
