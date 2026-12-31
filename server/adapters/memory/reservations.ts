import { randomBytes } from "node:crypto";
import {
  deepFreeze,
  DomainError,
  type Id,
  type Reservation,
  type ReservationOffer,
  type ReservationState,
  type ServiceSchedule,
  type TableOption,
  type TableOptions,
  type TableRequest,
  type WishAnswer,
} from "../../../shared/domain";
import { instantsOf, isoIn } from "../../../app/utils/orderDays";
import {
  isHolidayOn,
  restaurantNow,
  serviceSpans,
  shiftDate,
  weekdayOfDate,
} from "../../../app/utils/restaurantTime";
import type { ReservationPort, ReservationSender } from "../../ports";

/** A table guests can ask for online. */
export type MemoryTable = Readonly<{
  name: string;
  room: Readonly<{ id: Id; name: string }>;
  seats: number;
}>;

export type MemoryReservations = Readonly<{
  /** Read on every request: a behaviour scenario changes it while it runs. */
  offer: () => ReservationOffer | undefined;
  schedule: () => ServiceSchedule;
  tables: () => readonly MemoryTable[];
  now?: () => number;
}>;

const MINUTE_MS = 60_000;
const DAY_MS = 1_440 * MINUTE_MS;
/** The ShopBite plugin's defaults, a visit always as long. */
const VISIT_MINUTES = 120;
const NOTICE_MINUTES = 120;
const LAST_ARRIVAL_MINUTES = 60;
const HOLD_MINUTES = 120;
const LAST_ANSWER_MINUTES = 30;
const MAX_OPTIONS = 4;
const MINUTES_BETWEEN = 30;
const MINUTES_AROUND = 120;
const NEXT_DAYS = 3;
const REQUESTS_PER_ADDRESS = 3;
const REQUESTS_WINDOW_MS = 600_000;
const MAX_STORED = 1_000;

type Stored = {
  code: string;
  request: TableRequest;
  state: ReservationState;
  day: string;
  from: number;
  to: number;
  table: MemoryTable;
  answerBy: number;
};

type Start = Readonly<{ day: string; at: number }>;

/** The restaurant's side, for the behaviour tests and the contract suite. */
export type MemoryReservationDesk = Readonly<{
  port: ReservationPort;
  /** The staff answers or cancels, or the time to answer is over. */
  answer: (
    code: string,
    state: "confirmed" | "declined" | "expired" | "cancelled",
  ) => void;
  /** The staff moves the visit, by so many minutes. */
  move: (code: string, minutes: number) => void;
  /** Reservations off altogether: nobody gets an answer about one. */
  switchOff: (isOff: boolean) => void;
  requests: () => readonly Readonly<{
    code: string;
    request: TableRequest;
    state: ReservationState;
  }>[];
}>;

/**
 * ReservationPort in memory (#714): the rules of the ShopBite plugin as far
 * as a guest notices them (nearest free times, one table per request, the
 * attempt that counts once, three requests per address in ten minutes, no
 * cancelling once the visit has begun). Nobody confirms anything here
 * unless `answer` does.
 */
