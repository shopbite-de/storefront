/**
 * The guest cancels (`{ code }`): the `Reservation` afterwards, also when it
 * was cancelled before. 409 `reservation_not_cancellable` with
 * `details.reservation` when it is too late.
 */
export default defineEventHandler((event) =>
  answerReservations(event, reservationCode, async (port, code, sender) =>
    withCalendarEntry(
      event,
      await followReservation(
        event,
        code,
        () => port.cancel(code, sender),
        true,
      ),
      port.accountIdOf(code) ?? code,
    ),
  ),
);
