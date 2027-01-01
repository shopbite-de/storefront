import { describe, expect, it } from "vitest";
import {
  isDomainError,
  type DomainError,
  type Reservation,
  type TableRequest,
} from "../../shared/domain";
import type { BackendSession } from "../../server/ports";
import type {
  ReservationFixture,
  ReservationScenario,
} from "./reservation.contract";

/**
 * The reservations in a customer's account (#746):
 *
 * | the request is sent      | then                                        |
 * | ------------------------ | ------------------------------------------- |
 * | logged in                | in the account, and behind its link         |
 * | without a session, as a guest, with a login that has ended | its link only |
 * | again after a login      | as before: its link only                    |
 *
 * | who asks                 | list            | one, cancel               |
 * | ------------------------ | --------------- | ------------------------- |
 * | its customer             | has it          | it                        |
 * | another customer         | has it not      | `not_found`, as unknown   |
 * | nobody, guest, ended     | `unauthenticated` | `unauthenticated`       |
 * | requests are off         | has it          | it                        |
 * | reservations are off     | `reservations_off` | `reservations_off`     |
 * | backend without accounts | `reservations_off` | no answer              |
 */
const SENDER = { forwardedFor: "203.0.113.7" };
const REQUEST: TableRequest = {
  attemptId: "Zk3f0aQ9_sX-81mPq7TrVb",
  people: 2,
  startsAt: "2027-01-08T19:00:00+01:00",
  roomId: null,
  name: "Erika Muster",
  phone: "0123 456789",
  note: null,
};
const at = (startsAt: string): TableRequest => ({
  ...REQUEST,
  attemptId: `attempt-at-${startsAt.replace(/\D/g, "")}`,
  startsAt: `2027-01-${startsAt}:00+01:00`,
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

export function runAccountReservationContract(
  fixtures: readonly ReservationFixture[],
): void {
  for (const fixture of fixtures) {
    const given = (scenario: Partial<ReservationScenario> = {}) => {
      const made = fixture.create({
        offer: { largestGroup: 6, daysAhead: 60 },
        tables: [2, 2],
        ...scenario,
      });
      return { ...made, port: made.backend.reservations };
    };
    /** Guests at home at different addresses: no limit here. */
    let guests = 0;
    const sender = () => ({ forwardedFor: `198.51.100.${++guests % 250}` });

    describe(`reservations in the account [${fixture.adapter}]`, () => {
      it("has a request that was sent while logged in, without its secret", async () => {
        const { port, customer } = given();
        const ada = await customer("ada");
        const { code, ...made } = await port.request(REQUEST, SENDER, ada);
        const page = await port.listReservations(ada, 1, 20);
        expect(page).toEqual({
          total: 1,
          upcoming: 1,
          page: 1,
          limit: 20,
          reservations: [{ ...made, id: expect.any(String), isUpcoming: true }],
        });
        expect(JSON.stringify(page)).not.toContain(code);
        expect(JSON.stringify(page)).not.toMatch(/Erika|456789/);
        const [entry] = page.reservations;
        expect(await port.getAccountReservation(ada, entry!.id)).toEqual(entry);
        // the link goes on working
        expect((await port.getReservation(code, SENDER)).state).toBe(
          "requested",
        );
      });

      it("is the same on every device of the customer", async () => {
        const { port, customer } = given();
        await port.request(REQUEST, SENDER, await customer("ada"));
        const phone = await customer("ada");
        expect((await port.listReservations(phone, 1, 20)).total).toBe(1);
      });

      it.each(["nobody", "a guest", "an ended login"] as const)(
        "takes the request of %s without an account",
        async (who) => {
          const { port, customer, visitor } = given();
          const session: BackendSession = visitor(
            who === "nobody" ? undefined : who,
          );
          const made = await port.request(REQUEST, SENDER, session);
          expect(made.state).toBe("requested");
          // and it is nobody's after a login
          const ada = await customer("ada");
          await port.request(REQUEST, SENDER, ada);
          expect((await port.listReservations(ada, 1, 20)).total).toBe(0);
        },
      );

      it("never changes the session with a request", async () => {
        const { port, customer, visitor } = given();
        for (const session of [
          await customer("ada"),
          visitor(),
          visitor("an ended login"),
        ]) {
          const before = await session.read();
          await port.request(at("08T19:00"), SENDER, session);
          expect(await session.read()).toBe(before);
        }
      });

      it("lets another customer neither see nor cancel it", async () => {
        const { port, customer } = given();
        const ada = await customer("ada");
        const { code } = await port.request(REQUEST, SENDER, ada);
        const [{ id } = { id: "" }] = (await port.listReservations(ada, 1, 20))
          .reservations;
        const ben = await customer("ben");
        expect((await port.listReservations(ben, 1, 20)).total).toBe(0);
        const unknown = "f".repeat(32);
        for (const call of [
          port.getAccountReservation,
          port.cancelAccountReservation,
        ]) {
          const foreign = await refusal(() => call(ben, id));
          const none = await refusal(() => call(ben, unknown));
          const odd = await refusal(() => call(ben, "no/id"));
          expect(foreign.code).toBe("not_found");
          for (const other of [none, odd]) {
            expect([other.code, other.message, other.details]).toEqual([
              foreign.code,
              foreign.message,
              foreign.details,
            ]);
          }
        }
        expect((await port.getReservation(code, SENDER)).state).toBe(
          "requested",
        );
      });

      it.each([undefined, "a guest", "an ended login"] as const)(
        "shows nothing to %s",
        async (who) => {
          const { port, visitor } = given();
          for (const call of [
            () => port.listReservations(visitor(who), 1, 20),
            () => port.getAccountReservation(visitor(who), "f".repeat(32)),
            () => port.cancelAccountReservation(visitor(who), "f".repeat(32)),
          ]) {
            expect((await refusal(call)).code).toBe("unauthenticated");
          }
        },
      );

      it("has what is to come first, then the past, the nearest first", async () => {
        const { port, customer, answer, wait } = given();
        const ada = await customer("ada");
        const codes: Record<string, string> = {};
        for (const time of ["08T17:00", "12T19:00", "10T19:00", "09T19:00"]) {
          const { code } = await port.request(at(time), sender(), ada);
          codes[time] = code;
        }
        answer(codes["08T17:00"]!, "confirmed");
        answer(codes["10T19:00"]!, "declined");
        answer(codes["12T19:00"]!, "expired");
        answer(codes["09T19:00"]!, "confirmed");
        // the visit of the first evening is over
        wait(6 * 60);
        const seen = async (page: number, limit: number) => {
          const answered = await port.listReservations(ada, page, limit);
          expect(answered).toMatchObject({ total: 4, upcoming: 2, page });
          return answered.reservations.map(
            ({ startsAt, state, isUpcoming, tables }) => [
              startsAt.slice(8, 16),
              state,
              isUpcoming,
              tables.length,
            ],
          );
        };
        const all = [
          ["09T19:00", "confirmed", true, 1],
          ["12T19:00", "expired", true, 0],
          ["10T19:00", "declined", false, 0],
          ["08T17:00", "over", false, 0],
        ];
        expect(await seen(1, 20)).toEqual(all);
        expect(await seen(1, 3)).toEqual(all.slice(0, 3));
        expect(await seen(2, 3)).toEqual(all.slice(3));
        expect(await seen(3, 3)).toEqual([]);
      });

      it("cancels by the same rules as the link, and both see it", async () => {
        const { port, customer, answer, wait } = given();
        const ada = await customer("ada");
        const first = await port.request(REQUEST, SENDER, ada);
        const second = await port.request(at("08T17:00"), SENDER, ada);
        answer(second.code, "confirmed");
        const ids = (await port.listReservations(ada, 1, 20)).reservations.map(
          ({ id }) => id,
        );
        for (let time = 0; time < 2; time++) {
          expect(
            await port.cancelAccountReservation(ada, ids[1]!),
          ).toMatchObject({
            id: ids[1],
            state: "cancelled",
            canCancel: false,
            isUpcoming: false,
          });
        }
        expect((await port.getReservation(first.code, SENDER)).state).toBe(
          "cancelled",
        );
        wait(4 * 60);
        const late = await refusal(() =>
          port.cancelAccountReservation(ada, ids[0]!),
        );
        expect(late.code).toBe("reservation_not_cancellable");
        expect(late.details.reservation as Reservation).toMatchObject({
          state: "confirmed",
          canCancel: false,
        });
      });

      it("has the end that came through the link", async () => {
        const { port, customer } = given();
        const ada = await customer("ada");
        const { code } = await port.request(REQUEST, SENDER, ada);
        await port.cancel(code, SENDER);
        expect(await port.listReservations(ada, 1, 20)).toMatchObject({
          upcoming: 0,
          reservations: [{ state: "cancelled", isUpcoming: false }],
        });
      });

      it("goes on when the restaurant takes no more requests", async () => {
        const { port, customer, switchOff } = given();
        const ada = await customer("ada");
        await port.request(REQUEST, SENDER, ada);
        switchOff();
        const { reservations, upcoming } = await port.listReservations(
          ada,
          1,
          20,
        );
        expect(upcoming).toBe(1);
        expect(
          await port.cancelAccountReservation(ada, reservations[0]!.id),
        ).toMatchObject({ state: "cancelled" });
      });

      it("is off with the restaurant's reservations", async () => {
        const { port, customer, closeBook } = given();
        const ada = await customer("ada");
        await port.request(REQUEST, SENDER, ada);
        const [entry] = (await port.listReservations(ada, 1, 20)).reservations;
        closeBook();
        for (const call of [
          () => port.listReservations(ada, 1, 20),
          () => port.getAccountReservation(ada, entry!.id),
          () => port.cancelAccountReservation(ada, entry!.id),
        ]) {
          expect((await refusal(call)).code).toBe("reservations_off");
        }
      });

      it("has no list with a backend that knows no accounts, but takes the request", async () => {
        const { port, customer, forgetAccounts } = given();
        const ada = await customer("ada");
        forgetAccounts();
        expect((await port.request(REQUEST, SENDER, ada)).state).toBe(
          "requested",
        );
        expect(
          (await refusal(() => port.listReservations(ada, 1, 20))).code,
        ).toBe("reservations_off");
        // no news about one that was there before
        for (const call of [
          port.getAccountReservation,
          port.cancelAccountReservation,
        ]) {
          expect((await refusal(() => call(ada, "f".repeat(32)))).code).toBe(
            "backend_unavailable",
          );
        }
      });

      it("leaves the reservation when the account is deleted", async () => {
        const { port, backend, customer } = given();
        const ada = await customer("ada");
        const { code } = await port.request(REQUEST, SENDER, ada);
        await backend.customer.deleteAccount(ada);
        expect((await port.getReservation(code, SENDER)).state).toBe(
          "requested",
        );
        expect(
          (await port.listReservations(await customer("ada"), 1, 20)).total,
        ).toBe(0);
      });

      it("answers values a caller cannot change", async () => {
        const { port, customer } = given();
        const ada = await customer("ada");
        await port.request(REQUEST, SENDER, ada);
        const page = await port.listReservations(ada, 1, 20);
        for (const value of [page, page.reservations, page.reservations[0]]) {
          expect(Object.isFrozen(value)).toBe(true);
        }
      });
    });
  }
}