export function createMemoryReservations(
  restaurant: MemoryReservations,
): MemoryReservationDesk {
  const now = restaurant.now ?? Date.now;
  const stored = new Map<string, Stored>();
  const sent = new Map<string, number[]>();
  let isOff = false;

  function offer(): ReservationOffer {
    const offered = restaurant.offer();
    if (!offered) {
      throw new DomainError(
        "reservations_off",
        "Guests cannot ask for a table.",
      );
    }
    return offered;
  }

  /** The instants of a day's service, its opening and each quarter hour. */
  function startsOf(day: string): Start[] {
    const { holidays, openingHours, timeZone } = restaurant.schedule();
    if (isHolidayOn(holidays, day)) return [];
    return serviceSpans(openingHours, weekdayOfDate(day)).flatMap(
      ({ opens, closes }) => {
        const minutes = [opens];
        for (
          let next = Math.floor(opens / 15) * 15 + 15;
          next <= closes - LAST_ARRIVAL_MINUTES;
          next += 15
        ) {
          minutes.push(next);
        }
        return minutes.flatMap((minute) =>
          instantsOf(day, minute, timeZone).times.map((at) => ({ day, at })),
        );
      },
    );
  }

  const today = () =>
    restaurantNow(new Date(now()), restaurant.schedule().timeZone).date;
  const isInTime = ({ at }: Start) => at >= now() + NOTICE_MINUTES * MINUTE_MS;

  function tableAt(at: number, people: number, roomId?: Id | null) {
    const end = at + VISIT_MINUTES * MINUTE_MS;
    const taken = new Set(
      [...stored.values()]
        .filter(
          ({ state, from, to }) =>
            ["requested", "confirmed"].includes(state) && from < end && at < to,
        )
        .map(({ table }) => table),
    );
    return restaurant
      .tables()
      .filter(
        (table) =>
          table.seats >= people &&
          !taken.has(table) &&
          (!roomId || table.room.id === roomId),
      )
      .sort((one, other) => one.seats - other.seats)[0];
  }

  function free(
    day: string,
    people: number,
  ): (Start & { table: MemoryTable })[] {
    return startsOf(day)
      .filter(isInTime)
      .flatMap((start) => {
        const table = tableAt(start.at, people);
        return table ? [{ ...start, table }] : [];
      });
  }

  function nearest<T extends Start>(starts: T[], wish: number, within: number) {
    const chosen: T[] = [];
    for (const start of [...starts].sort(
      (one, other) =>
        Math.abs(one.at - wish) - Math.abs(other.at - wish) ||
        one.at - other.at,
    )) {
      if (Math.abs(start.at - wish) > within * MINUTE_MS) break;
      if (
        chosen.every(
          ({ at }) => Math.abs(at - start.at) >= MINUTES_BETWEEN * MINUTE_MS,
        )
      ) {
        chosen.push(start);
      }
      if (chosen.length === MAX_OPTIONS) break;
    }
    return chosen;
  }

  function options(people: number, day: string, wish: number): TableOptions {
    const { largestGroup, daysAhead } = offer();
    const { timeZone, holidays } = restaurant.schedule();
    if (people > largestGroup) {
      return deepFreeze({
        timeZone,
        people,
        wished: null,
        options: [],
        reason: "group_too_large",
      });
    }
    const lastDay = shiftDate(today(), daysAhead);
    const ofDay = day > lastDay ? [] : free(day, people);
    const exact = ofDay.find(({ at }) => at === wish);
    const isStart = startsOf(day).some(({ at }) => at === wish);
    const wished: WishAnswer = exact
      ? "free"
      : wish < now() + NOTICE_MINUTES * MINUTE_MS
        ? "too_soon"
        : day > lastDay
          ? "too_far"
          : isHolidayOn(holidays, day)
            ? "holiday"
            : isStart
              ? "taken"
              : wish % (15 * MINUTE_MS)
                ? "between"
                : "closed";
    let found = exact ? [exact] : nearest(ofDay, wish, MINUTES_AROUND);
    if (!found.length) found = nearest(ofDay, wish, Infinity);
    if (!found.length) {
      const open: string[] = [];
      for (
        let other = shiftDate(day, 1);
        other <= lastDay && open.length < NEXT_DAYS;
        other = shiftDate(other, 1)
      ) {
        if (startsOf(other).some(isInTime)) open.push(other);
      }
      found = open.flatMap((other) => {
        const days = Math.round((Date.parse(other) - Date.parse(day)) / DAY_MS);
        return nearest(
          free(other, people),
          wish + days * DAY_MS,
          MINUTES_AROUND,
        ).slice(0, 1);
      });
    }
    return deepFreeze({
      timeZone,
      people,
      wished,
      options: found.map(({ day: ofService, at, table }): TableOption => ({
        day: ofService,
        startsAt: isoIn(at, timeZone),
        endsAt: isoIn(at + VISIT_MINUTES * MINUTE_MS, timeZone),
        room: { ...table.room },
        table: { name: table.name },
      })),
      reason: found.length ? null : "nothing_free",
    });
  }

  function shown(entry: Stored): Reservation {
    const { timeZone } = restaurant.schedule();
    if (entry.state === "requested" && now() >= entry.answerBy) {
      entry.state = "expired";
    }
    const isOver = entry.state === "confirmed" && now() >= entry.to;
    const state = isOver ? "over" : entry.state;
    const isTheirs = state === "requested" || state === "confirmed";
    return deepFreeze({
      state,
      timeZone,
      day: entry.day,
      startsAt: isoIn(entry.from, timeZone),
      endsAt: isoIn(entry.to, timeZone),
      people: entry.request.people,
      tables: isTheirs
        ? [{ name: entry.table.name, room: entry.table.room.name }]
        : [],
      answerBy: state === "requested" ? isoIn(entry.answerBy, timeZone) : null,
      canCancel:
        now() < entry.from &&
        !["declined", "cancelled", "over"].includes(state),
    });
  }

  function limit({ forwardedFor }: ReservationSender) {
    const address = forwardedFor?.split(",")[0]?.trim() || "unknown";
    const recent = (sent.get(address) ?? []).filter(
      (at) => now() - at < REQUESTS_WINDOW_MS,
    );
    if (recent.length >= REQUESTS_PER_ADDRESS) {
      throw new DomainError("rate_limited", "Too many table requests.", {
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((recent[0]! + REQUESTS_WINDOW_MS - now()) / 1000),
        ),
      });
    }
    sent.delete(address);
    sent.set(address, [...recent, now()]);
    if (sent.size > MAX_STORED) sent.delete(sent.keys().next().value!);
  }

  function refuseWhenOff() {
    if (isOff) {
      throw new DomainError("reservations_off", "Reservations are off.");
    }
  }

  function byCode(code: string): Stored {
    // also while guests cannot ask: whoever has asked keeps the answer
    const entry = stored.get(code);
    if (!entry) {
      throw new DomainError("not_found", "There is no such reservation.");
    }
    return entry;
  }

  const port: ReservationPort = {
    findTables: async ({ people, day, time }) => {
      const { timeZone, openingHours } = restaurant.schedule();
      const [hours, minutes] = time.split(":").map(Number) as [number, number];
      const ofDay = hours * 60 + minutes;
      const at = (minute: number) => {
        const { times, instead } = instantsOf(day, minute, timeZone);
        return times[0] ?? instead;
      };
      // 01:00 of a day open until 01:30 is in the night that follows, also
      // when nobody is taken so late
      const spans = serviceSpans(openingHours, weekdayOfDate(day));
      const isServed = (minute: number) =>
        spans.some(({ opens, closes }) => opens <= minute && minute < closes);
      const wish =
        !isServed(ofDay) && isServed(ofDay + 1440) ? ofDay + 1440 : ofDay;
      return options(people, day, at(wish));
    },
    request: async (request, sender) => {
      for (const entry of stored.values()) {
        if (entry.request.attemptId === request.attemptId) {
          return deepFreeze({ ...shown(entry), code: entry.code });
        }
      }
      const { largestGroup, daysAhead } = offer();
      const from = Date.parse(request.startsAt);
      const { date } = restaurantNow(
        new Date(from),
        restaurant.schedule().timeZone,
      );
      const start = [shiftDate(date, -1), date]
        .filter((day) => day <= shiftDate(today(), daysAhead))
        .flatMap(startsOf)
        .find(({ at }) => at === from);
      const table =
        start && isInTime(start) && request.people <= largestGroup
          ? tableAt(from, request.people, request.roomId)
          : undefined;
      if (!start || !table) {
        throw new DomainError(
          "reservation_not_available",
          "The table is not free.",
          { options: options(request.people, start?.day ?? date, from) },
        );
      }
      limit(sender);
      const entry: Stored = {
        code: randomBytes(32).toString("base64url"),
        request: structuredClone(request),
        state: "requested",
        day: start.day,
        from,
        to: from + VISIT_MINUTES * MINUTE_MS,
        table,
        answerBy: Math.min(
          now() + HOLD_MINUTES * MINUTE_MS,
          from - LAST_ANSWER_MINUTES * MINUTE_MS,
        ),
      };
      stored.set(entry.code, entry);
      if (stored.size > MAX_STORED) stored.delete(stored.keys().next().value!);
      return deepFreeze({ ...shown(entry), code: entry.code });
    },
    getReservation: async (code) => {
      refuseWhenOff();
      return shown(byCode(code));
    },
    cancel: async (code) => {
      refuseWhenOff();
      const entry = byCode(code);
      const reservation = shown(entry);
      if (reservation.state === "cancelled") return reservation;
      if (!reservation.canCancel) {
        throw new DomainError(
          "reservation_not_cancellable",
          "It is too late to cancel.",
          { reservation },
        );
      }
      entry.state = "cancelled";
      return shown(entry);
    },
  };
  return {
    port,
    answer: (code, state) => {
      byCode(code).state = state;
    },
    switchOff: (off) => {
      isOff = off;
    },
    move: (code, minutes) => {
      const entry = byCode(code);
      entry.from += minutes * MINUTE_MS;
      entry.to += minutes * MINUTE_MS;
      entry.day = restaurantNow(
        new Date(entry.from),
        restaurant.schedule().timeZone,
      ).date;
    },
    requests: () =>
      [...stored.values()].map(({ code, request, state }) => ({
        code,
        request,
        state,
      })),
  };
}
