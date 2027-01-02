import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Backend } from "../../server/ports";
import type { MemoryReservationDesk } from "../../server/adapters/memory";
import type {
  AccountReservationPage,
  KeptReservation,
} from "../../shared/domain";
import { forgetfulBackend } from "../bdd/seam/forget";
import { stubNitro } from "./nitroStubs";

/**
 * A customer's reservations behind the BFF (#746). The app's side is the
 * table in `test/nuxt/accountReservations.test.ts`, the backend's in
 * `test/contract/accountReservation.contract.ts`.
 *
 * | switch | login                     | a request for a table              | account routes      |
 * | ------ | ------------------------- | ---------------------------------- | ------------------- |
 * | off    | any                       | no session is read, no link        | 404, not asked      |
 * | on     | none, no session          | no link, no session, no cookie     | 401                 |
 * | on     | guest, or login has ended | no link, the session stays         | 401                 |
 * | on     | customer                  | the next table, the session stays  | theirs              |
 * | on     | another customer          | the next table                     | 404 as for none     |
 * | on     | logged out, old cookie    | no link                            | 401                 |
 *
 * The page says whom it shows (`customer`), which can only prevent a link:
 *
 * | the page shows      | the session's customer | then                                 |
 * | ------------------- | ---------------------- | ------------------------------------ |
 * | the same            | there                  | linked                               |
 * | another, or nobody  | there                  | `customer_changed`, nothing is sent  |
 * | does not say        | there                  | sent without a link                  |
 * | anybody             | none, guest, ended     | sent without a link                  |
 * | what is no id       | any                    | `invalid_value`                      |
 * | a customer          | the backend is silent  | `backend_unavailable`, nothing sent  |
 * | nobody              | silent, or over 5 s    | sent without a link                  |
 *
 * The mark `hasReservations` is in the answers with a customer (account,
 * login, registration), only for an account and only with the switch on.
 *
 * | this device keeps         | cancelled in the account | then                       |
 * | ------------------------- | ------------------------ | -------------------------- |
 * | nothing                   | yes                      | nobody is asked            |
 * | that table                | yes                      | told: no bar, page opens   |
 * | another one               | yes                      | stays as it stands         |
 * | that table, no answer     | yes, the code tells its id | told all the same        |
 * | that table, no answer     | yes, it does not         | stays; the bar tells later |
 * | two alike, both cancelled | yes, it does not         | one told, one still to tell|
 * | one declined meanwhile    | yes, it does not         | its end is still told      |
 * | that table                | refused, no answer       | stays                      |
 * | that table                | on another device        | its bar tells it once      |
 */
const PASSWORD = "account-test-session-password-0123456789";
const NOW = Date.parse("2027-01-08T12:00:00+01:00");

type Device = Map<string, string>;
let backend: Backend;
let desk: MemoryReservationDesk;
let forget: () => void;
let feature: { accountReservations?: boolean };
let written: string[];
let guests = 0;
let attempts = 0;

type Answer<T> = T & { error?: { statusCode: number; data?: unknown } };
const ROUTES = {
  register: ["account/register.post", "POST"],
  login: ["account/login.post", "POST"],
  logout: ["account/logout.post", "POST"],
  account: ["account/index.get", "GET"],
  guest: ["checkout/guest.post", "POST"],
  request: ["reservations/index.post", "POST"],
  status: ["reservations/status.post", "POST"],
  kept: ["reservations/kept.post", "POST"],
  list: ["account/reservations/index.get", "GET"],
  one: ["account/reservations/[reservationId]/index.get", "GET"],
  cancel: ["account/reservations/[reservationId]/cancel.post", "POST"],
} as const;

