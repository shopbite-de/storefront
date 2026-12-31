import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  decideWish,
  instantIn,
  orderOpenings,
  slotIn,
} from "../../app/utils/orderDays";
import {
  formatClock,
  minutesSince,
  restaurantNow,
  shiftDate,
} from "../../app/utils/restaurantTime";
import {
  toHolidays,
  toOpeningHours,
} from "../../server/adapters/shopware/shop";
import { timeOfDay, timeZone, type ServiceSchedule } from "../../shared/domain";
import {
  decide,
  nightCase,
  randomCase,
  randomFrom,
  type PluginCase,
} from "../oracle/orderingWindow";

/** The hours as the Shopware adapter reads them from the plugin. */
function scheduleOf(shop: PluginCase): ServiceSchedule {
  const zone = timeZone(shop.timeZone);
  const log = (message: string) => {
    throw new Error(message);
  };
  return {
    timeZone: zone,
    openingHours: toOpeningHours(
      {
        apiAlias: "shopbite_business_hour",
        businessHours: shop.rows.map((row) => ({
          dayOfWeek: row.day,
          openingTime: row.opens,
          closingTime: row.closes,
        })),
      } as unknown as Parameters<typeof toOpeningHours>[0],
      log,
    ),
    holidays: toHolidays(
      {
        holidays: shop.holidays.map((day) => ({
          id: day,
          start: `${day}T08:00:00Z`,
          end: `${day}T08:00:00Z`,
        })),
      } as unknown as Parameters<typeof toHolidays>[0],
      zone,
      log,
    ),
  };
}

const BERLIN: PluginCase = {
  timeZone: "Europe/Berlin",
  // Wednesday and Thursday lunch and dinner, Friday into the night,
  // Saturday up to 24:00, closed from Sunday to Tuesday
  rows: [
    { day: 3, opens: "11:30", closes: "14:30" },
    { day: 3, opens: "17:30", closes: "23:00" },
    { day: 4, opens: "11:30", closes: "14:30" },
    { day: 4, opens: "17:30", closes: "23:00" },
    { day: 5, opens: "17:00", closes: "01:30" },
    { day: 6, opens: "17:00", closes: "24:00" },
  ],
  holidays: [],
  lead: 30,
  preorderDays: 7,
};
// 18 November 2026 is a Wednesday
const at = (time: string) => new Date(`2026-11-${time}:00+01:00`);

/** `day: first to last` of every opening offered. */
const offered = (now: Date, change: Partial<PluginCase> = {}) => {
  const shop = { ...BERLIN, ...change };
  return orderOpenings(now, scheduleOf(shop), shop.lead, shop.preorderDays).map(
    (opening) => {
      const first = slotIn(opening, opening.earliest, shop.timeZone)!;
      return `${opening.day}: ${formatClock(first)} to ${formatClock(opening.latest)}`;
    },
  );
};

const decided = (
  now: Date,
  date: string,
  time: string,
  change: Partial<PluginCase> = {},
) => {
  const shop = { ...BERLIN, ...change };
  return decideWish(
    { date, time: timeOfDay(time) },
    now,
    scheduleOf(shop),
    shop.lead,
    shop.preorderDays,
  );
};

/**
 * What the checkout offers (#694).
 *
 * | now                        | today                | later days            |
 * | -------------------------- | -------------------- | --------------------- |
 * | before the opening         | from the opening on  | from opening plus     |
 * |                            |                      | lead time             |
 * | open                       | from now plus lead   | the same              |
 * | after the last opening     | none                 | the same              |
 * | last night's still runs    | last night's, today's| the same              |
 * | closing day, holiday today | none                 | the same              |
 * | a later day is a holiday   | the same             | without that day      |
 * | lead longer than an        | the same             | without that opening  |
 * | opening                    |                      |                       |
 */
