import { describe, expect, it } from "vitest";
import {
  expectedTime,
  isPastCooking,
  minutesUntilKitchen,
  orderStatusMessage,
} from "../../app/utils/orderStatus";
import type { Order, ServiceSchedule } from "../../shared/domain";

const ZONE = "Europe/Berlin";
const order = (
  placedAt: string,
  wished: { date: string; minutes: number } | null = null,
) =>
  ({
    placedAt,
    wishedTime: wished && {
      date: wished.date,
      time: { minutes: wished.minutes },
    },
  }) as Order;

describe("the time an order is expected at", () => {
  it("is the wished time", () => {
    expect(
      expectedTime(
        order("2026-11-21T17:00:00Z", { date: "2026-11-21", minutes: 1155 }),
        30,
        ZONE,
      ),
    ).toEqual({ time: "19:15", isApproximate: false });
  });

  it("without one is the lead time after the order, on the restaurant's clock", () => {
    const placed = order("2026-11-21T22:50:00Z");
    expect(expectedTime(placed, 30, ZONE)).toEqual({
      time: "00:20",
      isApproximate: true,
    });
    expect(expectedTime(placed, 30, "America/New_York")?.time).toBe("18:20");
  });

  it("is unknown without a lead time", () => {
    expect(expectedTime(order("2026-11-21T17:00:00Z"), null, ZONE)).toBeNull();
  });
});

describe("an order no kitchen is cooking any more", () => {
  // due 00:20 on the 22nd (placed at 23:50 of the 21st)
  const late = order("2026-11-21T22:50:00Z", {
    date: "2026-11-22",
    minutes: 20,
  });
  it.each([
    ["when it is placed", late, "2026-11-21T22:50:00Z", false],
    ["2:59 h after its time", late, "2026-11-22T02:19:00Z", false],
    ["3 h after its time", late, "2026-11-22T02:20:00Z", true],
    [
      "on the afternoon of an order for the evening",
      order("2026-11-21T10:00:00Z", { date: "2026-11-21", minutes: 1260 }),
      "2026-11-21T19:00:00Z",
      false,
    ],
    [
      "without a wished time, from the lead time on",
      order("2026-11-21T17:00:00Z"),
      "2026-11-21T20:30:00Z",
      true,
    ],
  ])("%s", (_, placed, now, isOver) => {
    expect(isPastCooking(placed, 30, ZONE, new Date(now))).toBe(isOver);
  });
});

describe("the minutes until the kitchen has to start (#653)", () => {
  // wished for 19:15 in Berlin
  const evening = order("2026-11-21T11:00:00Z", {
    date: "2026-11-21",
    minutes: 1155,
  });
  it.each([
    ["hours ahead", evening, 30, "2026-11-21T11:00:00Z", 375],
    ["a minute before", evening, 30, "2026-11-21T17:14:00Z", 1],
    [
      "30 minutes before its last moment",
      evening,
      30,
      "2026-11-21T17:15:00Z",
      0,
    ],
    ["later for a pickup", evening, 15, "2026-11-21T17:15:00Z", 15],
    [
      "without a lead time as with 30 minutes",
      evening,
      null,
      "2026-11-21T17:14:00Z",
      1,
    ],
    ["once it is due", evening, 30, "2026-11-21T19:00:00Z", 0],
    [
      "without a wished time",
      order("2026-11-21T11:00:00Z"),
      30,
      "2026-11-21T11:00:00Z",
      0,
    ],
    [
      "for a time after midnight",
      order("2026-11-21T19:00:00Z", { date: "2026-11-22", minutes: 30 }),
      30,
      "2026-11-21T20:30:00Z",
      120,
    ],
  ])("%s", (_, placed, lead, now, minutes) => {
    expect(minutesUntilKitchen(placed, lead, ZONE, new Date(now))).toBe(
      minutes,
    );
  });
});

/**
 * Lunch 11:30 to 14:30, dinner 17:30 to 01:00 on Saturday; Sunday from 12:00.
 * 21 November 2026 is a Saturday, delivery takes 30 minutes.
 */
