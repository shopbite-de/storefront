import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MemoryReservationDesk } from "../../server/adapters/memory";
import type { Backend, BackendSession } from "../../server/ports";
import type { FollowedReservation, Reservation } from "../../shared/domain";
import { CACHE_TTL, stubNitro } from "./nitroStubs";

/**
 * Messages to a device about a table, on the server (#748):
 *
 * | switch | the restaurant | the table         | its answers have          |
 * | ------ | -------------- | ----------------- | ------------------------- |
 * | off    | any            | any               | nothing, nothing is asked |
 * | on, and no worker shows them | any | any    | nothing, nothing is asked |
 * | on     | sends none     | any               | nothing                   |
 * | on     | silent (config) | any              | nothing                   |
 * | on     | sends          | can be cancelled  | `messages` with the key   |
 * | on     | sends          | over, declined, … | nothing                   |
 *
 * | a request                       | answer                              |
 * | ------------------------------- | ----------------------------------- |
 * | the switch is off, or no worker | 409 `messages_off`, nobody is asked |
 * | from another site               | 403                                 |
 * | a field that is none            | 400 with its name, never its value  |
 * | by a code, `wants: true`        | on, and the device keeps the table  |
 * | by a code, else                 | as it is, nothing is kept           |
 * | by the id of a kept table       | the same; of none that is kept: 404 |
 * | in the account                  | by the login; of others: 404        |
 * | more devices than the shop takes | 429 from the backend, passed on    |
 *
 * The endpoint stands in no answer, error and log.
 */
const KEY = "B".repeat(87);
const SECRET = "the-secret-of-this-device";
const DEVICE = {
  endpoint: `https://push.example.com/wpush/v2/${SECRET}`,
  p256dh: "B".repeat(87),
  auth: "a".repeat(22),
  key: KEY,
};
const NOW = Date.parse("2027-01-08T14:00:00+01:00");
const REQUEST = {
  attemptId: "Zk3f0aQ9_sX-81mPq7TrVb",
  people: 2,
  startsAt: "2027-01-08T19:00:00+01:00",
  roomId: null,
  name: "Erika Muster",
  phone: "0123 456789",
  note: null,
};