describe("orderOpenings (#694)", () => {
  const REST = ["2: 17:30 to 01:30", "3: 17:30 to 23:55"];

  it.each([
    [
      "before the opening",
      "18T09:00",
      ["0: 11:30 to 14:30", "0: 17:30 to 23:00"],
    ],
    ["open", "18T12:02", ["0: 12:35 to 14:30", "0: 17:30 to 23:00"]],
    ["after the last opening", "18T23:30", []],
  ])("%s", (_, now, today) => {
    expect(offered(at(now), { preorderDays: 3 })).toEqual([
      ...today,
      "1: 12:00 to 14:30",
      "1: 18:00 to 23:00",
      ...REST,
    ]);
  });

  it("offers last night's opening and today's own", () => {
    expect(offered(at("21T00:30"), { preorderDays: 1 })).toEqual([
      "-1: 01:00 to 01:30",
      "0: 17:00 to 23:55",
    ]);
  });

  it("offers a later day on a closing day and on a holiday", () => {
    expect(offered(at("22T12:00"), { preorderDays: 3 })).toEqual([
      "3: 12:00 to 14:30",
      "3: 18:00 to 23:00",
    ]);
    expect(offered(at("22T12:00"), { preorderDays: 2 })).toEqual([]);
    expect(
      offered(at("18T12:00"), { preorderDays: 1, holidays: ["2026-11-18"] }),
    ).toEqual(["1: 12:00 to 14:30", "1: 18:00 to 23:00"]);
  });

  it("leaves out a day that is a holiday, with its night", () => {
    expect(
      offered(at("19T23:30"), { preorderDays: 2, holidays: ["2026-11-20"] }),
    ).toEqual(["2: 17:30 to 23:55"]);
    // the night of Friday's opening is on a Saturday that is a holiday
    expect(
      offered(at("19T23:30"), { preorderDays: 2, holidays: ["2026-11-21"] }),
    ).toEqual(["1: 17:30 to 01:30"]);
  });

  it("leaves out openings shorter than the lead time", () => {
    expect(offered(at("18T23:30"), { preorderDays: 1, lead: 240 })).toEqual([
      "1: 21:30 to 23:00",
    ]);
    expect(offered(at("18T23:30"), { lead: 1440 })).toEqual([]);
  });

  it("offers at most two weeks", () => {
    const days = offered(at("18T12:00"), { preorderDays: 99 });
    expect(days.at(-1)).toMatch(/^10:|^14:/);
    expect(days).toEqual(offered(at("18T12:00"), { preorderDays: 14 }));
  });

  it("names an opening the same on every day it is offered", () => {
    const shop = scheduleOf(BERLIN);
    const key = (now: string, day: number) =>
      orderOpenings(at(now), shop, 30, 7).find((one) => one.day === day)!.key;
    expect(key("18T12:00", 2)).toBe(key("20T12:00", 0));
    expect(key("18T12:00", 2)).toBe(key("21T00:10", -1));
  });
});

/** 00:00 to 01:00 and 00:00 to 03:00 both go on from Friday's evening. */
describe("a night in two rows (#722)", () => {
  const rows = [
    { day: 5, opens: "17:00", closes: "24:00" },
    { day: 6, opens: "00:00", closes: "01:00" },
    { day: 6, opens: "00:00", closes: "03:00" },
    { day: 6, opens: "17:00", closes: "22:00" },
  ];

  it("offers no time of it after a holiday evening", () => {
    const shop = { rows, holidays: ["2026-11-20"], preorderDays: 1 };
    expect(offered(at("21T00:10"), shop)).toEqual(["0: 17:00 to 22:00"]);
    expect(offered(at("20T20:00"), shop)).toEqual(["1: 17:30 to 22:00"]);
    expect(decided(at("21T00:10"), "2026-11-21", "02:00", shop)).toEqual({
      refusal: "holiday",
    });
  });

  it("offers it to the end of the longest row on an ordinary night", () => {
    const shop = { rows, preorderDays: 1 };
    expect(offered(at("21T00:10"), shop)).toEqual([
      "-1: 00:40 to 03:00",
      "0: 17:00 to 22:00",
    ]);
    expect(offered(at("20T20:00"), shop)).toEqual([
      "0: 20:30 to 03:00",
      "1: 17:30 to 22:00",
    ]);
  });

  it("offers all of it on the evening without orders for later days", () => {
    const shop = { rows, preorderDays: 0 };
    const now = at("20T20:00");
    expect(offered(now, shop)).toEqual(["0: 20:30 to 03:00"]);
    expect(decided(now, "2026-11-21", "02:30", shop)).toEqual({
      at: "2026-11-21T02:30:00+01:00",
      isForLaterDay: false,
    });
    const wish = at("21T02:30").getTime();
    expect(decide({ ...BERLIN, ...shop }, now.getTime(), wish)).toBe("today");
  });
});

