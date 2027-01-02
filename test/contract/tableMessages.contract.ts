import { describe, expect, it } from "vitest";
import {
  isDomainError,
  type DomainError,
  type MessageDevice,
  type TableRequest,
} from "../../shared/domain";
import type { ReservationKey } from "../../server/ports";
import type {
  ReservationFixture,
  ReservationScenario,
} from "./reservation.contract";

/**
 * Messages to a device about a table (#748), behind its link and in the
 * account of its customer:
 *
 * | the restaurant        | the configuration has | every method answers        |
 * | --------------------- | --------------------- | --------------------------- |
 * | sends messages        | its key               | how the table stands now    |
 * | sends none            | nothing               | `messages_off`              |
 * | has no reservations   | nothing               | `reservations_off`          |
 *
 * | start                 | then                                            |
 * | --------------------- | ----------------------------------------------- |
 * | a device, once more   | on, there once                                  |
 * | with a key of before  | `messages_key_changed` with the one of now      |
 * | the table is over     | `reservation_not_cancellable` with how it stands |
 * | a sixth device        | on, the first one is off                        |
 * | the eleventh from one address in ten minutes | `rate_limited`           |
 *
 * | who asks              | then                                            |
 * | --------------------- | ----------------------------------------------- |
 * | another code          | `not_found`                                     |
 * | another customer      | `not_found`, as for an unknown id               |
 * | nobody                | `unauthenticated`                               |
 */
