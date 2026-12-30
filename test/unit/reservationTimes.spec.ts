import { describe, expect, it } from "vitest";
import {
  clockOf,
  nearestTime,
  nightTimes,
  wishDays,
  wishTimes,
} from "../../app/utils/reservationTimes";
import {
  openingInterval,
  timeZone,
  type CalendarDate,
  type ServiceSchedule,
  type Weekday,
} from "../../shared/domain";

const BERLIN = "Europe/Berlin";
const DAY = "2027-01-08" as CalendarDate; // a Friday
const NOON = new Date("2027-01-08T11:10:00Z"); // 12:10
const schedule = (
  hours: [Weekday, string, string][],
  holidays: ServiceSchedule["holidays"] = [],
): ServiceSchedule =>
  ({
    timeZone: timeZone(BERLIN),
    holidays,
    openingHours: {
      intervals: hours.map(([weekday, from, to]) => ({
        weekday,
        interval: openingInterval(from, to),
      })),
    },
  }) as ServiceSchedule;

describe("wishTimes", () => {
  it("has the opening and every half hour before the closing", () => {
    const week = schedule([[5, "17:15", "19:00"]]);
    expect(wishTimes(DAY, NOON, BERLIN, week)).toEqual([
      "17:15",
      "17:30",
      "18:00",
      "18:30",
    ]);
  });

  it("leaves out what is over on the restaurant's clock today", () => {
    const week = schedule([[5, "11:00", "14:00"]]);
    expect(wishTimes(DAY, NOON, BERLIN, week)).toEqual([
      "12:30",
      "13:00",
      "13:30",
    ]);
  });

  it("has none on a day without opening and on a holiday", () => {
    const off = [{ id: "h", firstDay: DAY, lastDay: DAY }] as never;
    expect(wishTimes(DAY, NOON, BERLIN, schedule([]))).toEqual([]);
    expect(
      wishTimes(DAY, NOON, BERLIN, schedule([[5, "17:00", "22:00"]], off)),
    ).toEqual([]);
  });

  it("offers the afternoon and evening while no hours are known", () => {
    const times = wishTimes("2027-01-09" as CalendarDate, NOON, BERLIN, null);
    expect(times[0]).toBe("12:00");
    expect(times.at(-1)).toBe("23:00");
  });
});

describe("nightTimes", () => {
  it("are those after midnight, which are on the next date", () => {
    const late = schedule([
      [5, "22:00", "24:00"],
      [6, "00:00", "01:30"],
      [6, "17:00", "22:00"],
    ]);
    expect(wishTimes(DAY, NOON, BERLIN, late)).toEqual([
      "22:00",
      "22:30",
      "23:00",
      "23:30",
      "00:00",
      "00:30",
      "01:00",
    ]);
    expect(nightTimes(DAY, NOON, BERLIN, late)).toEqual([
      "00:00",
      "00:30",
      "01:00",
    ]);
  });
});

describe("wishDays", () => {
  it("counts the restaurant's days, closed ones marked", () => {
    // 23:30 UTC is already Saturday in Berlin
    const late = new Date("2027-01-08T23:30:00Z");
    expect(
      wishDays(late, BERLIN, schedule([[7, "17:00", "22:00"]]), 2),
    ).toEqual([
      { date: "2027-01-09", isOpen: false },
      { date: "2027-01-10", isOpen: true },
      { date: "2027-01-11", isOpen: false },
    ]);
  });
});

describe("nearestTime", () => {
  it("is dinner unless a time was wished for", () => {
    const times = ["12:00", "18:30", "20:00"];
    expect(nearestTime(times)).toBe("18:30");
    expect(nearestTime(times, "13:00")).toBe("12:00");
    expect(nearestTime([])).toBe("");
  });
});

it("clockOf reads the restaurant's clock", () => {
  expect(clockOf("2027-01-08T18:00:00Z", BERLIN)).toBe("19:00");
});