/** One row past midnight, and Saturday has a row from 00:00 of its own. */
describe("an opening from 00:00 beside a night in one row (#722)", () => {
  const shop = {
    rows: [
      { day: 5, opens: "17:00", closes: "01:30" },
      { day: 6, opens: "00:00", closes: "02:30" },
    ],
    preorderDays: 1,
  };

  it("is Saturday's: open after a holiday evening", () => {
    const holidays = ["2026-11-20"];
    expect(offered(at("21T00:10"), { ...shop, holidays })).toEqual([
      "0: 00:40 to 02:30",
    ]);
  });

  it("is Saturday's: closed when Saturday is a holiday", () => {
    const holidays = ["2026-11-21"];
    expect(offered(at("20T20:00"), { ...shop, holidays })).toEqual([
      "0: 20:30 to 01:30",
    ]);
  });
});

describe("decideWish (#694)", () => {
  it.each([
    [
      "today",
      "18T12:00",
      "2026-11-18",
      "13:00",
      "2026-11-18T13:00:00+01:00",
      false,
    ],
    [
      "with the grace",
      "18T12:00",
      "2026-11-18",
      "12:25",
      "2026-11-18T12:25:00+01:00",
      false,
    ],
    [
      "another day",
      "18T12:00",
      "2026-11-19",
      "18:00",
      "2026-11-19T18:00:00+01:00",
      true,
    ],
    [
      "its night",
      "18T12:00",
      "2026-11-21",
      "00:30",
      "2026-11-21T00:30:00+01:00",
      true,
    ],
    [
      "while closed",
      "22T12:00",
      "2026-11-25",
      "12:00",
      "2026-11-25T12:00:00+01:00",
      true,
    ],
  ])("takes %s", (_, now, date, time, moment, isForLaterDay) => {
    expect(decided(at(now), date, time)).toEqual({
      at: moment,
      isForLaterDay,
    });
  });

  it.each([
    ["18T12:00", "2026-11-18", "11:30", "past"],
    ["18T12:00", "2026-11-18", "12:15", "too_soon"],
    ["18T12:00", "2026-11-18", "16:00", "closed"],
    ["18T12:00", "2026-11-19", "11:45", "closed"],
    ["18T12:00", "2026-11-22", "18:00", "closed"],
    ["18T12:00", "2026-11-26", "18:00", "too_far"],
    ["18T12:00", "2027-11-26", "18:00", "too_far"],
  ])("at %s refuses %s %s: %s", (now, date, time, refusal) => {
    expect(decided(at(now), date, time)).toEqual({ refusal });
  });

  it("refuses a holiday", () => {
    const holidays = ["2026-11-19"];
    expect(
      decided(at("18T12:00"), "2026-11-19", "18:00", { holidays }),
    ).toEqual({ refusal: "holiday" });
  });

  it("sends the hour that comes twice with the pass that is possible", () => {
    // back at 03:00 on 31 October 2027, a Sunday
    const shop = {
      rows: [{ day: 6, opens: "18:00", closes: "05:00" }],
      preorderDays: 1,
    };
    const early = {
      ...shop,
      rows: [{ day: 7, opens: "01:30", closes: "05:00" }],
    };
    const saturday = new Date("2027-10-30T12:00:00+02:00");
    expect(decided(saturday, "2027-10-31", "02:30", shop)).toMatchObject({
      at: "2027-10-31T02:30:00+02:00",
    });
    // an hour and a half after 01:30 the clock shows 02:00 again
    expect(
      decided(saturday, "2027-10-31", "02:30", { ...early, lead: 90 }),
    ).toMatchObject({ at: "2027-10-31T02:30:00+01:00" });
    // in that night itself no time that seems over
    expect(
      decided(
        new Date("2027-10-31T02:40:00+02:00"),
        "2027-10-31",
        "02:30",
        shop,
      ),
    ).toEqual({ refusal: "too_soon" });
    // forward at 02:00 on 28 March 2027: 02:30 does not exist
    expect(
      decided(
        new Date("2027-03-27T12:00:00+01:00"),
        "2027-03-28",
        "02:30",
        shop,
      ),
    ).toEqual({ refusal: "closed" });
  });
});

