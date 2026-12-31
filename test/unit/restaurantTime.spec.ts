import { describe, expect, it } from "vitest";
import {
  firstSlot,
  formatClock,
  formatClosing,
  isClosedAt,
  minutesInWindow,
  openingsToday,
  opensSeveralTimes,
  partOfDay,
  partOfDayAt,
  restaurantNow,
  servicePeriodsOn,
  serviceSpans,
  storeStatusAt,
  wishedTimeWindow,
  type NextOpeningWords,
} from "../../app/utils/restaurantTime";
import { messages } from "../support/messages";
import {
  holiday,
  openingInterval,
  sortOpeningHours,
  type ServiceSchedule,
  type Weekday,
} from "../../shared/domain";

const hours = (rows: [Weekday, string, string][]) =>
  sortOpeningHours(
    rows.map(([weekday, opens, closes]) => ({
      weekday,
      interval: openingInterval(opens, closes),
    })),
  );

/**
 * A restaurant in Berlin: lunch and dinner Wednesday to Friday, Friday
 * night until 01:30 (split at midnight like the domain keeps it), Saturday
 * dinner, Sunday until the end of the day, closed Monday and Tuesday.
 */
const SCHEDULE: ServiceSchedule = {
  timeZone: "Europe/Berlin",
  openingHours: hours([
    [3, "11:30", "14:30"],
    [3, "17:30", "23:00"],
    [4, "11:30", "14:30"],
    [4, "17:30", "23:00"],
    [5, "11:30", "14:30"],
    [5, "17:00", "24:00"],
    [6, "00:00", "01:30"],
    [6, "17:00", "23:00"],
    [7, "12:00", "24:00"],
  ]),
  holidays: [],
};

/** A Berlin wall-clock time in November 2026 (UTC+1). */
const berlin = (day: number, time: string) =>
  new Date(`2026-11-${String(day).padStart(2, "0")}T${time}:00+01:00`);
// 2026-11-18 is a Wednesday, 20 a Friday, 21 a Saturday, 23 a Monday.

describe("restaurantNow", () => {
  it("reads date, weekday and time in the restaurant's time zone", () => {
    // 23:30 UTC on Friday is already Saturday 00:30 in Berlin
    expect(
      restaurantNow(new Date("2026-11-20T23:30:00Z"), "Europe/Berlin"),
    ).toEqual({ date: "2026-11-21", weekday: 6, minutes: 30 });
    expect(
      restaurantNow(new Date("2026-11-20T23:30:00Z"), "America/New_York"),
    ).toEqual({ date: "2026-11-20", weekday: 5, minutes: 18 * 60 + 30 });
  });
});

describe("serviceSpans", () => {
  it("joins a late-night opening that the domain split at midnight", () => {
    expect(serviceSpans(SCHEDULE.openingHours, 5)).toEqual([
      { opens: 690, closes: 870 },
      { opens: 1020, closes: 1440 + 90 },
    ]);
    // the continuation is Friday's, not an opening of its own on Saturday
    expect(serviceSpans(SCHEDULE.openingHours, 6)).toEqual([
      { opens: 1020, closes: 1380 },
    ]);
  });

  it("takes every row from 00:00 as the evening's, in either order (#722)", () => {
    const rows: [Weekday, string, string][] = [
      [6, "00:00", "01:00"],
      [6, "00:00", "03:00"],
    ];
    for (const night of [rows, [...rows].reverse()]) {
      const entered = hours([
        [5, "17:00", "24:00"],
        ...night,
        [6, "17:00", "23:00"],
      ]);
      expect(serviceSpans(entered, 5)).toEqual([
        { opens: 1020, closes: 1440 + 180 },
      ]);
      expect(serviceSpans(entered, 6)).toEqual([{ opens: 1020, closes: 1380 }]);
    }
  });

  it("keeps rows from 00:00 after a day that closes before midnight", () => {
    const own = hours([
      [5, "17:00", "23:00"],
      [6, "00:00", "01:00"],
      [6, "00:00", "03:00"],
    ]);
    expect(serviceSpans(own, 6)).toEqual([
      { opens: 0, closes: 60 },
      { opens: 0, closes: 180 },
    ]);
  });

  it("keeps an interval up to 24:00 without continuation as it is", () => {
    expect(serviceSpans(SCHEDULE.openingHours, 7)).toEqual([
      { opens: 720, closes: 1440 },
    ]);
  });

  it("does not join days that are open around the clock", () => {
    const always = hours(
      ([1, 2, 3, 4, 5, 6, 7] as Weekday[]).map((day) => [
        day,
        "00:00",
        "24:00",
      ]),
    );
    expect(serviceSpans(always, 3)).toEqual([{ opens: 0, closes: 1440 }]);
  });
});

