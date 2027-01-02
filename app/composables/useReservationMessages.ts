import type { Reservation } from "../../shared/domain";

const HOUR_MS = 3_600_000;

/**
 * The offer of messages to this device on the page of a table (#748): what the
 * guest can do and reads, without a layout. The states are those of
 * `useTableMessages`.
 */
export function useReservationMessages(
  status: ReturnType<typeof useReservation>,
  reservation: Readonly<Ref<Reservation | null>>,
  /** The restaurant's clock. */
  now: Readonly<Ref<Date>>,
) {
  const { t } = useI18n();
  const { state, isBusy, hasFailed, press } = useTableMessages(
    status.tableRef,
    status.messages,
    status.opening,
    ({ state: stands, startsAt, kept }) => {
      const shown = reservation.value;
      if (
        stands !== shown?.state ||
        startsAt !== shown.startsAt ||
        // the device keeps the table of this link from now on
        (kept && kept !== status.keptId.value)
      ) {
        void status.reload();
      }
    },
    // the page may still show what the message has changed
    () => void status.reload(),
  );

  /** Which reminders will come: none that may not come any more. */
  const left = computed(() => {
    const { startsAt = "", answerBy } = reservation.value ?? {};
    // there is none before the answer, which may take that long
    const from = Math.max(now.value.getTime(), Date.parse(answerBy ?? "") || 0);
    const hours = (Date.parse(startsAt) - from) / HOUR_MS;
    return hours > 24 ? "both" : hours > 2 ? "one" : "none";
  });
  /** What will come. */
  const what = computed(() => {
    const isConfirmed = reservation.value?.state === "confirmed";
    const answer = isConfirmed ? "confirmed" : "requested";
    return t(`reservation.messages.${answer}.${left.value}`);
  });
  const isSwitch = computed(
    () => state.value === "off" || state.value === "on",
  );
  /** Why there is no switch, and what helps; empty while nothing is known. */
  const instead = computed(() => {
    if (isSwitch.value || state.value === "unknown") return [];
    const sentence = t(`reservation.messages.${state.value}`);
    if (!status.messages.value?.calendar || state.value === "blocked") {
      return [sentence];
    }
    return [
      sentence,
      t(
        reservation.value?.state === "confirmed"
          ? "reservation.messages.calendar"
          : "reservation.messages.calendarLater",
      ),
    ];
  });

  return {
    isOffered: computed(() => !!status.messages.value),
    state,
    isBusy,
    hasFailed,
    isSwitch,
    /** A reminder may still come, not only an answer or a change. */
    reminds: computed(() => left.value !== "none"),
    what,
    instead,
    // the button keeps the focus while it is busy: no `disabled`
    press: () => {
      if (!isBusy.value) void press();
    },
  };
}
