import { shopLocale } from "#shopbite-locale";
import type { Reservation, ReservationState } from "../../shared/domain";

export type TicketTone = "reserved" | "waiting" | "ended";
export type TicketHead = Readonly<{
  tone: TicketTone;
  icon: "check" | "clock" | "close" | "info";
  title: string;
  /** Each a paragraph: one of them alone is never the page's largest text. */
  texts: readonly string[];
}>;

const LOOKS = {
  requested: { tone: "waiting", icon: "clock" },
  confirmed: { tone: "reserved", icon: "check" },
  declined: { tone: "ended", icon: "close" },
  expired: { tone: "ended", icon: "clock" },
  cancelled: { tone: "ended", icon: "close" },
  over: { tone: "ended", icon: "check" },
} as const satisfies Record<
  ReservationState,
  Pick<TicketHead, "tone" | "icon">
>;

/**
 * What the head of a table's ticket says (#759). It tells no more than the
 * backend has told: not who has cancelled, nor an answer by a time that is
 * already over. The states are the table in
 * `test/nuxt/ReservationView.test.ts`.
 */
export function useReservationTicket(
  reservation: Readonly<Ref<Reservation | null>>,
  now: Readonly<Ref<Date>>,
) {
  const { t } = useI18n();
  const { inTheNightTo, hasPhone } = useReservationWords();

  const answerBy = computed(() => {
    const {
      answerBy: until,
      startsAt,
      timeZone,
      day,
    } = reservation.value ?? {};
    if (!until || !timeZone || !startsAt) return null;
    const at = new Date(until);
    if (at <= now.value) return null;
    // asked while closed, for a visit soon after the opening
    if (Date.parse(until) >= Date.parse(startsAt)) {
      return t("reservation.status.answerBefore");
    }
    const { date, minutes } = restaurantNow(at, timeZone);
    const isToday = date === restaurantNow(now.value, timeZone).date;
    if (!isToday && partOfDayAt(minutes) === "night") {
      return t("reservation.status.answerByNight", {
        time: clockOf(until, timeZone),
        night: inTheNightTo(date),
      });
    }
    return t("reservation.status.answerBy", {
      when: isToday
        ? t("reservation.shared.time", { time: clockOf(until, timeZone) })
        : t("reservation.shared.at", {
            day: longDay(date ?? day, shopLocale.language),
            time: clockOf(until, timeZone),
          }),
    });
  });

  function textsOf(state: ReservationState, until: string | null): string[] {
    const text = t(`reservation.status.${state}.text`);
    if (state === "requested") return until ? [until, text] : [text];
    if (state === "expired")
      return [t("reservation.status.expired.late"), text];
    return state === "declined" && hasPhone.value
      ? [text, t("reservation.shared.mayCall")]
      : [text];
  }
  const headOf = (
    state: ReservationState,
    until: string | null,
  ): TicketHead => ({
    ...LOOKS[state],
    title: t(`reservation.status.${state}.headline`),
    texts: textsOf(state, until),
  });

  return {
    head: computed(() =>
      reservation.value
        ? headOf(reservation.value.state, answerBy.value)
        : null,
    ),
    /** Of every state: their room is there from the first paint on. */
    rooms: computed(() =>
      (Object.keys(LOOKS) as ReservationState[]).map((state) =>
        headOf(
          state,
          answerBy.value ?? t("reservation.status.answerBy", { when: "" }),
        ),
      ),
    ),
  };
}