describe("servicePeriodsOn", () => {
  it("carries yesterday's late-night span over midnight", () => {
    expect(servicePeriodsOn(SCHEDULE, "2026-11-21")).toEqual([
      { opens: -420, closes: 90 },
      { opens: 1020, closes: 1380 },
    ]);
  });

  it("serves nothing on a holiday, and not yesterday's span after a holiday", () => {
    const friday = {
      ...SCHEDULE,
      holidays: [
        holiday({ id: "h", firstDay: "2026-11-20", lastDay: "2026-11-20" }),
      ],
    };
    expect(servicePeriodsOn(friday, "2026-11-20")).toEqual([]);
    expect(servicePeriodsOn(friday, "2026-11-21")).toEqual([
      { opens: 1020, closes: 1380 },
    ]);
  });
});

function nextOpeningWords(code: string): NextOpeningWords {
  const { t } = messages(code);
  return {
    weekdays: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) =>
      t(`common.weekdays.${day}`),
    ),
    today: (time) => t("common.storeStatus.nextOpening.today", { time }),
    tomorrow: (time) => t("common.storeStatus.nextOpening.tomorrow", { time }),
    later: (parts) => t("common.storeStatus.nextOpening.later", parts),
  };
}
const DE = nextOpeningWords("de");

describe("storeStatusAt", () => {
  it("is open until the end of the current span", () => {
    expect(storeStatusAt(berlin(18, "12:30"), SCHEDULE, DE)).toEqual({
      open: true,
      closesAt: "14:30",
    });
  });

  it("closes a late-night span after midnight", () => {
    expect(storeStatusAt(berlin(20, "23:00"), SCHEDULE, DE)).toEqual({
      open: true,
      closesAt: "01:30",
    });
    expect(storeStatusAt(berlin(21, "00:45"), SCHEDULE, DE)).toEqual({
      open: true,
      closesAt: "01:30",
    });
  });

  it("says 24:00 for a span up to the end of the day", () => {
    expect(storeStatusAt(berlin(22, "20:00"), SCHEDULE, DE)).toEqual({
      open: true,
      closesAt: "24:00",
    });
  });

  it("names the next opening today, tomorrow or later", () => {
    expect(storeStatusAt(berlin(18, "15:00"), SCHEDULE, DE)).toEqual({
      open: false,
      nextOpening: "17:30 Uhr",
    });
    expect(storeStatusAt(berlin(18, "23:30"), SCHEDULE, DE)).toEqual({
      open: false,
      nextOpening: "morgen um 11:30 Uhr",
    });
    expect(storeStatusAt(berlin(23, "10:00"), SCHEDULE, DE)).toEqual({
      open: false,
      nextOpening: "Mittwoch, 25.11. um 11:30 Uhr",
    });
  });

  it("names the next opening in English", () => {
    const EN = nextOpeningWords("en");
    expect(storeStatusAt(berlin(18, "15:00"), SCHEDULE, EN)).toEqual({
      open: false,
      nextOpening: "at 17:30",
    });
    expect(storeStatusAt(berlin(18, "23:30"), SCHEDULE, EN)).toEqual({
      open: false,
      nextOpening: "tomorrow at 11:30",
    });
    expect(storeStatusAt(berlin(23, "10:00"), SCHEDULE, EN)).toEqual({
      open: false,
      nextOpening: "Wednesday 25/11 at 11:30",
    });
  });

  it("skips holidays", () => {
    const schedule = {
      ...SCHEDULE,
      holidays: [
        holiday({ id: "h", firstDay: "2026-11-18", lastDay: "2026-11-19" }),
      ],
    };
    expect(storeStatusAt(berlin(18, "12:30"), schedule, DE)).toEqual({
      open: false,
      nextOpening: "Freitag, 20.11. um 11:30 Uhr",
    });
  });

  it("decides by the restaurant's clock, not the visitor's", () => {
    // 12:30 in Berlin is 06:30 in New York: open in Berlin
    const instant = berlin(18, "12:30");
    expect(storeStatusAt(instant, SCHEDULE, DE).open).toBe(true);
    expect(
      storeStatusAt(instant, { ...SCHEDULE, timeZone: "America/New_York" }, DE)
        .open,
    ).toBe(false);
  });
});

