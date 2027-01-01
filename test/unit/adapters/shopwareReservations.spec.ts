import { describe, expect, it, vi } from "vitest";
import {
  createShopwareBackend,
  type StoreApi,
  type VisitorStoreApi,
} from "../../../server/adapters/shopware";

import { testSession } from "../../contract/cart.contract";

const SENDER = { forwardedFor: "203.0.113.7, 10.0.0.5" };
const CODE = "a-code-of-forty-three-characters-0123456789";
const RESERVATION = {
  code: CODE,
  state: "requested",
  timeZone: "Europe/Berlin",
  day: "2027-01-08",
  startsAt: "2027-01-08T19:00:00+01:00",
  endsAt: "2027-01-08T21:00:00+01:00",
  people: 2,
  tables: [{ name: "4", roomName: "Terrasse" }],
  holdUntil: "2027-01-08T19:00:00+01:00",
  canCancel: true,
};

/** What the contract cannot express: the header Shopware limits a guest by. */
function setup() {
  const post = vi.fn(async (path: string) =>
    path.endsWith("/options")
      ? {
          timeZone: "Europe/Berlin",
          people: 2,
          wished: "taken",
          options: [],
          reason: "nothingFree",
        }
      : RESERVATION,
  );
  const storeApi: StoreApi = {
    get: () => Promise.reject(new Error("no GET")),
    post: post as unknown as StoreApi["post"],
  };
  const { reservations } = createShopwareBackend({
    storeApi,
    storeUrl: "https://shop.example.com",
    timeZone: "Europe/Berlin",
    log: () => {},
  });
  return { reservations, post };
}

const REQUEST = {
  attemptId: "attempt-attempt-attempt",
  people: 2,
  startsAt: RESERVATION.startsAt,
  roomId: null,
  name: "Erika Muster",
  phone: "030 1234567",
  note: null,
};
const failed = (statusCode: number, code: string) =>
  Object.assign(new Error(code), {
    statusCode,
    data: { errors: [{ code }] },
  });

/** A visitor with this token; `answer` is Shopware for each request. */
function withVisitor(
  answer: VisitorStoreApi["send"],
  token?: string,
  log: (message: string, details: unknown) => void = () => {},
) {
  const send = vi.fn(answer);
  const { reservations } = createShopwareBackend({
    storeApi: {
      get: () => Promise.reject(new Error("no GET")),
      post: () => Promise.reject(new Error("no POST")),
    },
    visitorApi: { send: send as unknown as VisitorStoreApi["send"] },
    storeUrl: "https://shop.example.com",
    timeZone: "Europe/Berlin",
    log,
  });
  const session = testSession(token);
  const sent = () =>
    send.mock.calls.map(([{ path, contextToken }]) => [path, contextToken]);
  return { reservations, session, sent, send };
}

