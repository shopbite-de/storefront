/**
 * One visit as a calendar file (iCalendar, RFC 5545), for `calendarEntry.ts`.
 * Pure, so that the tests read it with another parser.
 *
 * - Times are UTC: a visit is one instant, and each calendar shows it on its
 *   owner's clock. So no rules of a time zone have to be right in the file,
 *   across both clock changes too.
 * - `SEQUENCE` and the two stamps are the moment the file is made: one made
 *   after the staff has moved the table is always the newer one.
 * - The reminder nearest to the visit comes first: Outlook takes the first
 *   one only. One whose moment has passed is left out.
 */
export type CalendarVisit = Readonly<{
  /** The same for a table for as long as it exists. */
  uid: string;
  /** Milliseconds. */
  start: number;
  end: number;
  summary: string;
  location: string;
  /** Lines. */
  description: readonly string[];
}>;

const HOUR_MS = 3_600_000;
const REMINDER_HOURS = [2, 24];
/** `SEQUENCE` has 31 bits: seconds from here last until 2094. */
const SEQUENCE_FROM = Date.UTC(2026, 0, 1);
/** In UTF-8, without the line break. */
const LINE_OCTETS = 75;

const stamp = (at: number) =>
  new Date(at).toISOString().replace(/[-:]|\.\d+/g, "");

/** Line breaks stay as `\n`; what else controls something is no text. */
const text = (value: string) =>
  value
    .replace(/\r\n?|[\v\f\u0085\u2028\u2029]/g, "\n")
    .replace(/(?!\n)\p{Cc}/gu, " ")
    .replace(/[\\;,]/g, "\\$&")
    // eslint-disable-next-line shopbite/no-literal-text -- escaped as RFC 5545 has it
    .replace(/\n/g, "\\n");

/** Folded between characters, never inside one. */
function folded(line: string): string {
  let result = "";
  let octets = 0;
  for (const character of line) {
    const size = Buffer.byteLength(character);
    if (octets + size > LINE_OCTETS) {
      result += "\r\n ";
      octets = 1;
    }
    result += character;
    octets += size;
  }
  return result;
}

export function calendarFile(visit: CalendarVisit, now: number): string {
  const { uid, start, end, summary, location, description } = visit;
  const made = stamp(now);
  const reminders = REMINDER_HOURS.filter(
    (hours) => start - hours * HOUR_MS > now,
  ).flatMap((hours) => [
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${text(summary)}`,
    `TRIGGER:-PT${hours}H`,
    "END:VALARM",
  ]);
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//ShopBite//Storefront//EN",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${made}`,
    `LAST-MODIFIED:${made}`,
    `SEQUENCE:${Math.max(0, Math.floor((now - SEQUENCE_FROM) / 1_000))}`,
    `DTSTART:${stamp(start)}`,
    `DTEND:${stamp(end)}`,
    "STATUS:CONFIRMED",
    `SUMMARY:${text(summary)}`,
    ...(location ? [`LOCATION:${text(location)}`] : []),
    `DESCRIPTION:${text(description.join("\n"))}`,
    ...reminders,
    "END:VEVENT",
    "END:VCALENDAR",
  ]
    .map((line) => `${folded(line)}\r\n`)
    .join("");
}