describe("wishedTimeWindow", () => {
  it("starts at now plus the lead time within the current span", () => {
    expect(wishedTimeWindow(berlin(18, "12:00"), SCHEDULE, 30)).toEqual({
      kind: "open",
      ready: 750,
      span: { opens: 690, closes: 870 },
      earliest: 750,
      latest: 870,
    });
  });

  it("assumes 30 minutes without a lead time", () => {
    const window = wishedTimeWindow(berlin(18, "12:00"), SCHEDULE, null);
    expect(window).toMatchObject({ kind: "open", earliest: 750 });
  });

  it("offers the next span of today before it opens", () => {
    expect(wishedTimeWindow(berlin(18, "15:00"), SCHEDULE, 30)).toMatchObject({
      kind: "open",
      earliest: 1050,
      latest: 1380,
    });
  });

  it("runs past midnight in a late-night span", () => {
    expect(wishedTimeWindow(berlin(20, "23:50"), SCHEDULE, 30)).toMatchObject({
      kind: "open",
      earliest: 1440 + 20,
      latest: 1440 + 90,
    });
    expect(wishedTimeWindow(berlin(21, "00:30"), SCHEDULE, 30)).toMatchObject({
      kind: "open",
      earliest: 60,
      latest: 90,
    });
  });

  it("has nothing left once the last span ends before the order is ready", () => {
    expect(wishedTimeWindow(berlin(18, "22:45"), SCHEDULE, 30)).toEqual({
      kind: "none_left",
    });
  });

  it("knows weekly closing days and holidays", () => {
    expect(wishedTimeWindow(berlin(23, "12:00"), SCHEDULE, 30)).toEqual({
      kind: "closing_day",
      weekday: 1,
    });
    const schedule = {
      ...SCHEDULE,
      holidays: [
        holiday({ id: "h", firstDay: "2026-11-18", lastDay: "2026-11-18" }),
      ],
    };
    expect(wishedTimeWindow(berlin(18, "12:00"), schedule, 30)).toEqual({
      kind: "holiday",
    });
  });

  it("ends a span up to 24:00 at the last slot of the day", () => {
    // Sunday 12:00–24:00: 00:00 would read as the morning of the same day
    expect(wishedTimeWindow(berlin(22, "22:00"), SCHEDULE, 30)).toMatchObject({
      kind: "open",
      earliest: 1350,
      latest: 1435,
    });
    expect(wishedTimeWindow(berlin(22, "23:10"), SCHEDULE, 25)).toMatchObject({
      kind: "open",
      earliest: 1415,
      latest: 1435,
    });
    expect(wishedTimeWindow(berlin(22, "23:40"), SCHEDULE, 30)).toEqual({
      kind: "none_left",
    });
  });

  it("offers no pre-order for the next day", () => {
    // Wednesday 23:30: the plugin refuses an order for Thursday's lunch
    expect(wishedTimeWindow(berlin(18, "23:30"), SCHEDULE, 30).kind).toBe(
      "none_left",
    );
  });
});

