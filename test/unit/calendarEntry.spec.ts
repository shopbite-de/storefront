import ICAL from "ical.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CalendarEntry, Reservation } from "../../shared/domain";
import { stubNitro } from "./nitroStubs";

/**
 * A table for the guest's calendar, on the server (#747). The page's side is
 * the table in `test/nuxt/useReservation.test.ts`.
 *
 * | switch | state                | taken on this device | the answer says        |
 * | ------ | -------------------- | -------------------- | ---------------------- |
 * | off    | any                  | any                  | nothing                |
 * | on     | requested, expired   | any                  | no file: room is kept  |
 * | on     | confirmed, to come   | nothing              | file                   |
 * | on     | confirmed, to come   | for this time        | file, "same"           |
 * | on     | confirmed, moved     | for the time before  | file, "other"          |
 * | on     | other people or end  | for the one before   | file, "other"          |
 * | on     | moved back again     | for this time        | file, "same"           |
 * | on     | confirmed, has begun | any                  | nothing                |
 * | on     | cancelled            | nothing              | nothing                |
 * | on     | cancelled, by anyone | any                  | no file, but taken     |
 * | on     | all others           | any                  | nothing                |
 *
 * | the address of a file      | then                                       |
 * | -------------------------- | ------------------------------------------ |
 * | of a visit to come, or on  | the file, and a cookie: taken for its time |
 * | asked for again            | the same visit, a newer file               |
 * | from before a move         | the time before; the page then says so     |
 * | the visit is over          | 404                                        |
 * | made up, changed, cut      | 404                                        |
 * | the switch is off          | 404                                        |
 * | with `?in=` a calendar     | to that calendar with the visit filled in, |
 * |                            | and the same cookie                        |
 * | with any other `?in=`      | 404, and no cookie                         |
 *
 * A logout or a deleted account erases what the device has taken, like the
 * tables it keeps.
 */
const NOW = Date.parse("2027-01-08T12:00:00+01:00");
const CODE = "Kq3vT0aQ9_sX-81mPq7TrVbKq3vT0aQ9_sX-81mPq7T";
const ID = "01a2d234934e76c8814ec8b7249bba30";
const HOUR = 3_600_000;

let feature: { calendarEntry?: boolean };
let demoBanner: boolean;
let config: (() => Promise<unknown>) | undefined;
let site: Record<string, unknown>;
let passwords: { password: string; previousPasswords: string };
type Event = {
  jar: Map<string, string>;
  headers: Record<string, string>;
  params?: Record<string, string>;
  options?: Record<string, unknown>;
};
const device = (): Event => ({ jar: new Map(), headers: {} });

const reservation = (values: Partial<Reservation> = {}) =>
  ({
    state: "confirmed",
    timeZone: "Europe/Berlin",
    day: "2027-01-08",
    startsAt: "2027-01-08T19:00:00+01:00",
    endsAt: "2027-01-08T21:00:00+01:00",
    people: 2,
    tables: [{ name: "4", room: "Terrasse" }],
    answerBy: null,
    canCancel: true,
    ...values,
  }) as Reservation;

