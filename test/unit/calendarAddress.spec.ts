import { describe, expect, it } from "vitest";
import {
  CALENDARS,
  calendarAddress,
  isCalendarName,
} from "../../server/utils/calendarAddress";

/**
 * The address of a calendar on the web with a visit filled in (#747).
 *
 * | visit                          | the address has                          |
 * | ------------------------------ | ---------------------------------------- |
 * | 19:00 in Berlin, winter        | 18:00 UTC                                |
 * | 19:00 in Berlin, summer        | 17:00 UTC                                |
 * | 00:30, the night after a day   | the UTC day before                       |
 * | over the change of the clock   | both ends as the instants they are       |
 * | the server in any zone         | the same                                 |
 * | umlauts, &, +, #, %            | the same words when it is read           |
 * | very long words, half an emoji | below 2000 characters, and readable      |
 */
const visit = (values: object = {}) => ({
  uid: "0".repeat(32),
  start: Date.parse("2027-01-08T19:00:00+01:00"),
  end: Date.parse("2027-01-08T21:00:00+01:00"),
  summary: "Tisch bei Müllers Küche",
  location: "Müllers Küche, Hauptstraße 1, 12345 Musterstadt",
  description: ["2 Personen", "Telefon: 030 1234567"],
  ...values,
});
const asked = (calendar: (typeof CALENDARS)[number], values?: object) => {
  const url = new URL(calendarAddress(calendar, visit(values) as never));
  return { url, get: (name: string) => url.searchParams.get(name) };
};

describe("the address of a calendar", () => {
  it("is Google's with the visit filled in", () => {
    const { url, get } = asked("google");
    expect(url.origin + url.pathname).toBe(
      "https://calendar.google.com/calendar/render",
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      action: "TEMPLATE",
      text: "Tisch bei Müllers Küche",
      dates: "20270108T180000Z/20270108T200000Z",
      location: "Müllers Küche, Hauptstraße 1, 12345 Musterstadt",
      details: "2 Personen\nTelefon: 030 1234567",
    });
    expect(get("ctz")).toBeNull();
  });

  it.each([
    ["outlook", "outlook.live.com"],
    ["outlook-work", "outlook.office.com"],
  ] as const)("is that of %s", (calendar, host) => {
    const { url } = asked(calendar);
    expect(url.host).toBe(host);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      path: "/calendar/action/compose",
      rru: "addevent",
      subject: "Tisch bei Müllers Küche",
      startdt: "2027-01-08T18:00:00Z",
      enddt: "2027-01-08T20:00:00Z",
      location: "Müllers Küche, Hauptstraße 1, 12345 Musterstadt",
      body: "2 Personen<br>Telefon: 030 1234567",
    });
  });

  it.each([
    ["summer", "2027-07-09T19:00:00+02:00", "20270709T170000Z"],
    ["after midnight", "2027-01-09T00:30:00+01:00", "20270108T233000Z"],
    [
      "the hour that is there twice",
      "2027-10-31T02:30:00+01:00",
      "20271031T013000Z",
    ],
    ["the night of spring", "2027-03-28T03:00:00+02:00", "20270328T010000Z"],
  ])("has the instant of a visit in %s", (_, start, utc) => {
    const before = process.env.TZ;
    try {
      for (const zone of ["Europe/Berlin", "America/New_York", "UTC"]) {
        process.env.TZ = zone;
        const { get } = asked("google", {
          start: Date.parse(start),
          end: Date.parse(start) + 7_200_000,
        });
        expect(get("dates")!.split("/")[0]).toBe(utc);
      }
    } finally {
      process.env.TZ = before;
    }
  });

  it("is two hours long over the change of the clock", () => {
    const { get } = asked("outlook", {
      start: Date.parse("2027-10-31T01:30:00+02:00"),
      end: Date.parse("2027-10-31T02:30:00+01:00"),
    });
    expect(Date.parse(get("enddt")!) - Date.parse(get("startdt")!)).toBe(
      7_200_000,
    );
  });

  it("keeps signs that mean something in an address or in HTML", () => {
    const summary = "Tisch bei A&B + C#1 50% <b>";
    for (const calendar of CALENDARS) {
      const address = calendarAddress(
        calendar,
        visit({ summary, description: [summary] }) as never,
      );
      // Outlook's login leaves a plus in the words
      expect(address).not.toContain("+");
      const { get } = asked(calendar, { summary, description: [summary] });
      expect(get("text") ?? get("subject")).toBe(summary);
      expect(get("details") ?? get("body")).toBe(
        calendar === "google"
          ? summary
          : "Tisch bei A&amp;B + C#1 50% &lt;b&gt;",
      );
    }
  });

  it("is never longer than every browser takes", () => {
    const long = "ü🍕&".repeat(500);
    for (const calendar of CALENDARS) {
      const address = calendarAddress(
        calendar,
        visit({
          summary: long,
          location: long,
          description: [long],
        }) as never,
      );
      expect(address.length).toBeLessThan(2_000);
      expect(() => decodeURIComponent(address)).not.toThrow();
    }
  });

  it("drops half a character, and a field without words", () => {
    const { get } = asked("google", { summary: "A\uD83C", location: "" });
    expect(get("text")).toBe("A");
    expect(get("location")).toBeNull();
  });

  it("is only for the calendars there are", () => {
    expect(CALENDARS.every(isCalendarName)).toBe(true);
    for (const name of ["", "Google", "toString", undefined, ["google"]]) {
      expect(isCalendarName(name)).toBe(false);
    }
  });
});