describe("openingsToday (#653)", () => {
  const at = (instant: Date, lead: number | null = 30, schedule = SCHEDULE) =>
    openingsToday(instant, schedule, lead).map(({ earliest, latest }) => [
      earliest,
      latest,
    ]);
  const LUNCH = [690, 870];
  const DINNER = [1050, 1380];

  it.each([
    ["before the first opening", "09:00", [LUNCH, DINNER]],
    ["in the first", "12:00", [[750, 870], DINNER]],
    ["at its last possible minute", "14:00", [[870, 870], DINNER]],
    ["in its last minutes", "14:01", [DINNER]],
    ["between the two", "15:00", [DINNER]],
    ["in the last", "18:00", [[1110, 1380]]],
    ["in the last minutes of the last", "22:31", []],
    ["after the last", "23:30", []],
  ])("%s", (_, time, windows) => {
    expect(at(berlin(18, time))).toEqual(windows);
  });

  it("depends on the lead time of the shipping method", () => {
    expect(at(berlin(18, "14:10"), 15)).toEqual([[865, 870], DINNER]);
    expect(at(berlin(18, "14:10"), 30)).toEqual([DINNER]);
    expect(at(berlin(18, "14:10"), null)).toEqual([DINNER]);
  });

  it("offers first what an order for now is offered", () => {
    for (const time of ["09:00", "12:00", "14:00", "14:01", "15:00", "18:00"]) {
      const instant = berlin(18, time);
      expect(openingsToday(instant, SCHEDULE, 30)[0]).toMatchObject(
        wishedTimeWindow(instant, SCHEDULE, 30),
      );
    }
  });

  it("goes on to the next opening when the grid has no time left", () => {
    const schedule = {
      ...SCHEDULE,
      openingHours: hours([
        [3, "11:30", "14:33"],
        [3, "17:30", "23:00"],
      ]),
    };
    expect(at(berlin(18, "14:01"), 30, schedule)).toEqual([DINNER]);
  });

  it("offers nothing on a holiday or a closing day", () => {
    const holidays = [
      holiday({ id: "h", firstDay: "2026-11-18", lastDay: "2026-11-18" }),
    ];
    expect(at(berlin(18, "12:00"), 30, { ...SCHEDULE, holidays })).toEqual([]);
    expect(at(berlin(23, "12:00"))).toEqual([]);
  });

  it("runs into the night, but not into the next day's openings", () => {
    // Friday: lunch, then 17:00 to 01:30
    expect(at(berlin(20, "12:00"))).toEqual([
      [750, 870],
      [1020, 1530],
    ]);
    // Saturday's dinner is another evening while Friday's service runs
    expect(at(berlin(21, "00:30"))).toEqual([[60, 90]]);
    expect(at(berlin(21, "01:01"))).toEqual([[1020, 1380]]);
  });

  it("names an opening the same before and after midnight", () => {
    const [before] = openingsToday(berlin(20, "23:40"), SCHEDULE, 30);
    const [after] = openingsToday(berlin(21, "00:10"), SCHEDULE, 30);
    const [tomorrow] = openingsToday(berlin(21, "12:00"), SCHEDULE, 30);
    expect(after!.key).toBe(before!.key);
    expect(tomorrow!.key).not.toBe(before!.key);
  });

  // the comment of the order has a time and no date
  it("ends an opening before a time that reads as one of last night", () => {
    const schedule = {
      ...SCHEDULE,
      openingHours: hours([
        [3, "11:30", "14:30"],
        [3, "17:00", "24:00"],
        [4, "00:00", "01:30"],
      ]),
    };
    const dinnerUntil = (time: string) =>
      openingsToday(berlin(18, time), schedule, 30)[1];
    // 01:00 of the night to come would be read as in half an hour
    expect(dinnerUntil("00:30")).toMatchObject({
      latest: 1435,
      span: { opens: 1020, closes: 1435 },
    });
    expect(dinnerUntil("01:12")?.latest).toBe(1440 + 35);
    expect(dinnerUntil("02:05")?.latest).toBe(1530);
  });

  it("ends an opening up to 24:00 at the last slot of the day", () => {
    expect(at(berlin(22, "10:00"))).toEqual([[720, 1435]]);
    expect(at(berlin(22, "23:40"))).toEqual([]);
  });

  it("counts the lead time in real minutes in the night of a clock change", () => {
    const night = {
      ...SCHEDULE,
      openingHours: hours([
        [6, "18:00", "24:00"],
        [7, "00:00", "03:00"],
      ]),
    };
    const later = {
      ...night,
      openingHours: hours([
        [6, "18:00", "24:00"],
        [7, "00:00", "05:00"],
      ]),
    };
    // forward at 02:00 on 28 March 2027: half an hour after 01:50 is 03:20
    const forward = new Date("2027-03-28T01:50:00+01:00");
    expect(at(forward, 30, night)).toEqual([]);
    expect(at(forward, 30, later)).toEqual([[200, 300]]);
    expect(wishedTimeWindow(forward, later, 30)).toMatchObject({
      ready: 200,
      earliest: 200,
    });
    // back at 03:00 on 31 October 2027: never a time that seems over
    const back = new Date("2027-10-31T02:50:00+02:00");
    expect(at(back, 30, later)).toEqual([[200, 300]]);
  });

  it("goes by the wall clock on the days it changes", () => {
    const daily = {
      ...SCHEDULE,
      openingHours: hours([
        [7, "11:30", "14:30"],
        [7, "17:30", "23:00"],
      ]),
    };
    // forward on 28 March 2027, back on 31 October 2027
    expect(at(new Date("2027-03-28T12:00:00+02:00"), 30, daily)).toEqual([
      [750, 870],
      DINNER,
    ]);
    expect(at(new Date("2027-10-31T12:00:00+01:00"), 30, daily)).toEqual([
      [750, 870],
      DINNER,
    ]);
    // the hours before and after the change: 01:59 is followed by 03:00
    expect(at(new Date("2027-03-28T01:59:00+01:00"), 30, daily)).toEqual([
      LUNCH,
      DINNER,
    ]);
    expect(at(new Date("2027-03-28T03:00:00+02:00"), 30, daily)).toEqual([
      LUNCH,
      DINNER,
    ]);
    for (const offset of ["+02:00", "+01:00"]) {
      expect(
        at(new Date(`2027-10-31T02:30:00${offset}`), 30, daily),
        `02:30${offset}`,
      ).toEqual([LUNCH, DINNER]);
    }
  });

  it("knows a day with several openings and whether one runs", () => {
    expect(opensSeveralTimes(berlin(18, "12:00"), SCHEDULE)).toBe(true);
    // Saturday has the rest of Friday night and one opening of its own
    expect(opensSeveralTimes(berlin(21, "00:30"), SCHEDULE)).toBe(false);
    expect(isClosedAt(berlin(18, "11:29"), SCHEDULE)).toBe(true);
    expect(isClosedAt(berlin(18, "14:30"), SCHEDULE)).toBe(false);
    expect(isClosedAt(berlin(18, "14:31"), SCHEDULE)).toBe(true);
    expect(isClosedAt(berlin(21, "00:30"), SCHEDULE)).toBe(false);
  });

  it.each([
    [7, 11, "morning"],
    [11.5, 14.5, "noon"],
    [10, 14.5, "noon"],
    [14, 17, "afternoon"],
    [17.5, 23, "evening"],
    [17, 25.5, "evening"],
    [0, 4, "night"],
    [4.9, 14, "night"],
    [5, 10, "morning"],
    // last night's opening, seen after midnight
    [-6, 2, "evening"],
  ])("calls %d to %d the %s", (opens, closes, part) => {
    expect(partOfDay({ opens: opens * 60, closes: closes * 60 })).toBe(part);
  });

  it.each([
    [-0.5, "evening"],
    [0.5, "night"],
    [5, "morning"],
    [11, "noon"],
    [12.75, "noon"],
    [15, "afternoon"],
    [17, "evening"],
    [24.5, "night"],
  ])("calls the time %d one of the %s", (hours, part) => {
    expect(partOfDayAt(hours * 60)).toBe(part);
  });
});

describe("slots", () => {
  it("rounds the first slot up to the 5-minute grid", () => {
    expect(firstSlot(763, 870)).toBe(765);
    expect(firstSlot(765, 870)).toBe(765);
  });

  it("takes the last slot before the end when rounding passes it", () => {
    expect(firstSlot(868, 871)).toBe(870);
    expect(firstSlot(867, 869)).toBeNull();
  });

  it("reads a time after midnight in a window that runs past it", () => {
    expect(minutesInWindow("00:30", 1410, 1530)).toBe(1470);
    expect(minutesInWindow("23:45", 1410, 1530)).toBe(1425);
    // outside: the nearer end decides
    expect(minutesInWindow("02:00", 1410, 1530)).toBe(1440 + 120);
    expect(minutesInWindow("22:00", 1410, 1530)).toBe(1320);
    expect(minutesInWindow("12:00", 690, 870)).toBe(720);
    expect(minutesInWindow("1200", 690, 870)).toBeNull();
  });

  it("formats clock and closing times", () => {
    expect(formatClock(1470)).toBe("00:30");
    expect(formatClock(-420)).toBe("17:00");
    expect(formatClosing(1440)).toBe("24:00");
    expect(formatClosing(1530)).toBe("01:30");
  });
});