async function load() {
  vi.resetModules();
  stubNitro({
    ...(await import("../../server/utils/domainHttp")),
    ...(await import("../../server/utils/visitorSession")),
    ...(await import("../../server/utils/calendarEntry")),
    shopConfigData: { cached: () => config!() },
    useRuntimeConfig: () => ({
      shopBite: { feature, timeZone: "Europe/Berlin" },
      visitorSession: passwords,
      public: {
        storeUrl: "https://shop.example",
        shopBite: { feature: { demoBanner } },
        site,
      },
    }),
    parseCookies: ({ jar }: Event) => Object.fromEntries(jar),
    deleteCookie: ({ jar }: Event, name: string, options: object) => {
      expect(options).toEqual({ path: "/", secure: true });
      jar.delete(name);
    },
    getCookie: ({ jar }: Event, name: string) => jar.get(name),
    setCookie: (
      event: Event,
      name: string,
      value: string,
      options: Record<string, unknown>,
    ) => {
      event.jar.set(name, value);
      event.options = options;
    },
    getQuery: ({ query }: { query?: object }) => query ?? {},
    sendRedirect: (event: Event, to: string, status: number) => {
      expect(status).toBe(302);
      event.headers.location = to;
      return to;
    },
    setResponseHeader: ({ headers }: Event, name: string, value: string) => {
      headers[name.toLowerCase()] = value;
    },
  });
}
beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  feature = { calendarEntry: true };
  demoBanner = false;
  config = async () => ({
    timeZone: "Europe/Berlin",
    telephone: "030 1234567",
    address: {
      street: "Hauptstraße 1",
      postalCode: "12345",
      city: "Musterstadt",
    },
  });
  site = {
    name: "Müllers; Küche",
    address: { street: "", postalCode: "", city: "", country: "DE" },
    telephone: "",
    googleBusinessProfileUrl: "",
  };
  passwords = {
    password: "calendar-test-session-password-0123456789",
    previousPasswords: "",
  };
  await load();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function entryOf(
  event: Event,
  values: Partial<Reservation> = {},
  of = CODE,
): Promise<CalendarEntry | undefined> {
  const { withCalendarEntry } =
    await import("../../server/utils/calendarEntry");
  const given = reservation(values);
  const answer = withCalendarEntry(event as never, given, of);
  const { calendar, ...rest } = answer;
  expect(rest).toEqual(given);
  return calendar;
}
async function open(
  event: Event,
  file: string,
  calendar?: unknown,
): Promise<string> {
  const route = (
    await import("../../server/api/reservations/calendar/[entry].get")
  ).default as unknown as (event: Event) => Promise<string>;
  const entry = file.replace("/api/reservations/calendar/", "");
  return route(
    Object.assign(event, { params: { entry }, query: { in: calendar } }),
  );
}
const read = (file: string) =>
  new ICAL.Event(
    new ICAL.Component(ICAL.parse(file)).getFirstSubcomponent("vevent")!,
  );
const MOVED = {
  startsAt: "2027-01-08T20:00:00+01:00",
  endsAt: "2027-01-08T22:00:00+01:00",
};

describe("what an answer says about the calendar", () => {
  it("is nothing with the switch off", async () => {
    const guest = device();
    const { file } = (await entryOf(guest))!;
    await open(guest, file!);
    feature = {};
    for (const state of ["confirmed", "cancelled"] as const) {
      expect(await entryOf(guest, { state })).toBeUndefined();
    }
    await expect(open(guest, file!)).rejects.toMatchObject({ statusCode: 404 });
    demoBanner = true;
    expect(await entryOf(guest)).toBeDefined();
  });

  it.each(["declined", "over", "cancelled"] as const)(
    "is nothing for one that is %s",
    async (state) => {
      expect(await entryOf(device(), { state })).toBeUndefined();
    },
  );

  it.each(["requested", "expired"] as const)(
    "is that there may be one later, for one that is %s",
    async (state) => {
      const nothing = { file: null, taken: null };
      expect(await entryOf(device(), { state })).toEqual(nothing);
      vi.setSystemTime(NOW + 7 * HOUR);
      expect(await entryOf(device(), { state })).toBeUndefined();
    },
  );

  it("is nothing once the visit has begun", async () => {
    vi.setSystemTime(NOW + 7 * HOUR - 1);
    expect(await entryOf(device())).toBeDefined();
    vi.setSystemTime(NOW + 7 * HOUR);
    expect(await entryOf(device())).toBeUndefined();
  });

  it("knows what this device has taken, until the table is moved", async () => {
    const guest = device();
    const first = (await entryOf(guest))!;
    expect(first.taken).toBeNull();
    await open(guest, first.file!);
    expect((await entryOf(guest))!.taken).toBe("same");
    const moved = (await entryOf(guest, MOVED))!;
    expect(moved.taken).toBe("other");
    // moved back
    expect((await entryOf(guest))!.taken).toBe("same");
    await open(guest, moved.file!);
    expect((await entryOf(guest, MOVED))!.taken).toBe("same");
    expect((await entryOf(device(), MOVED))!.taken).toBeNull();
    // another table of the same time
    expect((await entryOf(guest, {}, `${CODE}x`))!.taken).toBeNull();
    expect(await entryOf(guest, { state: "cancelled" })).toEqual({
      file: null,
      taken: "other",
    });
    for (const state of ["over", "declined"] as const) {
      expect(await entryOf(guest, { state })).toBeUndefined();
    }
  });
});