const KEY = "B".repeat(87);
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
const device = (name: string): MessageDevice => ({
  endpoint: `https://push.example.com/${name}`,
  p256dh: "B".repeat(87),
  auth: "a".repeat(22),
  key: KEY,
  language: "de",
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

export function runTableMessagesContract(
  fixtures: readonly ReservationFixture[],
): void {
  for (const fixture of fixtures) {
    for (const way of ["link", "account"] as const) {
      const given = async (scenario: Partial<ReservationScenario> = {}) => {
        const made = fixture.create({
          offer: { largestGroup: 6, daysAhead: 60 },
          tables: [2],
          messageKey: KEY,
          ...scenario,
        });
        const port = made.backend.reservations;
        const session = await made.customer("ada");
        const { code } = await port.request(REQUEST, SENDER, session);
        const { reservations } = await port.listReservations(session, 1, 5);
        const table: ReservationKey =
          way === "link"
            ? { code, sender: SENDER }
            : { id: reservations[0]!.id, session };
        return { ...made, port, code, table };
      };

      describe(`messages by ${way} [${fixture.adapter}]`, () => {
        it("go to a device from start to stop", async () => {
          const { port, table, devices } = await given();
          const { endpoint } = device("phone");
          const before = await port.findMessages(table, endpoint);
          expect(before).toMatchObject({
            isOn: false,
            reservation: { state: "requested", people: 2 },
          });
          const on = await port.startMessages(table, device("phone"));
          expect(on).toEqual({ ...before, isOn: true });
          await port.startMessages(table, device("phone"));
          expect(devices()).toEqual([device("phone")]);
          expect(await port.findMessages(table, endpoint)).toEqual(on);
          const laptop = device("laptop").endpoint;
          expect((await port.findMessages(table, laptop)).isOn).toBe(false);
          expect(await port.stopMessages(table, endpoint)).toEqual(before);
          expect((await port.stopMessages(table, endpoint)).isOn).toBe(false);
          expect(devices()).toEqual([]);
        });

        it("have a name for the table that opens nothing", async () => {
          const { port, table, code } = await given();
          const { reference } = await port.startMessages(table, device("a"));
          expect(reference).not.toContain(code);
          expect(
            (
              await refusal(() =>
                port.findMessages(
                  { code: reference, sender: SENDER },
                  device("a").endpoint,
                ),
              )
            ).code,
          ).toBe("not_found");
        });

        it("need the restaurant's key of now", async () => {
          const { port, table, sendWith, devices } = await given();
          sendWith("C".repeat(87));
          const error = await refusal(() =>
            port.startMessages(table, device("phone")),
          );
          expect(error.code).toBe("messages_key_changed");
          expect(error.details).toEqual({ key: "C".repeat(87) });
          expect(devices()).toEqual([]);
        });

        it("are in the configuration while it sends any", async () => {
          const none = await given({ messageKey: undefined });
          expect(await none.backend.shop.getConfig()).not.toHaveProperty(
            "tableMessages",
          );
        });

        it("are refused while it sends none, and once it has no tables", async () => {
          const { port, table, sendWith, closeBook, backend } = await given();
          expect((await backend.shop.getConfig()).tableMessages).toEqual({
            key: KEY,
          });
          sendWith(null);
          const calls = [
            () => port.findMessages(table, device("a").endpoint),
            () => port.startMessages(table, device("a")),
            () => port.stopMessages(table, device("a").endpoint),
          ];
          for (const call of calls) {
            expect((await refusal(call)).code).toBe("messages_off");
          }
          sendWith(KEY);
          closeBook();
          for (const call of calls) {
            expect((await refusal(call)).code).toBe("reservations_off");
          }
        });

        it("start only while there is something to say, and stop always", async () => {
          const { port, table, answer, code } = await given();
          await port.startMessages(table, device("phone"));
          answer(code, "declined");
          const error = await refusal(() =>
            port.startMessages(table, device("laptop")),
          );
          expect(error.code).toBe("reservation_not_cancellable");
          expect(error.details.reservation).toMatchObject({
            state: "declined",
          });
          expect(
            await port.stopMessages(table, device("phone").endpoint),
          ).toMatchObject({ isOn: false, reservation: { state: "declined" } });
        });

        it("go to five devices, the newest", async () => {
          const { port, table, devices } = await given();
          for (const name of ["a", "b", "c", "d", "e", "f"]) {
            await port.startMessages(table, device(name));
          }
          expect(devices().map(({ endpoint }) => endpoint.at(-1))).toEqual([
            "b",
            "c",
            "d",
            "e",
            "f",
          ]);
        });
      });
    }

    describe(`messages of others [${fixture.adapter}]`, () => {
      const given = () =>
        fixture.create({
          offer: { largestGroup: 6, daysAhead: 60 },
          tables: [2],
          messageKey: KEY,
        });

      it("are not found, as for an unknown table", async () => {
        const { backend, customer, visitor } = given();
        const port = backend.reservations;
        const ada = await customer("ada");
        await port.request(REQUEST, SENDER, ada);
        const { reservations } = await port.listReservations(ada, 1, 5);
        const { id } = reservations[0]!;
        const bob = await customer("bob");
        const errors = await Promise.all(
          [id, "0".repeat(32)].map((of) =>
            refusal(() =>
              port.startMessages({ id: of, session: bob }, device("phone")),
            ),
          ),
        );
        expect(errors.map(({ code, message }) => [code, message])).toEqual([
          ["not_found", errors[0]!.message],
          ["not_found", errors[0]!.message],
        ]);
        expect(
          (
            await refusal(() =>
              port.findMessages({ id, session: visitor() }, "https://a.b/c"),
            )
          ).code,
        ).toBe("unauthenticated");
      });

      it("are limited by address", async () => {
        const { backend } = given();
        const port = backend.reservations;
        const { code } = await port.request(REQUEST, SENDER);
        const start = (number: number, forwardedFor: string) =>
          port.startMessages(
            { code, sender: { forwardedFor } },
            device(`device-${number}`),
          );
        for (let number = 0; number < 10; number++) {
          await start(number, "203.0.113.7");
        }
        const error = await refusal(() => start(10, "203.0.113.7"));
        expect(error.code).toBe("rate_limited");
        expect(error.details.retryAfterSeconds).toBeGreaterThan(0);
        expect((await start(11, "198.51.100.1")).isOn).toBe(true);
      });
    });
  }
}
