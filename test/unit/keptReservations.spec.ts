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
 * | told              | its page: the staff has restored it| kept again                               |
 * | told              | logout, taken off this device      | forgotten                                |
 * | told, forgotten   | a late answer sets its cookie again| the note holds, see `LATE` below         |
 * | forgotten         | the same request is sent again     | kept again                               |
 * | kept              | cancel too late                    | kept as it stands, or forgotten when over|
 * | kept              | taken off this device              | forgotten, the reservation stays         |
 * | kept              | its visit ends                     | forgotten, by the browser and the server |
 * | kept              | login, new or ended session        | stays                                    |
 * | kept              | logout, account deleted            | forgotten, all                           |
 * | nothing kept      | logout, account deleted            | its moment is noted, see `LATE` below    |
 * | kept              | only an order taken off the device | stays                                    |
 * | kept              | the shop's password rotated        | stays, sealed anew when asked            |
 * | kept              | cookie changed or copied to an id  | as if there were none                    |
 * | one kept          | two tabs ask for a table at once   | both kept                                |
 * | five kept         | another request                    | the newest and four are kept; one that   |
 * |                   |                                    | was told gives way first, then an ended  |
 * | kept              | page rendered for the shop's cache | nothing of it, whoever filled the cache  |
 * | more than allowed | any page                           | ten looked at, five shown and asked for  |
 *
 * `LATE`: what the device then has, by what it had and which answer arrives.
 * Late: its request left before the device came to that state.
 *
 * | answer to              | open  | ended | told | forgotten | told and forgotten |
 * | ---------------------- | ----- | ----- | ---- | --------- | ------------------ |
 * | cancel                 | told  | told  | told | gone      | gone               |
 * | told                   | shown | told  | told | gone      | gone               |
 * | status, kept           | shown | shown | told | gone      | gone               |
 * | a page                 | shown | shown | told | gone      | gone               |
 * | logout, deleted, forget| gone  | gone  | gone | gone      | gone               |
 * | the request again      | shown | told  | told | on time: shown while it is open;    |
 * |                        |       |       |      | late: gone                          |
 *
 * And what a device has that did not keep the table, when one of the two
 * answers arrives that give it one. Late: the request reached the server
 * before the logout or the deletion, whenever the shop has answered it.
 *
 * | answer to                         | nobody left | left, on time | left, late |
 * | --------------------------------- | ----------- | ------------- | ---------- |
 * | the request for a table           | shown       | shown         | gone       |
 * | messages behind a link (switched  | shown       | shown         | gone       |
 * | on, `tableMessages.spec.ts`)      |             |               |            |
 *
 * So every logout notes its moment, also on a device that has no table.
 *
 * shown: the bar and the lists have it; told: only its own page; gone:
 * nothing, not even its page by its id. Late and on time are the same but
 * where it says so. Of two late answers the stronger one holds, in either
 * order: gone, told, shown.
 */
const HOUR = 3_600_000;
const START = Date.parse("2027-01-08T12:00:00+01:00");
const PASSWORD = "kept-test-session-password-0123456789";

type Jar = Map<string, { value: string; maxAge: number }>;
type Route = "index" | "status" | "cancel" | "kept" | "forget";
let backend: Backend;
let desk: MemoryReservationDesk;
let device: Jar;
let passwords: { password: string; previousPasswords: string };
/** Set-Cookie headers in the order of the answers. */
let written: { name: string; options: Record<string, unknown> }[];
/** How often a header was parsed, and how many were set (also to erase). */
let work: { parsed: number; set: number };

type Event = { jar: Jar; answers: (() => void)[] };

