import { describe, expect, it } from "vitest";
import { mountSuspended } from "@nuxt/test-utils/runtime";
import { addReservationMessages } from "../../i18n/runtime/reservation";
import ReservationStatus from "~/components/Reservation/Status.vue";
import type { Reservation } from "../../shared/domain";

addReservationMessages();

const reservation = (values: Partial<Reservation> = {}) =>
  ({
    state: "requested",
    timeZone: "Europe/Berlin",
    day: "2027-01-08",
    startsAt: "2027-01-08T19:00:00+01:00",
    endsAt: "2027-01-08T21:00:00+01:00",
    people: 1,
    tables: [
      { name: "4", room: "Terrasse" },
      { name: "5", room: "Terrasse" },
    ],
    answerBy: "2027-01-08T18:30:00+01:00",
    canCancel: true,
    ...values,
  }) as Reservation;
const shown = async (values?: Partial<Reservation>) => {
  const page = await mountSuspended(ReservationStatus, {
    props: { reservation: reservation(values) },
  });
  // without the hidden words that only keep the room
  page.element.querySelectorAll(".invisible").forEach((node) => node.remove());
  return page.element.textContent!.replace(/\s+/g, " ");
};

describe("a reservation on its page (#714)", () => {
  it("has day, time, people and tables, and until when the answer comes", async () => {
    const text = await shown();
    expect(text).toContain("19:00 Uhr Freitag, 8. Januar 1 Person");
    expect(text).toContain("Tisch 4 + 5, Terrasse");
    expect(text).toContain("Wir antworten bis Freitag, 8. Januar, 18:30 Uhr.");
  });

  it("promises no moment that is the visit itself", async () => {
    const text = await shown({ answerBy: "2027-01-08T19:00:00+01:00" });
    expect(text).toContain("Wir antworten, bevor Ihr Besuch beginnt.");
    expect(text).not.toContain("Wir antworten bis");
  });

  it("says nothing about an answer that is there", async () => {
    const text = await shown({ state: "confirmed", answerBy: null });
    expect(text).toContain("Bestätigt");
    expect(text).not.toContain("Wir antworten");
  });
});