describe("another visit than the one taken", () => {
  it.each([
    ["the number of people", { people: 4 }],
    ["the end", { endsAt: "2027-01-08T22:00:00+01:00" }],
    ["the start", { startsAt: "2027-01-08T18:30:00+01:00" }],
  ])("is known by %s", async (_, change) => {
    const guest = device();
    await open(guest, (await entryOf(guest))!.file!);
    expect((await entryOf(guest, change))!.taken).toBe("other");
    await open(guest, (await entryOf(guest, change))!.file!);
    expect((await entryOf(guest, change))!.taken).toBe("same");
  });
});

describe("a logout or a deleted account", () => {
  it("erases what the device has taken, and nothing else", async () => {
    const guest = device();
    await open(guest, (await entryOf(guest))!.file!);
    await open(guest, (await entryOf(guest, {}, ID))!.file!);
    const others = [
      ["__Host-shopbite-session", "s"],
      ["__Host-shopbite-entry-of-a-shop", "x"],
      ["shopbite-wishlist", "w"],
    ] as const;
    for (const [name, value] of others) guest.jar.set(name, value);
    const { forgetReservations } =
      await import("../../server/utils/keptReservations");
    forgetReservations(guest as never);
    // and the moment of the logout (`keptReservations.ts`)
    const left = [...guest.jar].filter(([name]) => !name.endsWith("gone-all"));
    expect(left).toEqual(others);
  });

  it("erases at most 10 in one answer", async () => {
    const guest = device();
    for (let i = 0; i < 50; i++) {
      guest.jar.set(
        `__Host-shopbite-entry-${String(i).padStart(32, "0")}`,
        "x",
      );
    }
    const { forgetReservations } =
      await import("../../server/utils/keptReservations");
    forgetReservations(guest as never);
    expect(
      [...guest.jar.keys()].filter((name) => name.includes("-entry-")),
    ).toHaveLength(40);
  });
});

describe("a calendar on the web", () => {
  it.each([
    ["google", "calendar.google.com"],
    ["outlook", "outlook.live.com"],
    ["outlook-work", "outlook.office.com"],
  ])("opens with the visit: %s", async (calendar, host) => {
    const guest = device();
    const { file } = (await entryOf(guest, {}, ID))!;
    await open(guest, file!, calendar);
    const to = new URL(guest.headers.location!);
    expect(to.host).toBe(host);
    const told = decodeURIComponent(to.href);
    expect(told).toContain("Tisch bei Müllers; Küche");
    expect(told).toContain("2 Personen");
    // no guest, no code, no address of ours
    for (const secret of [CODE, ID, file!, "shop.example"]) {
      expect(told).not.toContain(secret);
    }
    expect(guest.headers).toMatchObject({
      "referrer-policy": "no-referrer",
      "cache-control": expect.stringContaining("no-store"),
    });
    // as taken as the file: the page speaks up after a move
    expect((await entryOf(guest, {}, ID))!.taken).toBe("same");
    expect((await entryOf(guest, MOVED, ID))!.taken).toBe("other");
  });

  it.each(["", "apple", "https://example.com", ["google", "google"]])(
    "is none of ours: %s",
    async (calendar) => {
      const guest = device();
      const { file } = (await entryOf(guest))!;
      await expect(open(guest, file!, calendar)).rejects.toMatchObject({
        statusCode: 404,
      });
      expect(guest.jar.size).toBe(0);
    },
  );
});

