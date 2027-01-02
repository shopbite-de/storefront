import type { CalendarVisit } from "./calendarFile";

/**
 * The address of a calendar on the web that opens with a visit filled in, so
 * that the guest only saves it (#747). Pure, for `calendarEntry.ts`.
 *
 * Neither Google nor Microsoft documents these addresses; the parameters are
 * those of
 * https://interactiondesignfoundation.github.io/add-event-to-calendar-docs/
 * and were tried in a browser, Google's in its Android app too.
 *
 * - Times are UTC, as in the file (`calendarFile.ts`): one instant, which each
 *   calendar shows on its owner's clock. No `ctz`: it would set the entry to
 *   another zone than the guest's own.
 * - Outlook has two: accounts of one's own and those of work or school are
 *   different services, and each one sends the other's users to a login that
 *   does not know them.
 * - A space is `%20` and never `+`, which Outlook's login leaves in the words.
 * - Neither takes an id or a reminder: an entry made here is never replaced.
 */
export const CALENDARS = ["google", "outlook", "outlook-work"] as const;
export type CalendarName = (typeof CALENDARS)[number];

export const isCalendarName = (name: unknown): name is CalendarName =>
  CALENDARS.some((known) => known === name);

/**
 * In the address: an "ü" takes 6 characters there. Together below 2000, which
 * every browser and each login on the way takes.
 */
const MAX = { title: 300, location: 400, text: 900 } as const;

const iso = (at: number) => new Date(at).toISOString().replace(/\.\d+/, "");
const compact = (at: number) => iso(at).replace(/[-:]/g, "");

/** As much of the text as fits, never half a character. */
function fitted(
  value: string,
  max: number,
  write = (text: string) => text,
): string {
  let length = 0;
  let result = "";
  // half a pair of surrogates cannot be written into an address
  for (const character of value.replace(/\p{Cs}/gu, "")) {
    const written = write(character);
    length += encodeURIComponent(written).length;
    if (length > max) break;
    result += written;
  }
  return result;
}

/** Outlook reads the text as HTML. */
/* eslint-disable shopbite/no-literal-text -- markup, no texts */
const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
};
const asHtml = (text: string) =>
  text.replace(/[&<>]/g, (sign) => ENTITIES[sign]!).replace(/\n/g, "<br>");
/* eslint-enable shopbite/no-literal-text */

function address(base: string, parameters: Record<string, string>): string {
  const query = Object.entries(parameters)
    .filter(([, value]) => value)
    .map(([name, value]) => `${name}=${encodeURIComponent(value)}`);
  return `${base}?${query.join("&")}`;
}

const OUTLOOK = {
  outlook: "https://outlook.live.com/calendar/deeplink/compose",
  "outlook-work": "https://outlook.office.com/calendar/deeplink/compose",
} as const;

export function calendarAddress(
  calendar: CalendarName,
  { start, end, summary, location, description }: CalendarVisit,
): string {
  const title = fitted(summary, MAX.title);
  const place = fitted(location, MAX.location);
  const text = description.join("\n");
  if (calendar === "google") {
    return address("https://calendar.google.com/calendar/render", {
      action: "TEMPLATE",
      text: title,
      dates: `${compact(start)}/${compact(end)}`,
      location: place,
      details: fitted(text, MAX.text),
    });
  }
  return address(OUTLOOK[calendar], {
    path: "/calendar/action/compose",
    rru: "addevent",
    subject: title,
    startdt: iso(start),
    enddt: iso(end),
    location: place,
    body: fitted(text, MAX.text, asHtml),
  });
}