describe("the minutes until the kitchen starts, by the opening (#707)", () => {
  const span = (weekday: number, opens: number, closes: number) => ({
    weekday,
    interval: { opens: { minutes: opens }, closes: { minutes: closes } },
  });
  const schedule = {
    timeZone: ZONE,
    openingHours: {
      intervals: [
        span(6, 690, 870),
        span(6, 1050, 1440),
        span(7, 0, 60),
        span(7, 720, 1260),
      ],
    },
    holidays: [],
  } as unknown as ServiceSchedule;
  const saturday = (minutes: number) =>
    order("2026-11-21T09:00:00Z", { date: "2026-11-21", minutes });

  it.each([
    ["until the opening", saturday(700), "2026-11-21T10:05:00Z", 25],
    ["the same in the last minute", saturday(720), "2026-11-21T10:29:00Z", 1],
    ["0 once it opens", saturday(700), "2026-11-21T10:30:00Z", 0],
    ["until the second opening", saturday(1070), "2026-11-21T16:20:00Z", 10],
    [
      "later in it, by the wished time",
      saturday(1260),
      "2026-11-21T16:20:00Z",
      160,
    ],
    [
      "until its opening, seen from the end of the one before",
      saturday(1050),
      "2026-11-21T13:30:00Z",
      180,
    ],
    ["0 when it is due in it", saturday(870), "2026-11-21T13:00:00Z", 0],
    ["0 after closing", saturday(870), "2026-11-21T13:31:00Z", 0],
    [
      "for a time after midnight, before the evening",
      order("2026-11-21T09:00:00Z", { date: "2026-11-22", minutes: 30 }),
      "2026-11-21T15:30:00Z",
      420,
    ],
    [
      "0 when no opening has it any more: only the wished time counts",
      saturday(1030),
      "2026-11-21T15:50:00Z",
      0,
    ],
    [
      "until its opening also while an earlier one runs",
      saturday(1055),
      "2026-11-21T13:20:00Z",
      190,
    ],
  ])("%s", (_, placed, now, minutes) => {
    expect(minutesUntilKitchen(placed, 30, ZONE, new Date(now), schedule)).toBe(
      minutes,
    );
  });

  // "In der Küche" is never taken back: whatever the hours, through a
  // day and a night, for times all over it
  const close = {
    ...schedule,
    // 14:45 is within an hour of the end of the opening before
    openingHours: {
      intervals: [
        span(6, 690, 870),
        span(6, 885, 960),
        span(6, 1050, 1440),
        span(7, 0, 60),
        span(7, 720, 1260),
      ],
    },
  } as unknown as ServiceSchedule;
  const holiday = (day: string) => ({
    ...close,
    holidays: [{ id: "h", firstDay: day, lastDay: day }],
  });
  const SUNDAY = holiday("2026-11-22") as unknown as ServiceSchedule;
  const SATURDAY = holiday("2026-11-21") as unknown as ServiceSchedule;
  it.each([
    ["the hours stay", close, close],
    ["Sunday is a holiday", SUNDAY, SUNDAY],
    ["Saturday becomes a holiday", close, SATURDAY],
    ["Sunday becomes a holiday", close, SUNDAY],
    ["the hours can no longer be read", close, null],
  ])("never begin again once they are over: %s", (_, before, after) => {
    const start = Date.parse("2026-11-20T23:00:00Z");
    const back: string[] = [];
    for (const [date, last] of [
      ["2026-11-21", 1435],
      ["2026-11-22", 60],
    ] as const) {
      for (let minutes = 0; minutes <= last; minutes += 15) {
        const placed = order("2026-11-20T23:00:00Z", { date, minutes });
        const left = (at: number, hours: ServiceSchedule | null) =>
          minutesUntilKitchen(
            placed,
            30,
            ZONE,
            new Date(start + at * 60_000),
            hours,
          );
        let hasStarted = false;
        for (let at = 0; at < 26 * 60; at += 5) {
          if (hasStarted && (left(at, before) || left(at, after))) {
            back.push(`${date} ${minutes} at ${at}`);
            break;
          }
          hasStarted ||= left(at, before) === 0;
        }
      }
    }
    expect(back).toEqual([]);
  });

  it("stay over for an order after midnight on a holiday", () => {
    const placed = order("2026-11-21T19:00:00Z", {
      date: "2026-11-22",
      minutes: 30,
    });
    for (const now of ["2026-11-21T22:59:00Z", "2026-11-21T23:00:00Z"]) {
      expect(minutesUntilKitchen(placed, 30, ZONE, new Date(now), SUNDAY)).toBe(
        0,
      );
    }
  });
});

describe("the name of an order's status", () => {
  it.each([
    ["open", false, "order.orderStatus.open"],
    ["in_progress", false, "order.orderStatus.inProgress"],
    ["completed", false, "order.orderStatus.completed"],
    ["cancelled", false, "order.orderStatus.cancelled"],
    // the words of its own page
    ["open", true, "order.progress.open.title"],
    ["in_progress", true, "order.progress.open.title"],
    ["completed", true, "order.orderStatus.completed"],
    ["cancelled", true, "order.orderStatus.cancelled"],
  ] as const)("%s, for later: %s", (status, isForLater, message) => {
    expect(orderStatusMessage(status, isForLater)).toBe(message);
  });
});
