import { describe, expect, it, vi } from "vitest";
import {
  createShopwareBackend,
  type StoreApi,
} from "../../../server/adapters/shopware";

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
