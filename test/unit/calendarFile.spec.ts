import ICAL from "ical.js";
import { describe, expect, it } from "vitest";
import {
  calendarFile,
  type CalendarVisit,
} from "../../server/utils/calendarFile";

/**
 * The calendar file of a visit (#747), read again with ical.js, the parser of
 * Thunderbird. Times are compared as instants and as the clocks in Berlin and
 * New York show them.
 */
const HOUR = 3_600_000;
const NOW = Date.parse("2027-01-02T12:00:00+01:00");
const visit = (values: Partial<CalendarVisit> = {}): CalendarVisit => ({
  uid: "0f".repeat(16),
  start: Date.parse("2027-01-08T19:00:00+01:00"),
  end: Date.parse("2027-01-08T21:00:00+01:00"),
  summary: "Tisch bei Müllers",
  location: "Müllers, Hauptstraße 1, 12345 Musterstadt",
  description: ["2 Personen", "Telefon: 030 1234567"],
  ...values,
});
function read(file: string) {
  const calendar = new ICAL.Component(ICAL.parse(file));
  const component = calendar.getFirstSubcomponent("vevent")!;
  const event = new ICAL.Event(component);
  const alarms = component.getAllSubcomponents("valarm").map((alarm) => {
    const trigger = alarm.getFirstPropertyValue("trigger") as ICAL.Duration;
    return (event.startDate.toUnixTime() + trigger.toSeconds()) * 1_000;
  });
  return { calendar, component, event, alarms };
}
const clock = (time: ICAL.Time, timeZone: string) =>
  new Intl.DateTimeFormat("sv-SE", {
    timeZone,
    dateStyle: "short",
    timeStyle: "short",
  }).format(time.toUnixTime() * 1_000);

describe("the calendar file of a visit", () => {
  it.each([
    [
      "in winter",
      "2027-01-08T19:00:00+01:00",
      "2027-01-08 19:00",
      "2027-01-08 13:00",
    ],
    [
      "in summer",
      "2027-07-09T19:00:00+02:00",
      "2027-07-09 19:00",
      "2027-07-09 13:00",
    ],
    [
      "on the evening before summer time",
      "2027-03-27T19:00:00+01:00",
      "2027-03-27 19:00",
      "2027-03-27 14:00",
    ],
    [
      "on the day summer time begins",
      "2027-03-28T19:00:00+02:00",
      "2027-03-28 19:00",
      "2027-03-28 13:00",
    ],
    [
      "in the first 02:30 of the night it ends",
      "2027-10-31T02:30:00+02:00",
      "2027-10-31 02:30",
      "2027-10-30 20:30",
    ],
    [
      "in the second one",
      "2027-10-31T02:30:00+01:00",
      "2027-10-31 02:30",
      "2027-10-30 21:30",
    ],
    [
      "on the day summer time ends",
      "2027-10-31T19:00:00+01:00",
      "2027-10-31 19:00",
      "2027-10-31 14:00",
    ],
    [
      "after midnight, on the next date",
      "2027-01-09T00:30:00+01:00",
      "2027-01-09 00:30",
      "2027-01-08 18:30",
    ],
  ])("begins %s when the table does", (_, startsAt, berlin, newYork) => {
    const start = Date.parse(startsAt);
    const { event, alarms } = read(
      calendarFile(visit({ start, end: start + 2 * HOUR }), NOW),
    );
    expect(event.startDate.toUnixTime() * 1_000).toBe(start);
    expect(event.endDate.toUnixTime() * 1_000).toBe(start + 2 * HOUR);
    expect(clock(event.startDate, "Europe/Berlin")).toBe(berlin);
    expect(clock(event.startDate, "America/New_York")).toBe(newYork);
    // 24 hours that pass, also when the clock is changed meanwhile
    expect(alarms).toEqual([start - 2 * HOUR, start - 24 * HOUR]);
  });

  it("leaves out a reminder whose moment has passed", () => {
    const { start } = visit();
    const at = (hours: number) =>
      read(calendarFile(visit(), start - hours * HOUR)).alarms;
    expect(at(24.1)).toHaveLength(2);
    expect(at(24)).toEqual([start - 2 * HOUR]);
    expect(at(2)).toEqual([]);
  });

  it("is newer each time it is made, and about the same visit", () => {
    const before = read(calendarFile(visit(), NOW));
    const moved = visit({ start: visit().start + HOUR });
    const after = read(calendarFile(moved, NOW + 1_000));
    expect(after.event.uid).toBe(before.event.uid);
    expect(after.event.sequence).toBeGreaterThan(before.event.sequence);
    expect(after.event.sequence).toBeLessThan(2 ** 31);
    for (const name of ["dtstamp", "last-modified"]) {
      const [one, other] = [before, after].map(({ component }) =>
        (component.getFirstPropertyValue(name) as ICAL.Time).toUnixTime(),
      );
      expect(other).toBe(one! + 1);
    }
  });

  it("gives back every text as it was, and nothing it could begin", () => {
    const summary = 'Tisch bei "Ä; B, C \\ D": 🍕\\n';
    const description = ["Zeile\r\nBEGIN:VALARM", "a b\u0007c"];
    const { event, component } = read(
      calendarFile(visit({ summary, description }), NOW),
    );
    expect(event.summary).toBe(summary);
    expect(event.location).toBe(visit().location);
    expect(event.description).toBe("Zeile\nBEGIN:VALARM\na\nb c");
    expect(component.getAllSubcomponents()).toHaveLength(2);
  });

  it("has lines of 75 octets at most, and no broken character", () => {
    for (let shift = 0; shift < 8; shift++) {
      const summary = "x".repeat(shift) + "Größe 🍕 Ähre".repeat(20);
      const file = calendarFile(visit({ summary }), NOW);
      expect(file.endsWith("\r\n")).toBe(true);
      // no line break but CRLF
      expect(file.replaceAll("\r\n", "")).not.toMatch(/[\r\n]/);
      for (const line of file.split("\r\n")) {
        expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
        expect(Buffer.from(line).toString()).toBe(line);
        expect(line).not.toMatch(/^ ?[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/);
      }
      expect(read(file).event.summary).toBe(summary);
    }
  });

  it("has no place without an address", () => {
    const file = calendarFile(visit({ location: "" }), NOW);
    expect(file).not.toContain("LOCATION");
  });
});