async function ask<T = Record<string, unknown>>(
  device: Device,
  route: keyof typeof ROUTES,
  body: unknown = {},
  { id = "", origin = "http://localhost:3000" } = {},
): Promise<Answer<T>> {
  const [path, method] = ROUTES[route];
  const handler = (await import(/* @vite-ignore */ `../../server/api/${path}`))
    .default as (event: unknown) => Promise<unknown>;
  try {
    return (await handler({
      method,
      device,
      body,
      // what the request has brought, whatever the answer sets
      brought: new Map(device),
      params: { reservationId: id },
      query: {},
      context: {},
      headers: {
        host: "localhost:3000",
        origin,
        "x-forwarded-for": `198.51.100.${++guests % 250}`,
      },
      node: { req: { socket: { remoteAddress: "10.0.0.5" } } },
    })) as Answer<T>;
  } catch (error) {
    return { error } as Answer<T>;
  }
}

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.spyOn(console, "error").mockImplementation(() => {});
  feature = { accountReservations: true };
  written = [];
  const memory = await import("../../server/adapters/memory");
  const demo = memory.demoSeed();
  const room = { id: "r1", name: "Gastraum" };
  const made = forgetfulBackend(
    memory.createMemoryBackend(
      {
        ...demo,
        tables: [2, 2, 2].map((seats, index) => ({
          name: String(index + 1),
          room,
          seats,
        })),
        shop: {
          ...demo.shop,
          config: {
            ...demo.shop.config,
            reservations: { largestGroup: 6, daysAhead: 60 },
          },
        },
      },
      { desk: (opened) => (desk = opened) },
    ),
  );
  backend = made.backend;
  forget = made.forget;
  type Event = { device: Device; brought: Device };
  stubNitro({
    ...(await import("../../server/utils/domainHttp")),
    ...(await import("../../server/utils/requestBody")),
    ...(await import("../../server/utils/visitorSession")),
    ...(await import("../../server/utils/cartRoutes")),
    ...(await import("../../server/utils/checkoutRoutes")),
    ...(await import("../../server/utils/accountRoutes")),
    ...(await import("../../server/utils/contactRoutes")),
    ...(await import("../../server/utils/reservationRoutes")),
    ...(await import("../../server/utils/keptReservations")),
    ...(await import("../../server/utils/accountReservations")),
    ...(await import("../../server/utils/calendarEntry")),
    ...(await import("../../server/utils/tableMessages")),
    useBackend: () => backend,
    useRuntimeConfig: () => ({
      shopBite: { feature },
      visitorSession: { password: PASSWORD },
      public: { storeUrl: "http://localhost:3000" },
    }),
    getCookie: ({ brought }: Event, name: string) => brought.get(name),
    parseCookies: ({ brought }: Event) => Object.fromEntries(brought),
    setCookie: ({ device }: Event, name: string, value: string) => {
      written.push(name);
      device.set(name, value);
    },
    deleteCookie: ({ device }: Event, name: string) => {
      written.push(name);
      device.delete(name);
    },
    getRequestHeader: (
      event: { headers: Record<string, string> },
      name: string,
    ) => event.headers[name],
    readBody: async (event: { body: unknown }) => event.body,
    setResponseStatus: () => {},
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const SESSION = "shopbite-session";
const details = (name: string) => ({
  email: `${name}@example.com`,
  password: "a-long-password",
  firstName: name,
  lastName: "Muster",
  billingAddress: {
    street: "Musterstraße 1",
    postalCode: "12345",
    city: "Musterstadt",
    phone: "0123456789",
  },
});
/** Another device of a customer, who registers with the first one. */
async function customer(name: string): Promise<Device> {
  const device: Device = new Map();
  const { email, password } = details(name);
  const { error } = await ask(device, "login", { email, password });
  if (error) await ask(device, "register", details(name));
  expect(device.has(SESSION)).toBe(true);
  return device;
}
/** Who is logged in, as the page knows it from the account. */
async function shownTo(device: Device): Promise<string | null> {
  const copy = new Map(device);
  const { customer } = await ask<{
    customer: { id: string; guest: boolean } | null;
  }>(copy, "account");
  return customer && !customer.guest ? customer.id : null;
}
const request = async (
  device: Device,
  time = "19:00",
  shown?: { customer?: unknown },
) =>
  ask<{ code: string; kept: string }>(device, "request", {
    attemptId: `attempt-attempt-attempt-${++attempts}`,
    people: 2,
    startsAt: `2027-01-08T${time}:00+01:00`,
    name: "Ada",
    phone: "030 1234567",
    ...(shown ?? { customer: await shownTo(device) }),
  });
const list = async (device: Device) =>
  (await ask<AccountReservationPage>(device, "list")).reservations;
/** What a page would show of what this device keeps. */
async function bar(device: Device) {
  const { keptReservations } =
    await import("../../server/utils/keptReservations");
  return keptReservations({ brought: device, context: {} } as never).map(
    ({ state, startsAt }: KeptReservation) =>
      `${state} ${startsAt.slice(11, 16)}`,
  );
}

describe("whose a request for a table is", () => {
  it("is the customer's who is logged in, on each of their devices", async () => {
    const phone = await customer("ada");
    const before = phone.get(SESSION);
    written = [];
    const { code } = await request(phone);
    expect(code).toBeTruthy();
    // the session is read only
    expect(written.filter((name) => name === SESSION)).toEqual([]);
    expect(phone.get(SESSION)).toBe(before);
    const laptop = await customer("ada");
    expect(await list(laptop)).toMatchObject([{ state: "requested" }]);
    expect(await bar(laptop)).toEqual([]);
    expect(await list(await customer("ben"))).toEqual([]);
  });

  it("sends nothing when the page shows another customer, or nobody", async () => {
    const ada = await customer("ada");
    const ben = await customer("ben");
    const sent = vi.spyOn(backend.reservations, "request");
    for (const shown of [await shownTo(ada), null]) {
      const before = new Map(ben);
      const { error } = await request(ben, "19:00", { customer: shown });
      expect(error?.statusCode).toBe(409);
      // and not a word about who it is
      expect(error?.data).toEqual({ code: "customer_changed" });
      expect(ben).toEqual(before);
    }
    expect(sent).not.toHaveBeenCalled();
    expect(await list(ada)).toEqual([]);
    expect(await list(ben)).toEqual([]);
    expect(vi.mocked(console.error)).not.toHaveBeenCalled();
  });

  it("gives no link to a page that does not say", async () => {
    const ada = await customer("ada");
    expect((await request(ada, "19:00", {})).code).toBeTruthy();
    expect(await list(ada)).toEqual([]);
  });

  it.each(["", "a b", 1, {}, "x".repeat(65)])(
    "refuses %j for a customer",
    async (shown) => {
      const ada = await customer("ada");
      const { error } = await request(ada, "19:00", { customer: shown });
      expect(error?.statusCode).toBe(400);
      expect(await list(ada)).toEqual([]);
    },
  );

  it("sends nothing while nobody can tell who is logged in", async () => {
    const ada = await customer("ada");
    const shown = { customer: await shownTo(ada) };
    const { DomainError } = await import("../../shared/domain");
    vi.spyOn(backend.customer, "getCustomer").mockRejectedValue(
      new DomainError("backend_unavailable", "lost"),
    );
    const sent = vi.spyOn(backend.reservations, "request");
    expect((await request(ada, "19:00", shown)).error?.statusCode).toBe(503);
    expect(sent).not.toHaveBeenCalled();
  });

  // a guest with a cart or an order has a session too (#746)
  it.each(["fails", "takes too long"])(
    "goes through without a link when nobody is shown and the read %s",
    async (how) => {
      const device: Device = new Map();
      const { password: _, ...guest } = details("gast");
      await ask(device, "guest", guest);
      const { DomainError } = await import("../../shared/domain");
      const read = vi.spyOn(backend.customer, "getCustomer");
      if (how === "fails") {
        read.mockRejectedValue(new DomainError("backend_unavailable", "lost"));
      } else read.mockReturnValue(new Promise(() => {}));
      const sent = vi.spyOn(backend.reservations, "request");
      vi.useFakeTimers({ now: NOW });
      const made = request(device, "19:00", { customer: null });
      await vi.waitFor(() => expect(read).toHaveBeenCalled());
      // with the request's own 10 s it stays within the browser's 20 s
      await vi.advanceTimersByTimeAsync(5_000);
      expect(sent).toHaveBeenCalledTimes(1);
      expect(sent.mock.calls[0]![2]).toBeUndefined();
      expect((await made).code).toBeTruthy();
    },
  );

  it("waits for the read as long as it takes when a customer is shown", async () => {
    const ada = await customer("ada");
    const shown = { customer: await shownTo(ada) };
    const real = backend.customer.getCustomer.bind(backend.customer);
    vi.useFakeTimers({ now: NOW });
    vi.spyOn(backend.customer, "getCustomer").mockImplementation(
      async (session) => {
        await new Promise((done) => setTimeout(done, 9_000));
        return real(session);
      },
    );
    const made = request(ada, "19:00", shown);
    await vi.waitFor(() =>
      expect(backend.customer.getCustomer).toHaveBeenCalled(),
    );
    await vi.advanceTimersByTimeAsync(9_000);
    expect((await made).code).toBeTruthy();
    vi.mocked(backend.customer.getCustomer).mockRestore();
    expect(await list(ada)).toHaveLength(1);
  });

  it("gives a guest without a session none", async () => {
    const guest: Device = new Map();
    expect((await request(guest)).error).toBeUndefined();
    expect([...guest.keys()].filter((name) => name === SESSION)).toEqual([]);
  });

  it.each(["guest", "ended", "logged out"] as const)(
    "goes through without a link when the session is of a %s",
    async (who) => {
      const device: Device =
        who === "guest" ? new Map() : await customer("ada");
      const adasId = await shownTo(device);
      if (who === "guest") {
        const { password: _, ...guest } = details("gast");
        await ask(device, "guest", guest);
        expect(device.has(SESSION)).toBe(true);
      }
      if (who === "ended") forget();
      if (who === "logged out") {
        const copy = new Map(device);
        await ask(device, "logout");
        device.clear();
        for (const [name, value] of copy) device.set(name, value);
      }
      const before = device.get(SESSION);
      // the page may still show whose login it was
      const shown = { customer: who === "guest" ? null : adasId };
      const made = await request(device, "19:00", shown);
      expect(made.error).toBeUndefined();
      expect(made.code).toBeTruthy();
      expect(device.get(SESSION)).toBe(before);
      expect((await ask(device, "list")).error?.statusCode).toBe(401);
      expect(await list(await customer("ada"))).toEqual([]);
    },
  );
});

describe("the account's routes", () => {
  it("answer for somebody else's id as for an unknown one", async () => {
    const ada = await customer("ada");
    await request(ada);
    const [{ id } = { id: "" }] = await list(ada);
    const ben = await customer("ben");
    for (const route of ["one", "cancel"] as const) {
      const answers = [];
      for (const asked of [id, "f".repeat(32), "../x", ""]) {
        answers.push((await ask(ben, route, {}, { id: asked })).error);
      }
      for (const error of answers) {
        expect(error?.statusCode).toBe(404);
        expect(error?.data).toEqual({ code: "not_found" });
      }
    }
    expect(await list(ada)).toMatchObject([{ state: "requested" }]);
  });

  it("need a login, and a cancel the shop's own page", async () => {
    const ada = await customer("ada");
    await request(ada);
    const [{ id } = { id: "" }] = await list(ada);
    const nobody: Device = new Map();
    for (const route of ["list", "one", "cancel"] as const) {
      const { error } = await ask(nobody, route, {}, { id });
      expect(error?.statusCode).toBe(401);
      expect(nobody.size).toBe(0);
    }
    const evil = { id, origin: "https://evil.example" };
    expect((await ask(ada, "cancel", {}, evil)).error?.statusCode).toBe(403);
    expect(await list(ada)).toMatchObject([{ state: "requested" }]);
  });

  // a page asks for hours, next to another tab's login
  it("never extend the session with a read", async () => {
    const ada = await customer("ada");
    await request(ada);
    const [{ id } = { id: "" }] = await list(ada);
    vi.setSystemTime(NOW + 26 * 3_600_000);
    written = [];
    await ask(ada, "list");
    await ask(ada, "one", {}, { id });
    expect(written).toEqual([]);
    await ask(ada, "account");
    expect(written).toEqual([SESSION]);
  });

  it.each([
    ["off", () => desk.switchOff(true)],
    ["kept in no account (an older plugin)", () => desk.forgetAccounts(true)],
  ])("say so when reservations are %s", async (_, change) => {
    const ada = await customer("ada");
    change();
    const { error } = await ask(ada, "list");
    expect(error?.statusCode).toBe(409);
    expect(error?.data).toEqual({ code: "reservations_off" });
  });
});

describe("the mark for the app", () => {
  it("is in every answer with a customer's account, never a guest's", async () => {
    const device: Device = new Map();
    const { customer: registered } = await ask(
      device,
      "register",
      details("a"),
    );
    expect(registered).toMatchObject({ hasReservations: true });
    expect((await ask(device, "account")).customer).toMatchObject({
      hasReservations: true,
    });
    const { email, password } = details("a");
    expect(await ask(new Map(), "login", { email, password })).toMatchObject({
      hasReservations: true,
    });
    const guest: Device = new Map();
    expect((await ask(guest, "account")).customer).toBeNull();
    const { password: _, ...asGuest } = details("gast");
    await ask(guest, "guest", asGuest);
    const { customer: theGuest } = await ask(guest, "account");
    expect(theGuest).toMatchObject({ guest: true });
    expect(theGuest).not.toHaveProperty("hasReservations");
  });

  it("is missing with the switch off, and so is everything else", async () => {
    const ada = await customer("ada");
    await request(ada);
    const [{ id } = { id: "" }] = await list(ada);
    feature = {};
    expect((await ask(ada, "account")).customer).not.toHaveProperty(
      "hasReservations",
    );
    const asked = vi.spyOn(backend.reservations, "listReservations");
    for (const route of ["list", "one", "cancel"] as const) {
      expect((await ask(ada, route, {}, { id })).error?.statusCode).toBe(404);
    }
    expect(asked).not.toHaveBeenCalled();
    const sent = vi.spyOn(backend.reservations, "request");
    await request(ada);
    expect(sent.mock.calls[0]![2]).toBeUndefined();
    feature = { accountReservations: true };
    expect(await list(ada)).toHaveLength(1);
  });
});

describe("what this device keeps, after a cancel in the account", () => {
  const cancelFirst = async (device: Device) => {
    const [{ id } = { id: "" }] = await list(device);
    return ask<{ told: string[]; state: string }>(device, "cancel", {}, { id });
  };

  it("is not announced any more, and its page still opens", async () => {
    const ada = await customer("ada");
    const { kept } = await request(ada);
    await request(ada, "17:00").then(() => {});
    expect(await bar(ada)).toEqual(["requested 17:00", "requested 19:00"]);
    // the first of the account's list is the one at 17:00
    const second = await cancelFirst(ada);
    expect(second).toMatchObject({ state: "cancelled" });
    expect(second.told).toHaveLength(1);
    expect(await bar(ada)).toEqual(["requested 19:00"]);
    expect((await cancelFirst(ada)).told).toEqual([kept]);
    expect(await bar(ada)).toEqual([]);
    expect(await ask(ada, "status", { kept })).toMatchObject({
      state: "cancelled",
    });
  });

  it("asks nobody when it keeps none", async () => {
    await request(await customer("ada"));
    const laptop = await customer("ada");
    const asked = vi.spyOn(backend.reservations, "getReservation");
    expect(await cancelFirst(laptop)).toMatchObject({ told: [] });
    expect(asked).not.toHaveBeenCalled();
  });

  it("is told once where it was cancelled from elsewhere", async () => {
    const phone = await customer("ada");
    await request(phone);
    await cancelFirst(await customer("ada"));
    expect(await bar(phone)).toEqual(["requested 19:00"]);
    await ask(phone, "kept");
    expect(await bar(phone)).toEqual(["cancelled 19:00"]);
  });

  const codesTellNothing = () =>
    vi.spyOn(backend.reservations, "accountIdOf").mockReturnValue(null);

  it("needs no answer when its code tells which one it is", async () => {
    const ada = await customer("ada");
    const other = await request(ada, "17:00");
    await request(ada);
    desk.answer(other.code, "declined");
    const asked = vi.spyOn(backend.reservations, "getReservation");
    expect((await cancelFirst(ada)).told).toHaveLength(1);
    expect(asked).not.toHaveBeenCalled();
    expect(await bar(ada)).toEqual(["requested 17:00"]);
  });

  it("is one at the most, also of two that are alike", async () => {
    codesTellNothing();
    const ada = await customer("ada");
    const other = await request(ada);
    await request(ada);
    desk.answer(other.code, "cancelled");
    expect((await cancelFirst(ada)).told).toHaveLength(1);
    expect(await bar(ada)).toEqual(["cancelled 19:00"]);
  });

  it("stays when nobody answers about it", async () => {
    codesTellNothing();
    const ada = await customer("ada");
    await request(ada);
    vi.spyOn(backend.reservations, "getReservation").mockRejectedValue(
      new Error("lost"),
    );
    expect(await cancelFirst(ada)).toMatchObject({
      state: "cancelled",
      told: [],
    });
    expect(await bar(ada)).toEqual(["requested 19:00"]);
  });

  it("still tells the end of another table", async () => {
    codesTellNothing();
    const ada = await customer("ada");
    await request(ada, "17:00");
    const { code } = await request(ada, "19:00");
    desk.answer(code, "declined");
    expect((await cancelFirst(ada)).told).toHaveLength(1);
    expect(await bar(ada)).toEqual(["declined 19:00"]);
  });

  it("stays when the cancel is refused", async () => {
    const ada = await customer("ada");
    const { code } = await request(ada);
    desk.answer(code, "confirmed");
    vi.setSystemTime(Date.parse("2027-01-08T19:30:00+01:00"));
    const { error } = await cancelFirst(ada);
    expect(error?.statusCode).toBe(409);
    expect(error?.data).toMatchObject({
      code: "reservation_not_cancellable",
      details: { reservation: { state: "confirmed" } },
    });
    expect(await bar(ada)).toEqual(["requested 19:00"]);
  });
});
