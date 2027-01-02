import { afterEach, describe, expect, it, vi } from "vitest";
import { mountSuspended } from "@nuxt/test-utils/runtime";
import { addReservationMessages } from "../../i18n/runtime/reservation";
import ReservationStatus from "~/components/Reservation/Status.vue";
import { forgetShopTime } from "~/utils/shopClock";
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
  for (const { element } of page.findAll(".invisible")) element.remove();
  return page.text().replace(/\s+/g, " ");
};

describe("a reservation on its page (#714)", () => {
  it("has day, time, people and tables, and until when the answer comes", async () => {
    const text = await shown();
    expect(text).toContain("19:00 UhrFreitag, 8. Januar1 Person");
    expect(text).toContain("Tisch 4 + 5, Terrasse");
    expect(text).toContain("Wir antworten bis Freitag, 8. Januar, 18:30 Uhr.");
  });

  it("names the night of a visit after midnight as the checkout does", async () => {
    const text = await shown({
      startsAt: "2027-01-09T00:30:00+01:00",
      endsAt: "2027-01-09T01:30:00+01:00",
    });
    expect(text).toContain("00:30 UhrIn der Nacht auf Samstag, 9. Januar");
    expect(text).not.toContain("UhrFreitag");
  });

  it("names the night of a hold time after midnight too", async () => {
    const text = await shown({
      startsAt: "2027-01-09T00:30:00+01:00",
      endsAt: "2027-01-09T01:30:00+01:00",
      answerBy: "2027-01-09T00:10:00+01:00",
    });
    expect(text).toContain(
      "Wir antworten bis 00:10 Uhr in der Nacht auf Samstag, 9. Januar.",
    );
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

describe("the entry for the calendar (#747)", () => {
  afterEach(() => vi.useRealTimers());
  const FILE = "/api/reservations/calendar/v1.a.b.c";
  const mounted = (
    values: Partial<Reservation>,
    calendar?: Partial<{ file: string; isMoved: boolean; isLeft: boolean }>,
  ) => {
    forgetShopTime();
    vi.useFakeTimers({ now: new Date("2027-01-08T12:00:00+01:00") });
    return mountSuspended(ReservationStatus, {
      props: {
        reservation: reservation({ answerBy: null, ...values }),
        ...(calendar && {
          calendar: { file: null, isMoved: false, isLeft: false, ...calendar },
        }),
      },
    });
  };
  const told = (page: Awaited<ReturnType<typeof mounted>>) =>
    page.get("[role=status]").text().replace(/\s+/g, " ");

  it("is a link with a name, until the visit begins", async () => {
    const page = await mounted({ state: "confirmed" }, { file: FILE });
    const link = page.get("a");
    expect(link.text()).toBe("In den Kalender");
    expect(link.attributes("href")).toBe(FILE);
    expect(told(page)).not.toContain("Kalender");
    await vi.advanceTimersByTimeAsync(7 * 3_600_000 + 60_000);
    expect(page.find("a").exists()).toBe(false);
  });

  it("says in the one live region what is wrong in the calendar", async () => {
    const moved = await mounted(
      { state: "confirmed" },
      { file: FILE, isMoved: true },
    );
    expect(told(moved)).toContain("In Ihrem Kalender steht noch die alte Zeit");
    const left = await mounted({ state: "cancelled" }, { isLeft: true });
    expect(told(left)).toContain("Bitte dort selbst löschen");
    expect(left.find("a").exists()).toBe(false);
  });

  it("changes nothing on the page without one", async () => {
    for (const state of ["confirmed", "cancelled"] as const) {
      const without = await mounted({ state });
      const nothing = await mounted({ state }, {});
      expect(nothing.html()).toBe(without.html());
      expect(without.html()).not.toContain("Kalender");
    }
  });
});