/** The plugin decides at the end; whatever is offered it has to take. */
describe("against the plugin's own rule", () => {
  type Answered = {
    shop: PluginCase;
    now: number;
    wishes: number[];
    answers: string[];
  };
  const answered = JSON.parse(
    readFileSync(
      new URL("../oracle/orderingWindow.json", import.meta.url),
      "utf8",
    ),
  ) as Answered[];

  it("has a port that answers like the PHP code", () => {
    const seen = new Set<string>();
    for (const { shop, now, wishes, answers } of answered) {
      wishes.forEach((wish, index) => {
        seen.add(answers[index]!);
        expect(
          decide(shop, now, wish),
          JSON.stringify({ shop, now, wish }),
        ).toBe(answers[index]);
      });
    }
    expect([...seen].sort()).toEqual([
      "later",
      "today",
      "wish-closed",
      "wish-holiday",
      "wish-past",
      "wish-too-far",
      "wish-too-soon",
    ]);
  });

  const ROUNDS = Number(process.env.ORDER_DAYS_ROUNDS ?? 80);

  /** How many times it offered, each one the plugin takes. */
  function offeredAndTaken(shop: PluginCase, now: number): number {
    const schedule = scheduleOf(shop);
    const instant = new Date(now);
    let times = 0;
    for (const opening of orderOpenings(
      instant,
      schedule,
      shop.lead,
      shop.preorderDays,
    )) {
      const { earliest, latest } = opening;
      const all: number[] = [];
      for (
        let slot = slotIn(opening, earliest, shop.timeZone);
        slot !== null;
        slot = slotIn(opening, slot + 5, shop.timeZone)
      ) {
        all.push(slot);
      }
      expect(all.length).toBeGreaterThan(0);
      // the first, the last and some between
      const step = Math.max(1, Math.floor(all.length / 12));
      for (const minutes of all.filter(
        (_, index) => index % step === 0 || index === all.length - 1,
      )) {
        times++;
        const wish = instantIn(opening, minutes, shop.timeZone)!;
        const why = JSON.stringify({
          shop,
          instant,
          minutes,
          earliest,
          latest,
        });
        expect(decide(shop, now, wish), why).toMatch(/^(today|later)$/);
        // what the browser sends is a date and a time: the same moment
        const wall = restaurantNow(new Date(wish), shop.timeZone);
        const decision = decideWish(
          { date: wall.date, time: timeOfDay(wall.minutes) },
          instant,
          schedule,
          shop.lead,
          shop.preorderDays,
        );
        expect("at" in decision, why).toBe(true);
        const sent = decision as { at: string; isForLaterDay: boolean };
        const answer = decide(shop, now, Date.parse(sent.at));
        expect(answer, why).toMatch(/^(today|later)$/);
        // the day is named for the restaurant whenever the plugin says so
        if (answer === "later") expect(sent.isForLaterDay, why).toBe(true);
      }
    }
    return times;
  }

  it("offers only times that the plugin takes", { timeout: 600_000 }, () => {
    const random = randomFrom(1);
    let times = 0;
    for (let round = 0; round < ROUNDS; round++) {
      const { shop, now } = randomCase(random);
      times += offeredAndTaken(shop, now);
    }
    expect(times).toBeGreaterThan(ROUNDS * 5);
  });

  it(
    "refuses what the plugin refuses, and hardly more",
    { timeout: 600_000 },
    () => {
      const random = randomFrom(2);
      let taken = 0;
      let missed = 0;
      const reasons = { asked: 0, same: 0 };
      for (let round = 0; round < ROUNDS * 5; round++) {
        const { shop, now } = randomCase(random);
        const today = restaurantNow(new Date(now), shop.timeZone).date;
        const date = shiftDate(
          today,
          Math.floor(random() * (shop.preorderDays + 3)) - 1,
        );
        const minutes = Math.floor(random() * 288) * 5;
        const decision = decideWish(
          { date, time: timeOfDay(minutes) },
          new Date(now),
          scheduleOf(shop),
          shop.lead,
          shop.preorderDays,
        );
        // every moment with this date and time
        const answers: string[] = [];
        const wall = Date.parse(`${date}T00:00:00Z`) + minutes * 60_000;
        for (let offset = 840; offset >= -720; offset -= 30) {
          const moment = wall - offset * 60_000;
          const here = restaurantNow(new Date(moment), shop.timeZone);
          if (here.date === date && here.minutes === minutes) {
            answers.push(decide(shop, now, moment));
          }
        }
        const isPossible = answers.some((one) => /^(today|later)$/.test(one));
        const why = JSON.stringify({
          shop,
          now: new Date(now),
          date,
          minutes,
          answers,
          decision,
        });
        if ("at" in decision) {
          taken++;
          expect(decide(shop, now, Date.parse(decision.at)), why).toMatch(
            /^(today|later)$/,
          );
        } else if (isPossible) missed++;
        else if (answers.length === 1) {
          reasons.asked++;
          if (answers[0] === `wish-${decision.refusal.replace("_", "-")}`) {
            reasons.same++;
          }
        }
      }
      expect(taken).toBeGreaterThan(ROUNDS / 4);
      // 24:00 of an opening that ends there, and the hour that comes twice
      // or of the coming night, which reads as one of last night
      expect(missed).toBeLessThan(Math.max(4, taken / 25));
      expect(reasons.same / reasons.asked).toBeGreaterThan(0.95);
    },
  );

  it(
    "takes in a night in two rows what the plugin takes there",
    { timeout: 600_000 },
    () => {
      const random = randomFrom(722);
      const seen = new Map<string, number>();
      for (let round = 0; round < ROUNDS * 1.5; round++) {
        const { shop, now, midnight, holiday, change } = nightCase(random);
        const schedule = scheduleOf(shop);
        offeredAndTaken(shop, now);
        const day = restaurantNow(new Date(midnight), shop.timeZone).weekday;
        const lastClosing = Math.max(
          ...shop.rows
            .filter((row) => row.day === day && row.opens === "00:00")
            .map((row) => timeOfDay(row.closes).minutes),
        );
        // after midnight, up to an hour after the last row can end
        for (let minutes = 5; minutes <= 300; minutes += 5) {
          const wish = midnight + minutes * 60_000;
          const wall = restaurantNow(new Date(wish), shop.timeZone);
          const wished = { date: wall.date, time: timeOfDay(wall.minutes) };
          const decision = decideWish(
            wished,
            new Date(now),
            schedule,
            shop.lead,
            shop.preorderDays,
          );
          // the hour that comes twice: either pass
          const passes = change === null ? [0] : [-60, -30, 0, 30, 60];
          const isTaken = passes.some((away) => {
            const at = wish + away * 60_000;
            const here = restaurantNow(new Date(at), shop.timeZone);
            return (
              here.date === wall.date &&
              here.minutes === wall.minutes &&
              /^(today|later)$/.test(decide(shop, now, at))
            );
          });
          const why = JSON.stringify({ shop, now: new Date(now), wished });
          // where the storefront takes less than the plugin
          const today = restaurantNow(new Date(now), shop.timeZone);
          const onTheClock = minutesSince(today.date, wall);
          const isStricter =
            // the coming night, when the comment, which has no date, would
            // name last night with that time
            onTheClock >= today.minutes + 1440 - 35 ||
            // shown after the closing time, though that comes later: 02:35
            // before the second 02:30, 03:20 when 02:30 is skipped
            (change !== null && wall.minutes > lastClosing) ||
            // the second 02:00, when now plus the lead time is the first 02:35
            (change === "back" && onTheClock < today.minutes + shop.lead) ||
            // in the grace, when now plus the lead time is past the skipped hour
            (change === "forward" && wish < now + shop.lead * 60_000);
          if ("at" in decision || !isStricter) {
            expect("at" in decision, why).toBe(isTaken);
          }
          const kind = `${holiday}, ${change ?? "no change"}`;
          seen.set(kind, (seen.get(kind) ?? 0) + Number(isTaken));
        }
      }
      for (const change of ["no change", "forward", "back"]) {
        // taken on an ordinary night and before a holiday, not after one
        expect(seen.get(`none, ${change}`), change).toBeGreaterThan(0);
        expect(seen.get(`on, ${change}`), change).toBeGreaterThan(0);
        expect(seen.get(`before, ${change}`), change).toBe(0);
        expect(seen.get(`both, ${change}`), change).toBe(0);
      }
    },
  );
});
