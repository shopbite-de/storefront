import { describe, expect, it } from "vitest";
import {
  isDomainError,
  type DomainError,
  type MessageDevice,
  type Reservation,
  type ReservationOffer,
  type TableOptions,
  type TableRequest,
} from "../../shared/domain";
import type { Backend, BackendSession } from "../../server/ports";

/** A restaurant open 12:00 to 22:00 every day, in domain terms. */
export type ReservationScenario = Readonly<{
  /** Missing: guests cannot ask online. */
  offer?: ReservationOffer;
  /** Seats of its tables, all in the room "Terrasse". */
  tables: readonly number[];
  /** Open 17:00 to 01:30 instead. */
  isOpenLate?: boolean;
  /** Days it is closed. */
  holidays?: readonly string[];
  /** The key it sends messages with (#748); missing: it sends none. */
  messageKey?: string;
}>;

export type ReservationFixture = Readonly<{
  adapter: string;
  /** Its clock says `NOW`. */
  create: (scenario: ReservationScenario) => {
    backend: Backend;
    answer: (code: string, state: "confirmed" | "declined" | "expired") => void;
    /** Lets so many minutes pass. */
    wait: (minutes: number) => void;
    /** The restaurant switches the online requests off. */
    switchOff: () => void;
    /** It has no reservations at all any more. */
    closeBook: () => void;
    /** The backend keeps no reservations in accounts. */
    forgetAccounts: () => void;
    /** A new device of this customer, logged in. */
    customer: (name: string) => Promise<BackendSession>;
    /** A session without an account. */
    visitor: (who?: "a guest" | "an ended login") => BackendSession;
    received: () => readonly TableRequest[];
    /** It sends messages with this key from now on, or none. */
    sendWith: (key: string | null) => void;
    /** Where its messages about the newest request go. */
    devices: () => readonly MessageDevice[];
  };
}>;

/** Friday 14:00 in Berlin, the night the clocks go forward is far away. */
export const NOW = Date.parse("2027-01-08T14:00:00+01:00");

const OFFER: ReservationOffer = { largestGroup: 6, daysAhead: 60 };
const VISITOR = { forwardedFor: "203.0.113.7" };
const NEIGHBOUR = { forwardedFor: "198.51.100.23" };
const EVENING = { people: 2, day: "2027-01-08", time: "19:00" } as const;
const REQUEST: TableRequest = {
  attemptId: "Zk3f0aQ9_sX-81mPq7TrVb",
  people: 2,
  startsAt: "2027-01-08T19:00:00+01:00",
  roomId: null,
  name: "Erika Muster",
  phone: "0123 456789",
  note: "Fensterplatz",
};
const again = (attempt: number): TableRequest => ({
  ...REQUEST,
  attemptId: `another-attempt-000000${attempt}`,
  phone: `0123 45678${attempt}`,
});

async function refusal(call: () => Promise<unknown>): Promise<DomainError> {
  try {
    await call();
  } catch (error) {
    if (isDomainError(error)) return error;
    throw error;
  }
  throw new Error("expected the call to fail");
}
const times = ({ options }: TableOptions) =>
  options.map(({ startsAt }) => startsAt.slice(0, 16));