async function load() {
  stubNitro({
    ...(await import("../../server/utils/domainHttp")),
    ...(await import("../../server/utils/requestBody")),
    ...(await import("../../server/utils/visitorSession")),
    ...(await import("../../server/utils/reservationRoutes")),
    ...(await import("../../server/utils/keptReservations")),
    ...(await import("../../server/utils/accountReservations")),
    ...(await import("../../server/utils/calendarEntry")),
    ...(await import("../../server/utils/tableMessages")),
    useBackend: () => backend,
    useRuntimeConfig: () => ({
      visitorSession: passwords,
      public: { storeUrl: "https://shop.example" },
    }),
    // as the browser sent them, whatever the answer sets
    parseCookies: ({ jar }: Event) => {
      work.parsed++;
      return Object.fromEntries(
        [...jar].map(([name, { value }]) => [name, value]),
      );
    },
    getCookie: ({ jar }: Event, name: string) => jar.get(name)?.value,
    setCookie: (
      { answers }: Event,
      name: string,
      value: string,
      options: { maxAge: number },
    ) => {
      work.set++;
      written.push({ name, options });
      answers.push(() => device.set(name, { value, maxAge: options.maxAge }));
    },
    deleteCookie: ({ answers }: Event, name: string) => {
      work.set++;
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
  work = { parsed: 0, set: 0 };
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

type Kept = Awaited<ReturnType<typeof asked>> & {
  sent: ReturnType<typeof request>;
};
type Has = "shown" | "told" | "gone";
const LEAVING = ["logout", "deleted", "forget"] as const;
const ANSWERS = [
  "cancel",
  "told",
  "status",
  "kept",
  "page",
  "again",
  ...LEAVING,
] as const;
type AnswerTo = (typeof ANSWERS)[number];

describe("answers in any order", () => {
  /** Sends the request; its answer arrives when the result is called. */
  async function send(what: AnswerTo, { id, code, sent }: Kept) {
    const bodies = {
      cancel: ["cancel", { code }],
      told: ["forget", { kept: id, isTold: true }],
      status: ["status", { kept: id }],
      kept: ["kept", {}],
      again: ["index", sent],
      forget: ["forget", { kept: id }],
    } as const;
    if (what === "page") {
      await page();
      return () => {};
    }
    if (what === "logout" || what === "deleted") {
      // both routes call it: `accountRoutes.spec.ts`
      const { forgetReservations } =
        await import("../../server/utils/keptReservations");
      const event = eventOf();
      forgetReservations(event as never);
      return () => event.answers.forEach((arrive) => arrive());
    }
    const [route, body] = bodies[what];
    // a refusal has no answer to wait for
    return onItsWay(route, body).catch(() => () => {});
  }
  const now = async (what: AnswerTo, kept: Kept) => (await send(what, kept))();

  /** What the device has, asked in every way there is. */
  async function has({ id, code }: Kept): Promise<Has> {
    const before = new Map(device);
    const isShown = (await page()).some((one) => one.id === id);
    const byId = await codeOf(post("status", { kept: id }));
    device = new Map(before);
    const isAsked = (await refresh()).some((one) => one.id === id);
    device = new Map(before);
    expect(isAsked).toBe(isShown);
    // the link itself always opens, and keeps nothing by that
    expect((await post("status", { code })).kept).toBe(
      isShown ? id : undefined,
    );
    device = before;
    if (isShown) return "shown";
    return byId === "answered" ? "told" : "gone";
  }

  let day = 0;
  async function asking(state: "open" | "ended"): Promise<Kept> {
    device = new Map();
    const sent = request(
      new Date(START + (++day % 50) * 24 * HOUR).toISOString().slice(0, 10),
    );
    const { code, kept } = await post("index", sent);
    desk.answer(code!, state === "open" ? "confirmed" : "cancelled");
    await refresh();
    return { code: code!, id: kept!, sent };
  }
  async function rotate() {
    passwords = {
      password: "another-kept-session-password-0123456789",
      previousPasswords: PASSWORD,
    };
    vi.resetModules();
    await load();
  }

  const isLeaving = (what: AnswerTo) =>
    (LEAVING as readonly string[]).includes(what);
  /** The table `LATE` for a device that has it open or ended. */
  const alone = (what: AnswerTo, from: "open" | "ended"): Has => {
    if (isLeaving(what)) return "gone";
    if (what === "cancel" || (what === "told" && from === "ended")) {
      return "told";
    }
    // the request's own page shows how it ended
    if (what === "again" && from === "ended") return "told";
    return "shown";
  };
  const STRENGTH: readonly Has[] = ["shown", "told", "gone"];
  const stronger = (one: Has, other: Has) =>
    STRENGTH[Math.max(STRENGTH.indexOf(one), STRENGTH.indexOf(other))]!;

  /** How a device comes to the other states. */
  const WAYS = {
    told: [["cancel"], ["told"]],
    forgotten: LEAVING.map((leaving) => [leaving]),
    "told and forgotten": LEAVING.flatMap((leaving) => [
      ["cancel", leaving],
      ["told", leaving],
    ]),
  } as const satisfies Record<string, readonly (readonly AnswerTo[])[]>;

  describe.each([false, true])("password rotated: %s", (isRotated) => {
    it.each(ANSWERS)("on an open and an ended one: %s", async (what) => {
      for (const from of ["open", "ended"] as const) {
        const kept = await asking(from);
        if (isRotated) await rotate();
        await now(what, kept);
        expect([from, await has(kept)]).toEqual([from, alone(what, from)]);
      }
    });

    for (const [state, ways] of Object.entries(WAYS)) {
      it.each(ANSWERS)(
        `on one ${state}, on time and late: %s`,
        async (what) => {
          for (const way of ways as readonly (readonly AnswerTo[])[]) {
            for (const from of ["open", "ended"] as const) {
              if (from === "open" && way.includes("told")) continue;
              for (const isLate of [false, true]) {
                const kept = await asking(from);
                if (isRotated) await rotate();
                const late = isLate && (await send(what, kept));
                for (const step of way) await now(step, kept);
                if (late) late();
                else await now(what, kept);
                const isOpenAgain =
                  what === "again" &&
                  !isLate &&
                  from === "open" &&
                  !way.includes("cancel");
                const expected: Has =
                  state === "told"
                    ? isLeaving(what)
                      ? "gone"
                      : "told"
                    : isOpenAgain
                      ? "shown"
                      : "gone";
                const cell = [way.join(), from, isLate ? "late" : "on time"];
                expect([...cell, await has(kept)]).toEqual([...cell, expected]);
              }
            }
          }
        },
      );
    }
  });

  it.each(ANSWERS)(
    "of two late answers the stronger holds: %s",
    async (one) => {
      for (const from of ["open", "ended"] as const) {
        for (const other of ANSWERS) {
          for (const isReversed of [false, true]) {
            const kept = await asking(from);
            const late = [await send(one, kept), await send(other, kept)];
            if (isReversed) late.reverse();
            late.forEach((arrive) => arrive());
            const cell = [from, other, isReversed];
            expect([...cell, await has(kept)]).toEqual([
              ...cell,
              stronger(alone(one, from), alone(other, from)),
            ]);
          }
        }
      }
    },
  );

  it.each([
    ["forget", "forget"],
    ["forget", "cancel"],
    ["cancel", "forget"],
    ["logout", "cancel"],
  ] as const)(
    "two tabs that %s one and %s another lose neither note",
    async (one, other) => {
      const [first, second] = [
        await asked("confirmed", "2027-01-10"),
        await asked("confirmed", "2027-01-11"),
      ].map((kept) => ({ ...kept, sent: request() })) as [Kept, Kept];
      const brings = await send("kept", first);
      const late = [await send(one, first), await send(other, second)];
      late.forEach((arrive) => arrive());
      brings();
      expect(await page()).toEqual([]);
      expect(await has(first)).toBe(alone(one, "open"));
      expect(await has(second)).toBe(
        one === "logout" ? "gone" : alone(other, "open"),
      );
    },
  );

  it("shows one again that the staff has restored, once its page is opened", async () => {
    const kept = await asking("open");
    const late = await send("kept", kept);
    await now("cancel", kept);
    desk.answer(kept.code, "confirmed");
    // from before the cancel: it cannot know
    late();
    expect(await page()).toEqual([]);
    expect(await post("status", { kept: kept.id })).toMatchObject({
      state: "confirmed",
      kept: kept.id,
    });
    expect(await has(kept)).toBe("shown");
  });
});

describe("the answer that gives a device its first table", () => {
  async function logout() {
    const { forgetReservations } =
      await import("../../server/utils/keptReservations");
    const event = eventOf();
    forgetReservations(event as never);
    event.answers.forEach((arrive) => arrive());
  }
  const pass = (ms: number) => vi.setSystemTime(Date.now() + ms);
  /** The shop takes its time, and `meanwhile` happens. */
  const slow = (meanwhile: () => Promise<void>) => {
    const ask = backend.reservations.request;
    vi.spyOn(backend.reservations, "request").mockImplementationOnce(
      async (...args) => {
        const made = await ask(...args);
        pass(1_000);
        await meanwhile();
        pass(1_000);
        return made;
      },
    );
  };

  it("keeps it when nobody has left, or before", async () => {
    await logout();
    // also in the same millisecond, or on a server whose clock is behind
    pass(-5_000);
    slow(async () => {});
    await post("index", request());
    expect(await states()).toEqual(["requested"]);
  });

  it("keeps none for a device that was logged out meanwhile", async () => {
    slow(logout);
    const { kept } = await post("index", request());
    expect(await page()).toEqual([]);
    expect(await codeOf(post("status", { kept }))).toBe("not_found");
  });

  it("nor when the logout's server is behind the one of before", async () => {
    await logout();
    pass(-5_000);
    slow(logout);
    await post("index", request());
    expect(await page()).toEqual([]);
  });

  it("for which a logout leaves its moment, and no more", async () => {
    await logout();
    expect([...device]).toEqual([
      [
        "__Host-shopbite-gone-all",
        { value: String(START), maxAge: 400 * 86_400 },
      ],
    ]);
    expect(written[0]!.options).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
    });
  });
});

describe("an answer that was on its way when the guest forgot", () => {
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
    expect(device.size).toBe(1);
    expect(name).toBe(`__Host-shopbite-gone-${id}`);
    expect(maxAge).toBe(400 * 86_400);
    expect(value).toMatch(/^\d{13}$/);
    expect(name).not.toContain(code);
    expect(written.at(-1)!.options).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
    });
  });

  it("notes that it was told until the visit ends", async () => {
    const { code, id } = await asked("confirmed");
    await post("cancel", { code });
    expect(device.get(`__Host-shopbite-told-${id}`)).toEqual({
      value: "1",
      maxAge: 9 * 3_600,
    });
  });

  it("notes ten at the most, the newest, and none for what was not kept", async () => {
    await post("forget", { kept: "z".repeat(16) });
    expect(device.size).toBe(0);
    const ids: string[] = [];
    for (let day = 10; day < 25; day++) {
      const { id } = await asked("confirmed", `2027-01-${day}`);
      vi.setSystemTime(START + day * 1_000);
      await post("forget", { kept: id });
      ids.push(id);
    }
    expect([...device.keys()].sort()).toEqual(
      ids
        .slice(-10)
        .map((id) => `__Host-shopbite-gone-${id}`)
        .sort(),
    );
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

describe("a browser that brings hundreds", () => {
  const COUNT = 600;
  /** With ids of the real shape, and of any other. */
  const forged = (kind: string, isShaped: boolean): Jar =>
    new Map(
      Array.from({ length: COUNT }, (_, index) => [
        `__Host-shopbite-${kind}-${isShaped ? String(index).padStart(16, "x") : index.toString(36)}`,
        { value: "", maxAge: 9 },
      ]),
    );
  async function logout() {
    const { forgetReservations } =
      await import("../../server/utils/keptReservations");
    const event = eventOf();
    forgetReservations(event as never);
    event.answers.forEach((arrive) => arrive());
  }
  const unknown = "u".repeat(16);
  const DOES = {
    logout,
    page: () => page(),
    kept: () => post("kept"),
    status: () => codeOf(post("status", { kept: unknown })),
    forget: () => post("forget", { kept: unknown }),
    told: () => post("forget", { kept: unknown, isTold: true }),
    request: () => post("index", request()),
  } as const;
  const KINDS = [
    ["table", true],
    ["table", false],
    ["gone", true],
    ["gone", false],
    ["told", true],
  ] as const;

  describe.each(KINDS)("as shopbite-%s-, real shape: %s", (kind, isShaped) => {
    it.each(Object.keys(DOES) as (keyof typeof DOES)[])(
      "does little work: %s",
      async (what) => {
        device = forged(kind, isShaped);
        work = { parsed: 0, set: 0 };
        await DOES[what]();
        expect(work.parsed).toBeLessThanOrEqual(1);
        // ten that are looked at and the note for the rest
        expect(work.set).toBeLessThanOrEqual(isShaped ? 21 : 1);
      },
    );
  });

  it("reads them once for a page, and sets none", async () => {
    const hooks = new Map<string, (...of: never[]) => void>();
    vi.stubGlobal("defineNitroPlugin", (setup: (app: unknown) => void) =>
      setup({
        hooks: {
          hook: (name: string, run: (...of: never[]) => void) =>
            hooks.set(name, run),
        },
      }),
    );
    vi.stubGlobal("getRouteRules", () => ({ ssr: false }));
    await import("../../server/plugins/kept-reservations");
    device = forged("table", true);
    const event = eventOf() as ReturnType<typeof eventOf> & {
      context: Record<string, unknown>;
    };
    work = { parsed: 0, set: 0 };
    hooks.get("request")!(event as never);
    // a request that is no page's costs nothing
    expect(work.parsed).toBe(0);
    const read = event.context.shopbiteKeptReservations as (
      of: unknown,
    ) => unknown;
    expect(read(event)).toEqual([]);
    hooks.get("render:html")!({ head: [] } as never, { event } as never);
    expect(work).toEqual({ parsed: 1, set: 0 });
  });

  /** Each asked for on a device of its own, then all on one. */
  async function many(count: number, then?: (id: string) => Promise<unknown>) {
    const all: Jar = new Map();
    const kept: { id: string; code: string }[] = [];
    for (let index = 0; index < count; index++) {
      device = new Map();
      const day = new Date(START + (1 + (index % 50)) * 24 * HOUR);
      const one = await asked("confirmed", day.toISOString().slice(0, 10));
      await then?.(one.id);
      kept.push(one);
      for (const [name, cookie] of device) all.set(name, cookie);
    }
    device = all;
    return kept;
  }
  async function expectNothing(of: readonly { id: string; code: string }[]) {
    expect(await page()).toEqual([]);
    expect(await refresh()).toEqual([]);
    for (const { id, code } of of) {
      expect(await codeOf(post("status", { kept: id }))).toBe("not_found");
      expect(await post("status", { code })).not.toHaveProperty("kept");
    }
  }

  it("a logout takes along all that a device can have", async () => {
    const open = await many(5);
    const jar = device;
    const cancelled = await many(5, async (id) => {
      const { code } = await post("status", { kept: id });
      await post("cancel", { code });
    });
    device.forEach((cookie, name) => jar.set(name, cookie));
    // forgotten, and brought back by a late answer
    const forgotten = await many(10, async (id) => {
      const before = new Map(device);
      await post("forget", { kept: id });
      before.forEach((cookie, name) => device.set(name, cookie));
    });
    device.forEach((cookie, name) => jar.set(name, cookie));
    device = jar;
    expect(tables()).toHaveLength(20);
    expect(await page()).toHaveLength(5);
    const entries = () =>
      [...device.keys()].filter((name) => name.includes("-entry-"));
    for (let index = 0; index < 4; index++) {
      const uid = String(index).padStart(32, "0");
      device.set(`__Host-shopbite-entry-${uid}`, { value: "x", maxAge: 9 });
    }
    const late = new Map(device);
    work = { parsed: 0, set: 0 };
    await logout();
    expect(work.parsed).toBe(1);
    // what the answer's header has room for behind a usual proxy
    expect(work.set).toBeLessThanOrEqual(60);
    expect(tables()).toEqual([]);
    expect(entries()).toEqual([]);
    const all = [...open, ...cancelled, ...forgotten];
    await expectNothing(all);
    // every one of them comes back late
    for (const [name, cookie] of late) {
      if (/-(table|told)-/.test(name)) device.set(name, cookie);
    }
    await expectNothing(all);
  });

  it.each([0, COUNT])(
    "more than are looked at never open after a logout, behind %i others",
    async (others) => {
      const kept = await many(30);
      device = new Map([...(others ? forged("table", true) : []), ...device]);
      const late = new Map(device);
      const { id } = kept.at(-1)!;
      expect(await codeOf(post("status", { kept: id }))).toBe("answered");
      await logout();
      await expectNothing(kept);
      for (const [name, cookie] of late) device.set(name, cookie);
      await expectNothing(kept);
      // what is asked for from now on is kept as ever
      vi.setSystemTime(START + 1_000);
      const next = await asked("confirmed");
      expect(await post("status", { kept: next.id })).toMatchObject({
        kept: next.id,
      });
    },
  );

  it("takes one off this device behind any number of others", async () => {
    const [kept] = await many(1);
    device = new Map([...forged("table", true), ...device]);
    const late = await onItsWay("status", { kept: kept!.id });
    await post("forget", { kept: kept!.id });
    late();
    await expectNothing([kept!]);
  });

  it("keeps one forgotten that came back late when ten newer notes push its own out", async () => {
    const [kept] = await many(1);
    const table = [...device][0]!;
    await post("forget", { kept: kept!.id });
    device.set(...table);
    for (let count = 1; count <= 12; count++) {
      vi.setSystemTime(START + count * 1_000);
      const { id } = await asked("confirmed", `2027-01-${count + 10}`);
      await post("forget", { kept: id });
    }
    await expectNothing([kept!]);
  });
});
