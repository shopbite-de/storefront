/**
 * Asks for a table (`TableRequest`) and answers the `Reservation` with the
 * `code` of its link. The same `attemptId` again answers the same
 * reservation. 409 `reservation_not_available` with `details.options`, 429
 * `rate_limited`, 503 when nothing is certain (send the same again).
 */
export default defineEventHandler((event) =>
  answerReservations(event, tableRequest, (port, request, sender) =>
    port.request(request, sender),
  ),
);