export function runReservationContract(
  fixtures: readonly ReservationFixture[],
): void {
  for (const fixture of fixtures) {
    const given = (scenario: Partial<ReservationScenario> = {}) =>
      fixture.create({ offer: OFFER, tables: [2], ...scenario });

    describe(`reservation contract [${fixture.adapter}]`, () => {
      it("says in the shop's configuration what guests can ask for", async () => {
        expect((await given().backend.shop.getConfig()).reservations).toEqual(
          OFFER,
        );
        expect(
          await given({ offer: undefined }).backend.shop.getConfig(),
        ).not.toHaveProperty("reservations");
      });

      it("offers the wished time alone when it is free", async () => {
        const { reservations } = given().backend;
        expect(await reservations.findTables(EVENING, VISITOR)).toEqual({
          timeZone: "Europe/Berlin",
          people: 2,
          wished: "free",
          options: [
            {
              day: "2027-01-08",
              startsAt: "2027-01-08T19:00:00+01:00",
              endsAt: "2027-01-08T21:00:00+01:00",
              room: { id: expect.any(String), name: "Terrasse" },
              table: { name: "1" },
            },
          ],
          reason: null,
        });
      });

      it("offers at most four times near a taken one", async () => {
        const { reservations } = given().backend;
        await reservations.request(
          { ...REQUEST, startsAt: "2027-01-08T16:00:00+01:00" },
          VISITOR,
        );
        const answer = await reservations.findTables(
          { ...EVENING, time: "17:00" },
          VISITOR,
        );
        expect(answer).toMatchObject({ wished: "taken", reason: null });
        expect(times(answer)).toEqual([
          "2027-01-08T18:00",
          "2027-01-08T18:30",
          "2027-01-08T19:00",
        ]);
      });

      it("takes a time after midnight for the night that follows", async () => {
        const { reservations } = given({ isOpenLate: true }).backend;
        const wish = { ...EVENING, day: "2027-01-09" };
        const free = await reservations.findTables(
          { ...wish, time: "00:30" },
          VISITOR,
        );
        expect(free).toMatchObject({
          wished: "free",
          options: [
            { day: "2027-01-09", startsAt: "2027-01-10T00:30:00+01:00" },
          ],
        });
        const late = await reservations.findTables(
          { ...wish, time: "01:00" },
          VISITOR,
        );
        expect(late.wished).toBe("closed");
        expect(times(late)).toContain("2027-01-10T00:30");
      });

      it.each([
        ["too_soon", { ...EVENING, time: "14:30" }],
        ["too_far", { ...EVENING, day: "2027-04-01" }],
        ["holiday", { ...EVENING, day: "2027-01-10" }],
        ["closed", { ...EVENING, time: "23:00" }],
        ["between", { ...EVENING, time: "19:05" }],
      ] as const)("says that the wished time is %s", async (wished, wish) => {
        const { reservations } = given({ holidays: ["2027-01-10"] }).backend;
        expect(await reservations.findTables(wish, VISITOR)).toMatchObject({
          wished,
        });
      });

      it("has nothing for a group that is too large", async () => {
        const { reservations } = given().backend;
        expect(
          await reservations.findTables({ ...EVENING, people: 7 }, VISITOR),
        ).toMatchObject({
          wished: null,
          options: [],
          reason: "group_too_large",
        });
      });

      it("takes a request, which is not a reservation yet", async () => {
        const { backend, received } = given();
        const answer = await backend.reservations.request(REQUEST, VISITOR);
        expect(answer).toEqual({
          code: expect.stringMatching(/^[\w-]{20,100}$/),
          state: "requested",
          timeZone: "Europe/Berlin",
          day: "2027-01-08",
          startsAt: "2027-01-08T19:00:00+01:00",
          endsAt: "2027-01-08T21:00:00+01:00",
          people: 2,
          tables: [{ name: "1", room: "Terrasse" }],
          answerBy: "2027-01-08T16:00:00+01:00",
          canCancel: true,
        });
        expect(received()).toEqual([REQUEST]);
      });

      it("counts the same attempt once and answers how it stands", async () => {
        const { backend, answer, received } = given();
        const first = await backend.reservations.request(REQUEST, VISITOR);
        answer(first.code, "confirmed");
        const second = await backend.reservations.request(REQUEST, VISITOR);
        expect(second.code).toBe(first.code);
        expect(second.state).toBe("confirmed");
        expect(received()).toHaveLength(1);
      });

      it("gives the last table to one of two who ask at the same moment", async () => {
        const { backend, received } = given();
        const answers = await Promise.allSettled([
          backend.reservations.request(REQUEST, VISITOR),
          backend.reservations.request(again(1), NEIGHBOUR),
        ]);
        const refused = answers.flatMap((answer) =>
          answer.status === "rejected" ? [answer.reason as DomainError] : [],
        );
        expect(received()).toHaveLength(1);
        expect(refused.map(({ code }) => code)).toEqual([
          "reservation_not_available",
        ]);
        const { options } = refused[0]!.details as { options: TableOptions };
        expect(options.wished).toBe("taken");
        expect(times(options)).toEqual([
          "2027-01-08T17:00",
          "2027-01-08T21:00",
        ]);
      });

      it("limits the requests of an address, not of another one", async () => {
        const { backend } = given({ tables: [2, 2, 2, 2, 2] });
        for (const attempt of [1, 2, 3]) {
          await backend.reservations.request(again(attempt), VISITOR);
        }
        const limited = await refusal(() =>
          backend.reservations.request(again(4), VISITOR),
        );
        expect(limited.code).toBe("rate_limited");
        expect(limited.details.retryAfterSeconds).toBeGreaterThan(0);
        await backend.reservations.request(again(5), NEIGHBOUR);
      });

      it("shows what the restaurant answered", async () => {
        const { backend, answer } = given({ tables: [2, 2, 2] });
        for (const [index, state] of (
          ["confirmed", "declined", "expired"] as const
        ).entries()) {
          const { code } = await backend.reservations.request(
            again(index),
            VISITOR,
          );
          answer(code, state);
          expect(
            await backend.reservations.getReservation(code, VISITOR),
          ).toMatchObject({
            state,
            answerBy: null,
            canCancel: state !== "declined",
            tables: state === "confirmed" ? [{ room: "Terrasse" }] : [],
          });
        }
      });

      it("is over once the visit is", async () => {
        const { backend, answer, wait } = given();
        const { code } = await backend.reservations.request(REQUEST, VISITOR);
        answer(code, "confirmed");
        wait(8 * 60);
        expect(
          await backend.reservations.getReservation(code, VISITOR),
        ).toMatchObject({ state: "over", canCancel: false });
      });

      it("cancels once and stays cancelled", async () => {
        const { backend } = given();
        const { code } = await backend.reservations.request(REQUEST, VISITOR);
        for (let time = 0; time < 2; time++) {
          expect(
            await backend.reservations.cancel(code, VISITOR),
          ).toMatchObject({ state: "cancelled", canCancel: false });
        }
        // the table is free again
        expect(
          await backend.reservations.findTables(EVENING, VISITOR),
        ).toMatchObject({ wished: "free" });
      });

      it("cancels nothing once the visit has begun", async () => {
        const { backend, answer, wait } = given();
        const { code } = await backend.reservations.request(REQUEST, VISITOR);
        answer(code, "confirmed");
        wait(5 * 60);
        const refused = await refusal(() =>
          backend.reservations.cancel(code, VISITOR),
        );
        expect(refused.code).toBe("reservation_not_cancellable");
        expect(refused.details.reservation as Reservation).toMatchObject({
          state: "confirmed",
          canCancel: false,
        });
      });

      it("knows no reservation of another code", async () => {
        const { reservations } = given().backend;
        const code = "no-such-code-0000000000";
        for (const call of [
          () => reservations.getReservation(code, VISITOR),
          () => reservations.cancel(code, VISITOR),
        ]) {
          const refused = await refusal(call);
          expect(refused.code).toBe("not_found");
          expect(
            JSON.stringify([refused.message, refused.details]),
          ).not.toContain(code);
        }
      });

      it("takes no request once it is switched off", async () => {
        const { backend, switchOff } = given();
        switchOff();
        for (const call of [
          () => backend.reservations.findTables(EVENING, VISITOR),
          () => backend.reservations.request(REQUEST, VISITOR),
        ]) {
          expect((await refusal(call)).code).toBe("reservations_off");
        }
      });

      it("goes on answering for the requests it has, also one sent again", async () => {
        const { backend, switchOff } = given();
        const { reservations } = backend;
        const { code } = await reservations.request(REQUEST, VISITOR);
        switchOff();
        expect((await reservations.getReservation(code, VISITOR)).state).toBe(
          "requested",
        );
        expect((await reservations.request(REQUEST, VISITOR)).code).toBe(code);
        expect((await reservations.cancel(code, VISITOR)).state).toBe(
          "cancelled",
        );
      });

      it("answers values a caller cannot change", async () => {
        const { reservations } = given().backend;
        const options = await reservations.findTables(EVENING, VISITOR);
        const answer = await reservations.request(REQUEST, VISITOR);
        for (const value of [options, options.options, answer, answer.tables]) {
          expect(Object.isFrozen(value)).toBe(true);
        }
      });
    });
  }
}