let backend: Backend;
let desk: MemoryReservationDesk;
let feature: {
  tableMessages?: boolean;
  calendarEntry?: boolean;
  accountReservations?: boolean;
};
let hasMessagesWorker: boolean;
let config: Record<string, unknown>;
let jar: Map<string, string>;
let session: BackendSession;
const logs: string[] = [];

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  feature = { tableMessages: true, accountReservations: true };
  hasMessagesWorker = true;
  jar = new Map();
  logs.length = 0;
  for (const level of ["log", "warn", "error", "info"] as const) {
    vi.spyOn(console, level).mockImplementation((...args) => {
      logs.push(JSON.stringify(args));
    });
  }
  const memory = await import("../../server/adapters/memory");
  const demo = memory.demoSeed();
  config = {
    ...demo.shop.config,
    reservations: { largestGroup: 6, daysAhead: 60 },
    tableMessages: { key: KEY },
  };
  backend = memory.createMemoryBackend(
    { ...demo, shop: { ...demo.shop, config: config as never } },
    { desk: (made) => (desk = made), now: () => NOW },
  );
  const { testSession } = await import("../contract/cart.contract");
  session = testSession();
  const visitor = await import("../../server/utils/visitorSession");
  stubNitro({
    ...(await import("../../server/utils/domainHttp")),
    ...visitor,
    backendSession: async () => session,
    useVisitorSession: () => ({
      exclusive: (task: () => unknown) => task(),
      isStale: async () => false,
    }),
    useBackend: () => backend,
    useRuntimeConfig: () => ({
      shopBite: { feature, hasMessagesWorker },
      visitorSession: { password: "route-test-session-password-0123456789" },
      public: {
        storeUrl: "http://localhost:3000",
        shopBite: { cacheTtl: CACHE_TTL },
      },
    }),
    parseCookies: () => Object.fromEntries(jar),
    getCookie: (_: unknown, name: string) => jar.get(name),
    setCookie: (_: unknown, name: string, value: string) =>
      void jar.set(name, value),
    deleteCookie: (_: unknown, name: string) => void jar.delete(name),
    getRequestHeader: (
      event: { headers: Record<string, string> },
      name: string,
    ) => event.headers[name],
    readBody: async (event: { body: unknown }) => event.body,
  });
  await forgetConfig();
});
/** Nothing of the configuration is cached. */
async function forgetConfig(isAgain = false) {
  if (isAgain) vi.resetModules();
  const { shopConfigData } = await import("../../server/utils/shopData");
  vi.stubGlobal("shopConfigData", shopConfigData);
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Refused = Error & {
  statusCode: number;
  data?: { code: string; details?: Record<string, unknown> };
};
type Answer = {
  isOn: boolean;
  reference: string;
  reservation: FollowedReservation;
};
const event = (body: unknown, extra: Record<string, string> = {}) => ({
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
const post = async (body: unknown, extra?: Record<string, string>) => {
  const { answerLinkMessages } =
    await import("../../server/utils/tableMessages");
  return answerLinkMessages(event(body, extra) as never) as Promise<Answer>;
};
const postAccount = async (
  id: string,
  body: unknown,
  extra?: Record<string, string>,
) => {
  const { answerAccountMessages } =
    await import("../../server/utils/tableMessages");
  return answerAccountMessages(
    event(body, extra) as never,
    () => id,
  ) as Promise<Answer>;
};
const refused = (asked: Promise<unknown>): Promise<Refused> =>
  asked.then(
    () => {
      throw new Error("expected a refusal");
    },
    (error: Refused) => error,
  );
const ask = () =>
  backend.reservations.request(REQUEST, { forwardedFor: "203.0.113.7" });

async function login(name = "ada") {
  const address = {
    salutation: null,
    firstName: name,
    lastName: "Muster",
    company: null,
    department: null,
    street: "Musterstraße 1",
    additionalLine: null,
    postalCode: "12345",
    city: "Musterstadt",
    country: null,
    phone: null,
  };
  await backend.customer.register(
    session,
    {
      email: `${name}@example.com`,
      password: "a-long-password",
      salutation: null,
      firstName: name,
      lastName: "Muster",
      business: false,
      billingAddress: address,
      deliveryAddress: null,
    },
    "https://shop.example.com",
  );
}

describe("what the answers about a table offer", () => {
  const offered = async (change: object = {}) => {
    const { withMessages } = await import("../../server/utils/tableMessages");
    const { code: _, ...made } = await ask();
    return (
      await withMessages(
        event(null) as never,
        { ...made, ...change } as Reservation,
      )
    ).messages;
  };

  it("is the key while messages are sent", async () => {
    expect(await offered()).toEqual({ key: KEY, calendar: false });
    feature.calendarEntry = true;
    const { withMessages } = await import("../../server/utils/tableMessages");
    expect(
      (
        await withMessages(
          event(null) as never,
          { canCancel: true } as Reservation,
        )
      ).messages,
    ).toEqual({ key: KEY, calendar: true });
  });

  it("is nothing for a table nobody will say anything about", async () => {
    expect(await offered({ canCancel: false })).toBeUndefined();
  });

  it("is nothing while the restaurant sends none, or says nothing", async () => {
    const { tableMessages: _, ...without } = config;
    const answers = (getConfig: () => Promise<unknown>) => {
      backend = {
        ...backend,
        shop: { ...backend.shop, getConfig: getConfig as never },
      };
    };
    answers(async () => without);
    expect(await offered()).toBeUndefined();
    await forgetConfig(true);
    answers(() => Promise.reject(new Error("down")));
    const { withMessages } = await import("../../server/utils/tableMessages");
    expect(
      await withMessages(
        event(null) as never,
        { canCancel: true } as Reservation,
      ),
    ).toEqual({ canCancel: true });
  });

  it.each([
    ["with the switch off", () => (feature = {})],
    ["where no worker can show one", () => (hasMessagesWorker = false)],
  ])("is nothing %s, and nobody is asked", async (_, off) => {
    off();
    const asked = vi.spyOn(backend.shop, "getConfig");
    expect(await offered()).toBeUndefined();
    expect(asked).not.toHaveBeenCalled();
  });

  it("is in no page's configuration", async () => {
    const handler = (await import("../../server/api/shop/config.get"))
      .default as unknown as (of: unknown) => Promise<object>;
    for (const query of [{}, { fresh: "1" }]) {
      const answer = await handler({ ...event(null), query });
      expect(answer).toHaveProperty("reservations");
      expect(JSON.stringify(answer)).not.toContain(KEY);
    }
  });
});

describe("a device behind a link", () => {
  it("is asked about, switched on and off, and keeps the table", async () => {
    const { code } = await ask();
    const { endpoint } = DEVICE;
    const before = await post({ code, endpoint });
    expect(before).toMatchObject({
      isOn: false,
      reference: expect.any(String),
      reservation: { state: "requested", messages: { key: KEY } },
    });
    expect(before.reservation.kept).toBeUndefined();
    expect(jar.size).toBe(0);

    const on = await post({ code, wants: true, ...DEVICE });
    expect(on.isOn).toBe(true);
    const { kept } = on.reservation;
    expect(kept).toMatch(/^[\w-]{16}$/);
    expect(JSON.stringify(on)).not.toContain(code);
    expect(desk.requests()[0]!.devices).toEqual([
      { ...DEVICE, language: "de" },
    ]);

    // from then on by its id, which the worker knows
    expect(await post({ kept, endpoint })).toMatchObject({
      isOn: true,
      reference: on.reference,
      reservation: { kept },
    });
    expect((await post({ kept, endpoint, wants: false })).isOn).toBe(false);
    expect(desk.requests()[0]!.devices).toEqual([]);
  });

  it("keeps no table when somebody has left it meanwhile", async () => {
    const { code } = await ask();
    jar.clear();
    const { forgetReservations } =
      await import("../../server/utils/keptReservations");
    const start = backend.reservations.startMessages;
    vi.spyOn(backend.reservations, "startMessages").mockImplementationOnce(
      async (...args) => {
        const answer = await start(...args);
        vi.setSystemTime(NOW + 1_000);
        // the other tab's request brings its own cookies
        forgetReservations(event({}) as never);
        vi.setSystemTime(NOW + 2_000);
        return answer;
      },
    );
    const { reservation } = await post({ code, wants: true, ...DEVICE });
    const { keptReservations } =
      await import("../../server/utils/keptReservations");
    expect(reservation.kept).toBeDefined();
    expect(keptReservations(event({}) as never)).toEqual([]);
  });

  it("gets nothing from the id of a table it does not keep", async () => {
    await ask();
    const { endpoint } = DEVICE;
    const error = await refused(post({ kept: "0123456789abcdef", endpoint }));
    expect(error.statusCode).toBe(404);
    expect(
      (await refused(post({ code: "x".repeat(43), endpoint }))).statusCode,
    ).toBe(404);
  });

  it.each([
    ["with the switch off", () => (feature = {})],
    ["where no worker can show one", () => (hasMessagesWorker = false)],
  ])("is not asked about %s", async (_, off) => {
    const { code } = await ask();
    off();
    const asked = vi.spyOn(backend.reservations, "startMessages");
    const error = await refused(post({ code, wants: true, ...DEVICE }));
    expect(error.data?.code).toBe("messages_off");
    expect(asked).not.toHaveBeenCalled();
  });

  it("is asked about by the shop's own pages and worker only", async () => {
    const { code } = await ask();
    const error = await refused(
      post(
        { code, wants: true, ...DEVICE },
        { origin: "https://evil.example" },
      ),
    );
    expect(error.statusCode).toBe(403);
    expect(desk.requests()[0]!.devices).toEqual([]);
  });

  it("hears of a new key, and of too many devices", async () => {
    const { code } = await ask();
    const start = (number: number, key = KEY) =>
      post(
        {
          code,
          wants: true,
          ...DEVICE,
          endpoint: `${DEVICE.endpoint}-${number}`,
          key,
        },
        { "x-forwarded-for": "203.0.113.99" },
      );
    const changed = await refused(start(0, "C".repeat(87)));
    expect(changed.statusCode).toBe(409);
    expect(changed.data).toMatchObject({
      code: "messages_key_changed",
      details: { key: KEY },
    });
    for (let number = 0; number < 10; number++) await start(number);
    const flood = await refused(start(10));
    expect(flood.statusCode).toBe(429);
    expect(flood.data?.code).toBe("rate_limited");
  });
});

describe("a device in the account", () => {
  it("is switched on and off by the login, for no one else's table", async () => {
    await login();
    await backend.reservations.request(REQUEST, {}, session);
    const { reservations } = await backend.reservations.listReservations(
      session,
      1,
      5,
    );
    const { id } = reservations[0]!;
    const on = await postAccount(id, { wants: true, ...DEVICE });
    expect(on).toMatchObject({
      isOn: true,
      reservation: { id, messages: { key: KEY } },
    });
    // the login opens it: nothing is kept
    expect(jar.size).toBe(0);
    const { endpoint } = DEVICE;
    expect((await postAccount(id, { endpoint })).isOn).toBe(true);
    expect((await postAccount(id, { endpoint, wants: false })).isOn).toBe(
      false,
    );

    const { testSession } = await import("../contract/cart.contract");
    session = testSession();
    expect((await refused(postAccount(id, { endpoint }))).statusCode).toBe(401);
    await login("bob");
    const others = await refused(postAccount(id, { endpoint }));
    const unknown = await refused(postAccount("0".repeat(32), { endpoint }));
    expect(others.statusCode).toBe(404);
    expect([others.message, others.data]).toEqual([
      unknown.message,
      unknown.data,
    ]);
  });

  it("is asked about by the shop's own pages only, and not when off", async () => {
    const { endpoint } = DEVICE;
    const evil = { origin: "https://evil.example" };
    expect(
      (await refused(postAccount("a", { endpoint }, evil))).statusCode,
    ).toBe(403);
    feature = { accountReservations: true };
    expect((await refused(postAccount("a", { endpoint }))).data?.code).toBe(
      "messages_off",
    );
  });
});

describe("what is checked before the backend is asked", () => {
  it.each([
    ["wants", { wants: "yes" }],
    ["endpoint", { endpoint: undefined }],
    ["endpoint", { endpoint: "http://push.example.com/a" }],
    ["endpoint", { endpoint: "https://localhost/a" }],
    ["endpoint", { endpoint: "https://push.example.com:8443/a" }],
    ["endpoint", { endpoint: "https://user:pw@push.example.com/a" }],
    ["endpoint", { endpoint: "https://push.example.com/a\nX-Evil: 1" }],
    ["endpoint", { endpoint: "https://push.example.com/a#b" }],
    ["endpoint", { endpoint: `https://push.example.com/${"a".repeat(2_048)}` }],
    ["endpoint", { endpoint: ["https://push.example.com/a"] }],
    ["p256dh", { p256dh: "short" }],
    ["p256dh", { p256dh: `${"B".repeat(86)}=` }],
    ["auth", { auth: undefined }],
    ["auth", { auth: "a".repeat(23) }],
    ["key", { key: { length: 87 } }],
  ])("is %s", async (field, change) => {
    const { code } = await ask();
    const asked = vi.spyOn(backend.reservations, "startMessages");
    const error = await refused(
      post({ code, wants: true, ...DEVICE, ...change }),
    );
    expect(error.statusCode).toBe(400);
    expect(error.data).toMatchObject({
      code: "invalid_value",
      details: { field },
    });
    expect(asked).not.toHaveBeenCalled();
  });

  it("is that the address of a push service gets around as it is", async () => {
    const { code } = await ask();
    for (const endpoint of [
      "https://fcm.googleapis.com/fcm/send/dXn:APA91b_x-Y",
      "https://updates.push.services.mozilla.com/wpush/v2/gAAAA_-x",
      "https://web.push.apple.com/QGuQyavXutnMH",
      "https://wns2-par02p.notify.windows.com/w/?token=BQY%2bA",
    ]) {
      expect((await post({ code, endpoint })).isOn).toBe(false);
    }
  });
});

it("the endpoint is in no answer, error and log", async () => {
  const { code } = await ask();
  const answers: unknown[] = [
    await post({ code, wants: true, ...DEVICE }),
    await post({ code, endpoint: DEVICE.endpoint }),
  ];
  const { DomainError } = await import("../../shared/domain");
  for (const failure of [
    new DomainError("backend_unavailable", "Shopware gave no answer."),
    new DomainError("validation_failed", "Refused.", { fields: ["endpoint"] }),
  ]) {
    vi.spyOn(backend.reservations, "startMessages").mockRejectedValueOnce(
      failure,
    );
    const error = await refused(post({ code, wants: true, ...DEVICE }));
    answers.push([error.message, error.data, error.stack]);
  }
  const bad = { code, wants: true, ...DEVICE, endpoint: `ftp://${SECRET}` };
  const error = await refused(post(bad));
  answers.push([error.message, error.data]);
  expect(JSON.stringify(answers)).not.toContain(SECRET);
  expect(logs.join()).not.toContain(SECRET);
  expect(logs.join()).not.toContain(code);
});
