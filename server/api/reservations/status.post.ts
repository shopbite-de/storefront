/** The `Reservation` of a link (`{ code }`), 404 `not_found` without one. */
export default defineEventHandler((event) =>
  answerReservations(event, reservationCode, (port, code, sender) =>
    port.getReservation(code, sender),
  ),
);
