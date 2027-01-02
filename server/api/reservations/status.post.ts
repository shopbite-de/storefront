/**
 * The `Reservation` of a link (`{ code }`), or one this device keeps
 * (`{ kept }`, its id), then with its `code`. 404 `not_found` without one.
 */
export default defineEventHandler((event) =>
  answerReservations(
    event,
    (body) => {
      const { kept } = Object(body) as { kept?: unknown };
      return kept === undefined
        ? { code: reservationCode(body), isKept: false }
        : { code: keptCode(event, kept), isKept: true };
    },
    async (port, { code, isKept }, sender) => {
      const reservation = await followReservation(event, code, () =>
        port.getReservation(code, sender),
      );
      const followed = await withMessages(
        event,
        withCalendarEntry(event, reservation, port.accountIdOf(code) ?? code),
      );
      return isKept ? { ...followed, code } : followed;
    },
  ),
);
