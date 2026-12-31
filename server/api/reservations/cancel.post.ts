/**
 * The guest cancels (`{ code }`): the `Reservation` afterwards, also when it
 * was cancelled before. 409 `reservation_not_cancellable` with
 * `details.reservation` when it is too late.
 */
export default defineEventHandler((event) =>
  answerReservations(event, reservationCode, (port, code, sender) =>
    followReservation(event, code, () => port.cancel(code, sender), true),
  ),
);