describe("a customer's reservations at Shopware (#746)", () => {
  const answering =
    (data: unknown, contextToken: string | null = "theirs") =>
    async <T>() => ({ data: data as T, contextToken });

  it("sends the request once, with the login, and names the guest's address", async () => {
    const { reservations, session, sent, send } = withVisitor(
      answering(RESERVATION),
      "theirs",
    );
    await reservations.request(REQUEST, SENDER, session);
    expect(sent()).toEqual([["/shopbite/reservation", "theirs"]]);
    expect(send.mock.calls[0]![0]).toMatchObject(SENDER);
    expect(send.mock.calls[0]![0].body).not.toHaveProperty("customer");
  });

  // Shopware forgets a login and answers another token: the next request of
  // the visitor ends it, this one must leave the cookie alone
  it("takes no new token from the answer to a request", async () => {
    const { reservations, session, sent } = withVisitor(
      answering(RESERVATION, "another"),
      "forgotten",
    );
    await reservations.request(REQUEST, SENDER, session);
    expect(session.state()).toBe("forgotten");
    expect(sent()).toHaveLength(1);
  });

  it.each([401, 403])(
    "sends it without the login when that is refused with %i",
    async (status) => {
      const { reservations, session, sent } = withVisitor(
        async <T>({ contextToken }: { contextToken?: string }) => {
          if (contextToken) throw failed(status, "CUSTOMER");
          return { data: RESERVATION as T, contextToken: "new" };
        },
        "ended",
      );
      const made = await reservations.request(REQUEST, SENDER, session);
      expect(made.code).toBe(CODE);
      expect(sent().map(([, token]) => token)).toEqual(["ended", undefined]);
      expect(session.state()).toBe("ended");
    },
  );

  it("does not send it again after any other failure", async () => {
    const { reservations, session, sent } = withVisitor(async () => {
      throw failed(503, "SHOPBITE__RESERVATION_BUSY");
    }, "theirs");
    await expect(
      reservations.request(REQUEST, SENDER, session),
    ).rejects.toMatchObject({ code: "backend_unavailable" });
    expect(sent()).toHaveLength(1);
  });

  it("sends no token for a guest without one", async () => {
    const { reservations, session, sent } = withVisitor(answering(RESERVATION));
    await reservations.request(REQUEST, SENDER, session);
    expect(sent()).toEqual([["/shopbite/reservation", undefined]]);
  });

  it("asks nothing for an id that is none", async () => {
    const { reservations, session, send } = withVisitor(
      answering(RESERVATION),
      "theirs",
    );
    for (const id of ["", "../../account/customer", "A".repeat(32)]) {
      await expect(
        reservations.cancelAccountReservation(session, id),
      ).rejects.toMatchObject({ code: "not_found" });
    }
    expect(send).not.toHaveBeenCalled();
  });

  it("leaves out one in a state it does not know, and says so once", async () => {
    const one = (state: string, digit: string) => ({
      ...RESERVATION,
      state,
      id: digit.repeat(32),
    });
    const log = vi.fn();
    const answer = {
      total: 23,
      upcoming: 2,
      page: 1,
      limit: 20,
      reservations: [
        one("requested", "a"),
        one("noShow", "b"),
        one("noShow", "c"),
        one("cancelled", "d"),
      ],
    };
    const { reservations, session } = withVisitor(
      answering(answer),
      "theirs",
      log,
    );
    await reservations.listReservations(session, 1, 20);
    const page = await reservations.listReservations(session, 1, 20);
    expect(page.reservations.map(({ state }) => state)).toEqual([
      "requested",
      "cancelled",
    ]);
    expect(page).toMatchObject({ total: 23, upcoming: 2 });
    expect(log.mock.calls).toEqual([[expect.any(String), { state: "noShow" }]]);
  });

  it("reads the id in the plugin's codes", () => {
    const { reservations } = withVisitor(answering({}));
    const id = "0123456789abcdef0123456789abcdef";
    const code = Buffer.from(id + "f".repeat(32), "hex").toString("base64url");
    expect(reservations.accountIdOf(code)).toBe(id);
    for (const other of ["", "short"]) {
      expect(reservations.accountIdOf(other)).toBeNull();
    }
  });

  it.each([undefined, {}, { reservations: [{ state: "requested" }] }])(
    "takes %o for no answer",
    async (answer) => {
      const { reservations, session } = withVisitor(
        answering(answer),
        "theirs",
      );
      await expect(
        reservations.listReservations(session, 1, 20),
      ).rejects.toMatchObject({ code: "backend_unavailable" });
    },
  );
});

describe("reservations at Shopware (#714)", () => {
  it("names the guest's address in each of the four calls", async () => {
    const { reservations, post } = setup();
    await reservations.findTables(
      { people: 2, day: "2027-01-08", time: "19:00" },
      SENDER,
    );
    await reservations.request(
      {
        attemptId: "attempt-attempt-attempt",
        people: 2,
        startsAt: RESERVATION.startsAt,
        roomId: null,
        name: "Erika Muster",
        phone: "030 1234567",
        note: null,
      },
      SENDER,
    );
    await reservations.getReservation(CODE, SENDER);
    await reservations.cancel(CODE, SENDER);

    const calls = post.mock.calls as unknown as [string, object, object][];
    expect(calls.map(([path]) => path)).toEqual([
      "/shopbite/reservation/options",
      "/shopbite/reservation",
      "/shopbite/reservation/status",
      "/shopbite/reservation/cancel",
    ]);
    for (const [, , options] of calls) {
      expect(options).toMatchObject({
        headers: { "x-forwarded-for": SENDER.forwardedFor },
      });
    }
  });

  it("reads a hold time that ends with the start of the visit", async () => {
    const { reservations } = setup();
    expect(await reservations.getReservation(CODE, SENDER)).toMatchObject({
      startsAt: RESERVATION.startsAt,
      answerBy: RESERVATION.startsAt,
    });
  });
});