describe("the file", () => {
  it("has the visit and the shop, and no guest, code or id", async () => {
    const guest = device();
    const { file } = (await entryOf(guest, {}, ID))!;
    const text = await open(guest, file!);
    const event = read(text);
    expect(event.startDate.toUnixTime() * 1_000).toBe(NOW + 7 * HOUR);
    expect(event.endDate.toUnixTime() * 1_000).toBe(NOW + 9 * HOUR);
    expect(event.summary).toBe("Tisch bei Müllers; Küche");
    expect(event.location).toBe(
      "Müllers; Küche, Hauptstraße 1, 12345 Musterstadt",
    );
    expect(event.description.split("\n")).toEqual([
      "2 Personen",
      "Beginn: Freitag, 8. Januar, 19:00 Uhr, Ortszeit des Restaurants",
      "Das Ende ist nur ein Richtwert.",
      "Telefon: 030 1234567",
      "Ändert sich etwas, steht es auf der Seite Ihrer Reservierung und nicht in diesem Termin.",
    ]);
    expect(text).not.toMatch(/https?:|www\.|URL|ORGANIZER|ATTENDEE/);
    expect(guest.headers).toMatchObject({
      "content-type": "text/calendar; charset=utf-8",
      "content-disposition": 'inline; filename="tisch.ics"',
      "cache-control": expect.stringContaining("no-store"),
    });
    const told = [text, file, ...guest.jar.keys(), ...guest.jar.values()];
    for (const secret of [CODE, ID]) {
      expect(told.join("\n")).not.toContain(secret);
    }
  });

  it("names the date a visit after midnight has", async () => {
    const guest = device();
    const night = {
      startsAt: "2027-01-09T00:30:00+01:00",
      endsAt: "2027-01-09T01:30:00+01:00",
      people: 1,
    };
    const { file } = (await entryOf(guest, night))!;
    const { description } = read(await open(guest, file!));
    expect(description).toContain("1 Person\n");
    expect(description).toContain("Beginn: Samstag, 9. Januar, 00:30 Uhr");
  });

  it("leaves out what the shop does not have, also without its backend", async () => {
    config = () => Promise.reject(new Error("down"));
    site = { ...site, name: "" };
    const guest = device();
    const { file } = (await entryOf(guest))!;
    const event = read(await open(guest, file!));
    expect(event.summary).toBe("Tisch im Restaurant");
    expect(event.location).toBeNull();
    expect(event.description).not.toContain("Telefon");
    expect(event.description).toContain("19:00 Uhr");
  });

  it("is of one entry, by the link and in the account, after a move too", async () => {
    const uids = new Set<string>();
    for (const values of [{}, MOVED]) {
      const guest = device();
      const { file } = (await entryOf(guest, values, ID))!;
      uids.add(read(await open(guest, file!)).uid);
    }
    expect(uids.size).toBe(1);
    expect([...uids][0]).toMatch(/^[0-9a-f]{32}$/);
    const other = device();
    const { file } = (await entryOf(other, {}, CODE))!;
    uids.add(read(await open(other, file!)).uid);
    expect(uids.size).toBe(2);
  });

  it("remembers that it was taken in a cookie that tells nobody what", async () => {
    const guest = device();
    const { file } = (await entryOf(guest))!;
    await open(guest, file!);
    const [[name, value]] = [...guest.jar] as [[string, string]];
    expect(name).toMatch(/^__Host-shopbite-entry-[0-9a-f]{32}$/);
    expect(value).toMatch(/^[0-9a-f]{16}$/);
    expect(guest.options).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: 9 * 3_600 + 30 * 86_400,
    });
  });

  it("is gone when the visit is over", async () => {
    const guest = device();
    const { file } = (await entryOf(guest))!;
    vi.setSystemTime(NOW + 9 * HOUR - 1);
    await open(guest, file!);
    vi.setSystemTime(NOW + 9 * HOUR);
    await expect(open(device(), file!)).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it("is not for anybody to make up", async () => {
    const { file } = (await entryOf(device()))!;
    const { createSealer } = await import("../../server/session/seal");
    const visit = ["0".repeat(32), NOW + HOUR, NOW + 2 * HOUR, 2];
    const foreign = (name: string, password: string) =>
      createSealer({ passwords: [password], name }).seal(visit);
    for (const entry of [
      "",
      "x",
      file!.slice(0, -1),
      `${file}A`,
      // what another cookie of the shop has is no address of a file
      foreign("shopbite-table", passwords.password),
      foreign(
        "shopbite-calendar",
        "another-password-of-another-shop-0123456789",
      ),
    ]) {
      const guest = device();
      await expect(open(guest, entry)).rejects.toMatchObject({
        statusCode: 404,
      });
      expect(guest.jar.size).toBe(0);
    }
  });

  it("still opens after the shop has changed its password", async () => {
    const { file } = (await entryOf(device()))!;
    passwords = {
      password: "a-new-calendar-test-session-password-01234",
      previousPasswords: passwords.password,
    };
    await load();
    expect(await open(device(), file!)).toContain("BEGIN:VEVENT");
  });
});
