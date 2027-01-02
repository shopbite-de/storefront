import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Backend } from "../../server/ports";
import type { MemoryReservationDesk } from "../../server/adapters/memory";
import { stubNitro } from "./nitroStubs";

/**
 * Table requests behind the BFF (#714): checked, private, same-origin, no
 * visitor session, the visitor's address for the backend's limits, and neither the
 * code of a link nor a guest's name or number in an answer's error or a log.
 */
const CODE = "Kq3vT0aQ9_sX-81mPq7TrVbKq3vT0aQ9_sX-81mPq7T";
const WISH = { people: 2, day: "2027-01-08", time: "19:00" };
const REQUEST = {
  attemptId: "Zk3f0aQ9_sX-81mPq7TrVb",
  people: 2,
  startsAt: "2027-01-08T19:00:00+01:00",
  name: " Erika Muster ",
  phone: "0123 / 45 67-89",
  note: "",
};
const NOW = Date.parse("2027-01-08T14:00:00+01:00");

type Route = "options" | "index" | "status" | "cancel";
let backend: Backend;
let desk: MemoryReservationDesk;
/** What a shop may still have set for the preview of the feature. */
let leftover: { reservations?: boolean };
let headers: Record<string, string>;
const cookies = vi.fn();

beforeEach(async () => {
  vi.resetModules();
  leftover = {};
  headers = {};
  cookies.mockClear();
  const memory = await import("../../server/adapters/memory");
  const demo = memory.demoSeed();
  backend = memory.createMemoryBackend(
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
    { desk: (made) => (desk = made), now: () => NOW },
  );
  stubNitro({
    ...(await import("../../server/utils/domainHttp")),
    ...(await import("../../server/utils/visitorSession")),
    ...(await import("../../server/utils/reservationRoutes")),
    ...(await import("../../server/utils/keptReservations")),
    ...(await import("../../server/utils/accountReservations")),
    ...(await import("../../server/utils/calendarEntry")),
    ...(await import("../../server/utils/tableMessages")),
    useBackend: () => backend,
    useRuntimeConfig: () => ({
      shopBite: { feature: leftover },
      visitorSession: { password: "route-test-session-password-0123456789" },
      public: { storeUrl: "http://localhost:3000" },
    }),
    getCookie: cookies,
    // the reservation has one of its own (`keptReservations.spec.ts`)
    setCookie: (_: unknown, name: string) => {
      if (!name.startsWith("shopbite-table-")) cookies(name);
    },
    deleteCookie: cookies,
    getRequestHeader: (
      event: { headers: Record<string, string> },
      name: string,
    ) => event.headers[name],
    setResponseHeader: (_: unknown, name: string, value: string) => {
      headers[name.toLowerCase()] = value;
    },
    readBody: async (event: { body: unknown }) => event.body,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Refused = Error & {
  statusCode: number;
  data?: { code: string; details?: Record<string, unknown> };
};

async function post(
  route: Route,
  body: unknown,
  extra: Record<string, string> = {},
) {
  const handler = (
    await import(`../../server/api/reservations/${route}.post.ts`)
  ).default as (event: unknown) => Promise<unknown>;
  return handler({
    method: "POST",
    body,
    context: {},
    headers: {
      host: "localhost:3000",
      origin: "http://localhost:3000",
      ...extra,
    },
    node: { req: { socket: { remoteAddress: "10.0.0.5" } } },
  });
}
const refused = (...args: Parameters<typeof post>): Promise<Refused> =>
  post(...args).then(
    () => {
      throw new Error("expected a refusal");
    },
    (error: Refused) => error,
  );
const LEFTOVERS = [{}, { reservations: false }, { reservations: true }];
const ALL: [Route, unknown][] = [
  ["options", WISH],
  ["index", REQUEST],
  ["status", { code: CODE }],
  ["cancel", { code: CODE }],
];

describe("table requests behind the BFF (#714)", () => {
  it("walks from the options to a cancelled reservation", async () => {
    expect(await post("options", WISH)).toMatchObject({ wished: "free" });
    const made = (await post("index", REQUEST)) as { code: string };
    expect(desk.requests()[0]!.request).toEqual({
      ...REQUEST,
      roomId: null,
      name: "Erika Muster",
      note: null,
    });
    const { code } = made;
    expect(await post("status", { code })).toMatchObject({
      state: "requested",
    });
    expect(await post("cancel", { code })).toMatchObject({
      state: "cancelled",
    });
    expect(headers["cache-control"]).toMatch(/no-store/);
    expect(cookies).not.toHaveBeenCalled();
  });

  it.each(ALL)("answers %s to its own pages only", async (route, body) => {
    const error = await refused(route, body, {
      origin: "https://evil.example",
    });
    expect(error.statusCode).toBe(403);
    expect(desk.requests()).toHaveLength(0);
  });

  it.each(ALL)(
    "asks the backend with %s in every shop, whatever is left of the preview",
    async (route, body) => {
      for (leftover of LEFTOVERS) {
        const answer = await post(route, body).catch((error: Refused) => error);
        // an answer of the backend, be it that it knows no such code
        expect(
          answer instanceof Error ? (answer as Refused).data?.code : "answered",
        ).toMatch(/^(answered|not_found)$/);
      }
    },
  );

  it.each(ALL)(
    "keeps 409 for the backend's own off: %s",
    async (route, body) => {
      const { DomainError } = await import("../../shared/domain");
      const off = () =>
        Promise.reject(
          new DomainError("reservations_off", "Guests cannot ask."),
        );
      backend = {
        ...backend,
        reservations: {
          ...backend.reservations,
          findTables: off,
          request: off,
          getReservation: off,
          cancel: off,
        },
      };
      const error = await refused(route, body);
      expect(error.statusCode).toBe(409);
      expect(error.data?.code).toBe("reservations_off");
    },
  );

  // without it all guests share the limit of one: Shopware counts by address
  it.each([
    ["options", "findTables", WISH],
    ["index", "request", REQUEST],
    ["status", "getReservation", { code: CODE }],
    ["cancel", "cancel", { code: CODE }],
  ] as const)(
    "passes the visitor's address chain on with %s",
    async (route, method, body) => {
      const send = vi
        .fn()
        .mockResolvedValue({ code: CODE, state: "declined", endsAt: "" });
      backend = {
        ...backend,
        reservations: { ...backend.reservations, [method]: send },
      };
      await post(route, body, { "x-forwarded-for": "203.0.113.7" });
      expect(send).toHaveBeenCalledOnce();
      expect(send.mock.calls[0]![1]).toEqual({
        forwardedFor: "203.0.113.7, 10.0.0.5",
      });
    },
  );

  it.each([
    ["options", { ...WISH, people: 0 }, "people"],
    ["options", { ...WISH, people: "2" }, "people"],
    ["options", { ...WISH, day: "2027-02-30" }, "day"],
    ["options", { ...WISH, time: "24:00" }, "time"],
    ["options", null, "body"],
    ["index", { ...REQUEST, attemptId: "short" }, "attemptId"],
    ["index", { ...REQUEST, startsAt: "2027-01-08T19:00" }, "startsAt"],
    ["index", { ...REQUEST, roomId: "../x" }, "roomId"],
    ["index", { ...REQUEST, name: "  " }, "name"],
    ["index", { ...REQUEST, name: "\u200b\u3164" }, "name"],
    ["index", { ...REQUEST, name: "a\nb" }, "name"],
    ["index", { ...REQUEST, name: "x".repeat(101) }, "name"],
    ["index", { ...REQUEST, phone: "12345" }, "phone"],
    ["index", { ...REQUEST, phone: "ruf mich an" }, "phone"],
    ["index", { ...REQUEST, note: "x".repeat(201) }, "note"],
  ] as const)("refuses %s %o", async (route, body, field) => {
    const error = await refused(route, body);
    expect(error.statusCode).toBe(400);
    expect(error.data).toEqual({ code: "invalid_value", details: { field } });
    expect(desk.requests()).toHaveLength(0);
  });

  it("knows a code of another shape without asking the backend", async () => {
    const read = vi.spyOn(backend.reservations, "getReservation");
    for (const code of ["", "short", 5, "a/b".repeat(10), "x".repeat(101)]) {
      expect((await refused("status", { code })).statusCode).toBe(404);
    }
    expect(read).not.toHaveBeenCalled();
  });

  it("refuses a body that is too large before it is read", async () => {
    const error = await refused("index", REQUEST, { "content-length": "5000" });
    expect(error.statusCode).toBe(413);
  });
});

describe("table requests while Shopware fails", () => {
  /** `$fetch` as the Shopware transport uses it. */
  async function shopware(raw: () => Promise<unknown>, requestTimeoutMs = 50) {
    const { createShopwareBackend } =
      await import("../../server/adapters/shopware");
    backend = createShopwareBackend({
      storeApi: { get: raw, post: raw } as never,
      visitorApi: { send: raw } as never,
      storeUrl: "http://localhost:3000",
      timeZone: "Europe/Berlin",
      requestTimeoutMs,
      log: () => {},
    });
  }

  it.each([
    ["does not answer", () => new Promise(() => {})],
    [
      "is busy",
      () =>
        Promise.reject(
          Object.assign(new Error(`body ${JSON.stringify(REQUEST)}`), {
            statusCode: 503,
            data: { errors: [{ code: "SHOPBITE__RESERVATION_BUSY" }] },
          }),
        ),
    ],
    ["answers a page of a proxy", async () => ({ data: "<html>" })],
  ])("answers 503 in time and logs no secret when it %s", async (_, raw) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await shopware(raw as () => Promise<unknown>);
    for (const [route, body] of ALL) {
      const error = await refused(route, body);
      expect(error.statusCode).toBe(503);
      expect(error.data).toEqual({ code: "backend_unavailable" });
    }
    const { inspect } = await import("node:util");
    const logged = inspect(log.mock.calls, { depth: 9 });
    expect(log).toHaveBeenCalled();
    for (const secret of [CODE, "Erika", "45 67-89"]) {
      expect(logged).not.toContain(secret);
    }
  });

  /** A plugin older than table requests, or Shopware during a deploy. */
  const noRoute = (data: unknown) => () =>
    Promise.reject(
      Object.assign(new Error(`body ${CODE} ${JSON.stringify(REQUEST)}`), {
        name: "FetchError",
        statusCode: 404,
        data,
      }),
    );

  it.each([
    ["Shopware's", { errors: [{ code: "0", status: "404" }] }],
    ["a proxy's", "<html>"],
  ])("is off for the options of %s 404, without a log", async (_, data) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await shopware(noRoute(data));
    const error = await refused("options", WISH);
    expect(error.statusCode).toBe(409);
    expect(error.data).toEqual({ code: "reservations_off" });
    expect(log).not.toHaveBeenCalled();
  });

  // it may have arrived, and a kept table must not be forgotten
  it.each(ALL.filter(([route]) => route !== "options"))(
    "does not take a 404 for an answer to %s, and logs it in one line",
    async (route, body) => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      await shopware(noRoute({ errors: [{ code: "0" }] }));
      const error = await refused(route, body);
      expect(error.statusCode).toBe(503);
      expect(error.data).toEqual({ code: "backend_unavailable" });
      expect(log.mock.calls).toEqual([
        [
          "[bff] backend_unavailable: Shopware did not answer about reservations. Shopware 404 0 (FetchError)",
        ],
      ]);
    },
  );

  it.each(ALL)("keeps the plugin's own 404 for %s", async (route, body) => {
    await shopware(
      noRoute({ errors: [{ code: "SHOPBITE__RESERVATION_NOT_FOUND" }] }),
    );
    const error = await refused(route, body);
    expect(error.statusCode).toBe(404);
    expect(error.data).toEqual({ code: "not_found" });
  });
});

describe("the offer in the shop's configuration", () => {
  const OFFER = { largestGroup: 6, daysAhead: 60 };

  it.each(
    LEFTOVERS.flatMap((left) => [
      [left, OFFER] as const,
      [left, undefined] as const,
    ]),
  )(
    "is the backend's alone, with %o left of the preview: %o",
    async (left, reservations) => {
      vi.stubGlobal("useRuntimeConfig", () => ({
        shopBite: { feature: left },
        public: { shopBite: { cacheTtl: { config: 60 } } },
      }));
      const { shop } = backend;
      const config = { ...(await shop.getConfig()), reservations };
      backend = {
        ...backend,
        shop: { ...shop, getConfig: async () => config },
      };
      const { shopConfigData } = await import("../../server/utils/shopData");
      for (const read of [shopConfigData.cached, shopConfigData.fresh]) {
        expect((await read()).reservations).toEqual(reservations);
      }
    },
  );
});
