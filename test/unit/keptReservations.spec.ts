import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Backend } from "../../server/ports";
import type { MemoryReservationDesk } from "../../server/adapters/memory";
import type { KeptReservation } from "../../shared/domain";
import { stubNitro } from "./nitroStubs";

/**
 * The reservations a device keeps (#714): one sealed cookie each. "Kept" is
 * what the pages of the shop show, from the cookies alone; "asked" is the
 * browser's refresh, which only a device with a kept one sends. The browser's
 * side is the table in `test/nuxt/useKeptReservations.test.ts`.
 *
 * | state             | event                              | then                                     |
 * | ----------------- | ---------------------------------- | ---------------------------------------- |
 * | nothing kept      | any page, any route                | no cookie, the backend is not asked      |
 * | nothing kept      | request answered                   | kept as "requested"                      |
 * | nothing kept      | request's answer lost              | nothing; the same attempt again keeps it |
 * | nothing kept      | request refused                    | nothing                                  |
 * | nothing kept      | a link is opened (second device)   | shown, not kept                          |
 * | nothing kept      | cookies blocked                    | nothing is ever shown                    |
 * | kept              | asked: confirmed, expired          | kept with the new state                  |
 * | kept              | asked: moved by the staff          | kept with the new time, until its end    |
 * | kept              | asked: declined, cancelled, over   | kept with its end, so that a page tells  |
 * | ended             | a page has shown it                | told                                     |
 * | ended             | nobody has seen it                 | stays, until its visit would have ended  |
 * | kept              | asked: deleted, or a new secret    | forgotten                                |
 * | kept              | asked: no answer, limit reached    | stays as last known                      |
 * | kept              | asked: switched off                | kept, not shown; back when on again      |
 * | kept              | back to `book`                     | as before, can be cancelled              |
 * | kept              | opened by its id                   | its state and its code                   |
 * | kept              | the guest cancels                  | told                                     |
 * | kept              | the cancel's answer is lost        | stays; the next answer has its end       |
 * | told              | any page, asked                    | no bar or list has it, nothing is asked  |
 * | told              | opened by its id, page reloaded    | its state and code, until its visit ends |
 * | told              | a late answer sets its cookie again| not looked at                            |
 * | told              | logout, taken off this device      | forgotten                                |
 * | forgotten         | a late answer sets its cookie again| not looked at, also with a later visit   |
 * | forgotten         | the same request is sent again     | kept again                               |
 * | kept              | cancel too late                    | kept as it stands, or forgotten when over|
 * | kept              | taken off this device              | forgotten, the reservation stays         |
 * | kept              | its visit ends                     | forgotten, by the browser and the server |
 * | kept              | login, new or ended session        | stays                                    |
 * | kept              | logout, account deleted            | forgotten, all                           |
 * | kept              | only an order taken off the device | stays                                    |
 * | kept              | the shop's password rotated        | stays, sealed anew when asked            |
 * | kept              | cookie changed or copied to an id  | as if there were none                    |
 * | one kept          | two tabs ask for a table at once   | both kept                                |
 * | five kept         | another request                    | the newest and four are kept; one that   |
 * |                   |                                    | was told gives way first, then an ended  |
 * | kept              | page rendered for the shop's cache | nothing of it, whoever filled the cache  |
 * | more than allowed | any page                           | ten looked at, five shown and asked for  |
 */
const HOUR = 3_600_000;
const START = Date.parse("2027-01-08T12:00:00+01:00");
const PASSWORD = "kept-test-session-password-0123456789";

type Jar = Map<string, { value: string; maxAge: number }>;
type Route = "index" | "status" | "cancel" | "kept" | "forget";
let backend: Backend;
let desk: MemoryReservationDesk;
let device: Jar;
let hasFeature: boolean;
let passwords: { password: string; previousPasswords: string };
/** Set-Cookie headers in the order of the answers. */
let written: { name: string; options: Record<string, unknown> }[];

type Event = { jar: Jar; answers: (() => void)[] };

