import { describe, expect, it } from "vitest";
import {
  expectedTime,
  isPastCooking,
  minutesUntilKitchen,
  orderStatusMessage,
} from "../../app/utils/orderStatus";
import type { Order } from "../../shared/domain";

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