async function load() {
  stubNitro({
    ...(await import("../../server/utils/domainHttp")),
    ...(await import("../../server/utils/requestBody")),
    ...(await import("../../server/utils/visitorSession")),
    ...(await import("../../server/utils/reservationRoutes")),
    ...(await import("../../server/utils/keptReservations")),
    useBackend: () => backend,
    useRuntimeConfig: () => ({
      shopBite: { feature: { reservations: hasFeature } },
      visitorSession: passwords,
      public: { storeUrl: "https://shop.example" },
    }),
    // as the browser sent them, whatever the answer sets
    parseCookies: ({ jar }: Event) =>
      Object.fromEntries([...jar].map(([name, { value }]) => [name, value])),
    getCookie: ({ jar }: Event, name: string) => jar.get(name)?.value,
    setCookie: (
      { answers }: Event,
      name: string,
      value: string,
      options: { maxAge: number },
    ) => {
      written.push({ name, options });
      answers.push(() => device.set(name, { value, maxAge: options.maxAge }));
    },
    deleteCookie: ({ answers }: Event, name: string) => {
      answers.push(() => device.delete(name));
    },
    getRequestHeader: (
      event: { headers: Record<string, string> },
      name: string,
    ) => event.headers[name],
    readBody: async (event: { body: unknown }) => event.body,
  });
}

beforeEach(async () => {
  vi.useFakeTimers({ now: START, toFake: ["Date"] });
  vi.spyOn(console, "error").mockImplementation(() => {});
  device = new Map();
  written = [];
  hasFeature = true;
  passwords = { password: PASSWORD, previousPasswords: "" };
  vi.resetModules();
  const { createMemoryBackend, demoSeed } =
    await import("../../server/adapters/memory");
  const demo = demoSeed();
  backend = createMemoryBackend(
    {
      ...demo,
      shop: {
        ...demo.shop,
        config: {
          ...demo.shop.config,
          reservations: { largestGroup: 6, daysAhead: 60 },
        },
      },
    },
    { desk: (made) => (desk = made) },
  );
  await load();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const eventOf = (body?: unknown) => ({
  method: "POST",
  body,
  jar: new Map(device),
  answers: [] as (() => void)[],
  context: {},
  headers: { host: "shop.example", origin: "https://shop.example" } as Record<
    string,
    string
  >,
  node: { req: { socket: { remoteAddress: `10.0.0.${++guest % 250}` } } },
});
let guest = 0;

type Answer = {
  state: string;
  code?: string;
  kept?: string;
  reservations: KeptReservation[];
};
type Refused = Error & { statusCode: number; data: { code: string } };
/** The answer arrives with its cookies, unless `isLost`. */
async function post(route: Route, body: unknown = {}, isLost = false) {
  const handler = (
    await import(`../../server/api/reservations/${route}.post.ts`)
  ).default as (event: unknown) => Promise<unknown>;
  const event = eventOf(body);
  try {
    return (await handler(event)) as Answer;
  } finally {
    if (!isLost) event.answers.forEach((arrive) => arrive());
  }
}
const codeOf = (request: Promise<unknown>) =>
  request.then(
    () => "answered",
    (error: Refused) => error.data?.code ?? String(error.statusCode),
  );

let attempts = 0;
const request = (day = "2027-01-08", time = "19:00") => ({
  attemptId: `attempt-${String(++attempts).padStart(20, "0")}`,
  people: 2,
  startsAt: `${day}T${time}:00+01:00`,
  name: "Erika Muster",
  phone: "0123 456789",
});
/** Asks, and what the restaurant says to it. */
async function asked(
  answer?: Parameters<MemoryReservationDesk["answer"]>[1],
  day?: string,
) {
  const { code, kept } = await post("index", request(day));
  if (answer) desk.answer(code!, answer);
  return { code: code!, id: kept! };
}
/** What a page shows: the server renders it. */
async function page() {
  const { keptReservations } =
    await import("../../server/utils/keptReservations");
  return keptReservations(eventOf() as never);
}
/** The kept ones' own cookies. */
const tables = () => [...device.keys()].filter((name) => /-table-/.test(name));
/** The answer is on its way until the returned function is called. */
async function onItsWay(route: Route, body: unknown = {}) {
  const handler = (
    await import(`../../server/api/reservations/${route}.post.ts`)
  ).default as (event: unknown) => Promise<unknown>;
  const event = eventOf(body);
  await handler(event);
  return () => event.answers.forEach((arrive) => arrive());
}
const states = async () => (await page()).map(({ state }) => state);
const refresh = async () => (await post("kept")).reservations;
const [read, cancels] = [
  () => vi.spyOn(backend.reservations, "getReservation"),
  () => vi.spyOn(backend.reservations, "cancel"),
];

describe("a device without a reservation", () => {
  it("gets no cookie and asks no backend", async () => {
    const asks = read();
    expect(await page()).toEqual([]);
    expect(await refresh()).toEqual([]);
    expect(asks).not.toHaveBeenCalled();
    expect(written).toEqual([]);
  });

  it("keeps none it only opened the link of", async () => {
    const { code } = await asked();
    device = new Map();
    expect(await post("status", { code })).not.toHaveProperty("kept");
    expect(await page()).toEqual([]);
  });

  it("keeps none that was refused", async () => {
    await codeOf(post("index", request("2027-01-08", "03:00")));
    expect(tables()).toEqual([]);
  });

  it("keeps one whose answer was lost once it is sent again", async () => {
    const sent = request();
    await post("index", sent, true);
    expect(await page()).toEqual([]);
    await post("index", sent);
    expect(await states()).toEqual(["requested"]);
    expect(desk.requests()).toHaveLength(1);
  });

  it("has nothing of it while the feature is off", async () => {
    hasFeature = false;
    expect(await codeOf(post("kept"))).toBe("404");
    expect(await codeOf(post("forget", { kept: "a".repeat(16) }))).toBe("404");
  });
});

describe("what is kept", () => {
  it("is sealed, for the server only, until the visit is over", async () => {
    const { code, id } = await asked();
    const [cookie] = written;
    expect(cookie).toEqual({
      name: `__Host-shopbite-table-${id}`,
      options: {
        httpOnly: true,
        secure: true,
        sameSite: "lax",
        path: "/",
        // 19:00 and two hours
        maxAge: 9 * 3_600,
      },
    });
    const [[name, { value }]] = [...device] as unknown as [
      [string, { value: string }],
    ];
    for (const text of [
      name,
      value,
      atob(value.split(".")[3]!.replace(/-/g, "+").replace(/_/g, "/")),
    ]) {
      expect(text).not.toContain(code);
      expect(text).not.toMatch(/Erika|456789/);
    }
    // what the page's HTML gets
    expect(JSON.stringify(await page())).not.toContain(code);
    expect(await page()).toEqual([
      {
        id,
        state: "requested",
        day: "2027-01-08",
        startsAt: "2027-01-08T19:00:00+01:00",
      },
    ]);
  });

  it("holds no name and no number, also for who can open the seal", async () => {
    await asked();
    const { createSealer } = await import("../../server/session/seal");
    const { value } = [...device.values()][0]!;
    const open = createSealer({
      passwords: [PASSWORD],
      name: "shopbite-table",
    });
    const text = JSON.stringify(open.unseal(value));
    expect(text).toContain("requested");
    expect(text).not.toMatch(/Erika|Muster|0123|456789/);
  });

  it("opens by its id, with the code for its copied link", async () => {
    const { code, id } = await asked("confirmed");
    expect(await post("status", { kept: id })).toMatchObject({
      state: "confirmed",
      code,
      kept: id,
    });
    // the code itself never comes back to who has it
    expect(await post("status", { code })).not.toHaveProperty("code");
    device = new Map();
    expect(await codeOf(post("status", { kept: id }))).toBe("not_found");
  });

  it("is nothing when the cookie was changed or given another id", async () => {
    const { id } = await asked();
    const [name, cookie] = [...device][0]!;
    device.set(name.replace(id, "b".repeat(16)), cookie);
    device.set(name, { ...cookie, value: `${cookie.value.slice(0, -4)}AAAA` });
    device.set(name.replace(id, "c".repeat(16)), { value: "%", maxAge: 9 });
    expect(await page()).toEqual([]);
  });
});

describe("asked for how it stands", () => {
  it.each(["confirmed", "expired"] as const)("keeps %s", async (state) => {
    const { id } = await asked(state);
    expect(await states()).toEqual(["requested"]);
    expect(await refresh()).toEqual([expect.objectContaining({ id, state })]);
    expect(await states()).toEqual([state]);
  });

  it.each(["declined", "cancelled"] as const)(
    "keeps %s until a page has shown it",
    async (state) => {
      const { id } = await asked(state);
      expect(await refresh()).toEqual([expect.objectContaining({ state })]);
      // asked by a tab nobody looks at: the next page still has it
      expect(await states()).toEqual([state]);
      expect(await refresh()).toEqual([expect.objectContaining({ state })]);
      await post("forget", { kept: id, isTold: true });
      expect(await page()).toEqual([]);
      expect(await refresh()).toEqual([]);
    },
  );

  it("follows one the staff moved, until its new end", async () => {
    const { code } = await asked("confirmed");
    desk.move(code, 24 * 60);
    await refresh();
    expect(await page()).toEqual([
      expect.objectContaining({
        day: "2027-01-09",
        startsAt: "2027-01-09T19:00:00+01:00",
      }),
    ]);
    expect([...device.values()][0]!.maxAge).toBe(33 * 3_600);
  });

  it("writes nothing while nothing changed", async () => {
    await asked();
    written = [];
    await refresh();
    expect(written).toEqual([]);
  });

  it("forgets one the shop has deleted", async () => {
    await asked();
    const { DomainError } = await import("../../shared/domain");
    read().mockRejectedValue(new DomainError("not_found", "gone"));
    expect(await refresh()).toEqual([]);
    expect(tables()).toEqual([]);
  });

  it.each(["backend_unavailable", "rate_limited"] as const)(
    "leaves it as last known after %s, and logs no code",
    async (reason) => {
      const { code } = await asked("confirmed");
      await refresh();
      const { DomainError } = await import("../../shared/domain");
      read().mockRejectedValue(new DomainError(reason, "no"));
      expect(await refresh()).toEqual([
        expect.objectContaining({ state: "confirmed" }),
      ]);
      expect(await states()).toEqual(["confirmed"]);
      expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
        code,
      );
    },
  );

  it("hides it while reservations are off, and finds it again", async () => {
    await asked("confirmed");
    const { DomainError } = await import("../../shared/domain");
    const off = read().mockRejectedValue(
      new DomainError("reservations_off", "off"),
    );
    expect(await refresh()).toEqual([
      expect.objectContaining({ state: "off" }),
    ]);
    expect(await states()).toEqual(["off"]);
    off.mockRestore();
    await refresh();
    expect(await states()).toEqual(["confirmed"]);
  });

  it("is forgotten when the visit is over, by the server too", async () => {
    await asked("confirmed");
    vi.setSystemTime(START + 9 * HOUR - 1_000);
    expect(await page()).toHaveLength(1);
    vi.setSystemTime(START + 9 * HOUR);
    expect(await page()).toEqual([]);
  });
});

describe("cancelling and forgetting", () => {
  /** How the guest gets to know that it has ended. */
  async function end(how: "cancels" | "is told") {
    const { code, id } = await asked(
      how === "cancels" ? "confirmed" : "declined",
    );
    if (how === "cancels") {
      const answer = await post("cancel", { code });
      expect(answer).toMatchObject({ state: "cancelled" });
      expect(answer).not.toHaveProperty("kept");
    } else {
      await refresh();
      await post("forget", { kept: id, isTold: true });
    }
    return { code, id, state: how === "cancels" ? "cancelled" : "declined" };
  }

  it.each(["cancels", "is told"] as const)(
    "shows the end to a guest who %s only on its own page, until the visit ends",
    async (how) => {
      const { code, id, state } = await end(how);
      const asks = read();
      expect(await page()).toEqual([]);
      expect(await refresh()).toEqual([]);
      expect(asks).not.toHaveBeenCalled();
      // twice: what that answer writes keeps it told
      passwords = {
        password: "another-kept-session-password-0123456789",
        previousPasswords: PASSWORD,
      };
      vi.resetModules();
      await load();
      for (let reload = 0; reload < 2; reload++) {
        const answer = await post("status", { kept: id });
        expect(answer).toMatchObject({ state, code });
        expect(answer).not.toHaveProperty("kept");
        expect(await page()).toEqual([]);
      }
      vi.setSystemTime(START + 9 * HOUR);
      expect(await codeOf(post("status", { kept: id }))).toBe("not_found");
    },
  );

  it("forgets a told one that is taken off this device", async () => {
    const { id } = await end("cancels");
    await post("forget", { kept: id });
    expect(tables()).toEqual([]);
    expect(await codeOf(post("status", { kept: id }))).toBe("not_found");
  });

  it("learns of a cancel whose answer was lost, or of another tab", async () => {
    const { code } = await asked("confirmed");
    await post("cancel", { code }, true);
    expect(await page()).toHaveLength(1);
    expect(await refresh()).toEqual([
      expect.objectContaining({ state: "cancelled" }),
    ]);
    expect(await states()).toEqual(["cancelled"]);
  });

  it("keeps one that has begun and can no longer be cancelled", async () => {
    const { code } = await asked("confirmed");
    vi.setSystemTime(START + 8 * HOUR);
    expect(await codeOf(post("cancel", { code }))).toBe(
      "reservation_not_cancellable",
    );
    expect(await states()).toEqual(["confirmed"]);
  });

  it("can be cancelled after the shop has gone back to its book", async () => {
    const { code, id } = await asked("confirmed");
    const { DomainError } = await import("../../shared/domain");
    vi.spyOn(backend.reservations, "request").mockRejectedValue(
      new DomainError("reservations_off", "book"),
    );
    expect(await codeOf(post("index", request()))).toBe("reservations_off");
    expect(await post("status", { kept: id })).toMatchObject({
      canCancel: true,
    });
    expect((await post("cancel", { code })).state).toBe("cancelled");
  });

  it("takes one off the device, and the reservation stays", async () => {
    const { code, id } = await asked("confirmed", "2027-01-08");
    await asked("confirmed", "2027-01-09");
    const cancelled = cancels();
    await post("forget", { kept: id });
    expect((await page()).map(({ day }) => day)).toEqual(["2027-01-09"]);
    expect(cancelled).not.toHaveBeenCalled();
    expect((await post("status", { code })).state).toBe("confirmed");
    expect(await page()).toHaveLength(1);
  });

  it.each([undefined, 5, "short", "../../etc/passwd", "a".repeat(17)])(
    "takes no cookie's name from outside: %j",
    async (kept) => {
      expect(await codeOf(post("forget", { kept }))).toBe("invalid_value");
    },
  );

  it("comes from the shop's own pages only", async () => {
    await asked();
    for (const route of ["kept", "forget"] as const) {
      const handler = (
        await import(`../../server/api/reservations/${route}.post.ts`)
      ).default as (event: unknown) => Promise<unknown>;
      const event = eventOf({ kept: "a".repeat(16) });
      event.headers.origin = "https://evil.example";
      expect(
        await Promise.resolve()
          .then(() => handler(event))
          .catch(({ statusCode }: Refused) => statusCode),
      ).toBe(403);
    }
  });
});

describe("an answer that was on its way when the guest forgot", () => {
  async function leave(how: "forget" | "logout" | "cancel", id: string) {
    if (how === "forget") return void (await post("forget", { kept: id }));
    if (how === "cancel") {
      const { code } = await post("status", { kept: id });
      return void (await post("cancel", { code }));
    }
    const { forgetReservations } =
      await import("../../server/utils/keptReservations");
    const event = eventOf();
    forgetReservations(event as never);
    event.answers.forEach((arrive) => arrive());
  }

  it.each(["forget", "logout", "cancel"] as const)(
    "brings nothing back after %s",
    async (how) => {
      const { code, id } = await asked();
      desk.answer(code, "confirmed");
      const arrives = await onItsWay("kept");
      await leave(how, id);
      expect(tables()).toHaveLength(how === "cancel" ? 1 : 0);
      arrives();
      // the browser took the cookie; nobody looks at it
      expect(tables()).toHaveLength(1);
      expect(await page()).toEqual([]);
      const asks = read();
      expect(await refresh()).toEqual([]);
      expect(asks).not.toHaveBeenCalled();
      expect(await codeOf(post("status", { kept: id }))).toBe("not_found");
      expect(await post("status", { code })).not.toHaveProperty("kept");
      expect(await page()).toEqual([]);
    },
  );

  it("brings nothing back when the staff moved the visit, however late", async () => {
    const { code, id } = await asked("confirmed");
    desk.move(code, 14 * 24 * 60);
    const arrives = await onItsWay("kept");
    await post("forget", { kept: id });
    arrives();
    // past the end the device knew when it forgot
    vi.setSystemTime(START + 48 * HOUR);
    for (const [name, { maxAge }] of device) {
      if (maxAge < 48 * 3_600) device.delete(name);
    }
    expect(tables()).toHaveLength(1);
    expect(await page()).toEqual([]);
  });

  it("notes it without the code, longer than a guest can ask ahead", async () => {
    const { code, id } = await asked();
    await post("forget", { kept: id });
    const [[name, { value, maxAge }]] = [...device] as unknown as [
      [string, { value: string; maxAge: number }],
    ];
    expect(name).toBe("__Host-shopbite-tables-gone");
    expect(maxAge).toBe(400 * 86_400);
    expect(value).not.toContain(id);
    const { createSealer } = await import("../../server/session/seal");
    const open = createSealer({
      passwords: [PASSWORD],
      name: "shopbite-tables-gone",
    });
    expect(JSON.stringify(open.unseal(value))).not.toContain(code);
    // one cookie cannot stand in for the other
    device.set(`__Host-shopbite-table-${id}`, { value, maxAge: 9 });
    expect(await page()).toEqual([]);
  });

  it("notes ten at the most, and none for what was not kept", async () => {
    await post("forget", { kept: "z".repeat(16) });
    expect(device.size).toBe(0);
    for (let day = 10; day < 25; day++) {
      const { id } = await asked("confirmed", `2027-01-${day}`);
      await post("forget", { kept: id });
    }
    const { createSealer } = await import("../../server/session/seal");
    const { value } = device.get("__Host-shopbite-tables-gone")!;
    const open = createSealer({
      passwords: [PASSWORD],
      name: "shopbite-tables-gone",
    });
    expect(open.unseal(value)).toHaveLength(10);
  });

  it("leaves the others, and one that is asked for again", async () => {
    const sent = request("2027-01-09");
    const { kept } = await post("index", sent);
    await asked("confirmed", "2027-01-10");
    await post("forget", { kept });
    expect((await page()).map(({ day }) => day)).toEqual(["2027-01-10"]);
    await post("index", sent);
    expect((await page()).map(({ day }) => day)).toEqual([
      "2027-01-09",
      "2027-01-10",
    ]);
  });
});

describe("several, and too many", () => {
  it("lets one that has ended give way first", async () => {
    for (const day of ["10", "11", "12", "13", "14"]) {
      await asked(day === "10" ? "declined" : "confirmed", `2027-01-${day}`);
    }
    await refresh();
    await asked("confirmed", "2027-01-20");
    expect((await page()).map(({ day }) => day.slice(-2))).toEqual([
      "11",
      "12",
      "13",
      "14",
      "20",
    ]);
  });

  it("lets one that was told give way before one that was not", async () => {
    const days = ["10", "11", "12", "13", "14"];
    const ids: string[] = [];
    for (const day of days) {
      const answer = day < "12" ? "declined" : "confirmed";
      ids.push((await asked(answer, `2027-01-${day}`)).id);
    }
    await refresh();
    await post("forget", { kept: ids[0], isTold: true });
    await asked("confirmed", "2027-01-20");
    expect((await page()).map(({ day }) => day.slice(-2))).toEqual([
      "11",
      "12",
      "13",
      "14",
      "20",
    ]);
    expect(tables()).toHaveLength(5);
  });

  it("keeps both of two tabs that ask at once", async () => {
    // both requests left before either answer came
    const jars = await Promise.all([
      post("index", request("2027-01-08")),
      post("index", request("2027-01-09")),
    ]);
    expect(new Set(jars.map(({ kept }) => kept)).size).toBe(2);
    expect((await page()).map(({ day }) => day)).toEqual([
      "2027-01-08",
      "2027-01-09",
    ]);
  });

  it("keeps five: the newest, and not the one nobody confirmed", async () => {
    const days = ["10", "11", "12", "13", "14"].map((day) => `2027-01-${day}`);
    for (const day of days) {
      await asked(day.endsWith("11") ? "expired" : "confirmed", day);
    }
    await refresh();
    await asked("confirmed", "2027-01-20");
    expect((await page()).map(({ day }) => day.slice(-2))).toEqual([
      "10",
      "12",
      "13",
      "14",
      "20",
    ]);
    await asked("confirmed", "2027-01-15");
    expect((await page()).map(({ day }) => day.slice(-2))).toEqual([
      "10",
      "12",
      "13",
      "14",
      "15",
    ]);
    expect(tables()).toHaveLength(5);
  });

  it("does no more work for a browser that brings many", async () => {
    // each from a tab of its own, as if all had asked at once
    const many: Jar = new Map();
    for (let count = 0; count < 30; count++) {
      device = new Map();
      await asked(
        "confirmed",
        `2027-02-${String((count % 27) + 1).padStart(2, "0")}`,
      );
      for (const [name, cookie] of device) many.set(name, cookie);
    }
    expect(many.size).toBe(30);
    device = many;
    const asks = read();
    expect(await page()).toHaveLength(5);
    expect(await refresh()).toHaveLength(5);
    expect(asks).toHaveBeenCalledTimes(5);
  });

  it("stays with a new password, sealed anew", async () => {
    await asked("confirmed");
    const next = "another-kept-session-password-0123456789";
    passwords = { password: next, previousPasswords: PASSWORD };
    vi.resetModules();
    await load();
    expect(await page()).toHaveLength(1);
    await refresh();
    passwords = { password: next, previousPasswords: "" };
    vi.resetModules();
    await load();
    expect(await states()).toEqual(["confirmed"]);
  });
});
