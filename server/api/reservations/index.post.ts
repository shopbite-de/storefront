/**
 * Asks for a table (`TableRequest`) and answers the `Reservation` with the
 * `code` of its link. The same `attemptId` again answers the same
 * reservation. 409 `reservation_not_available` with `details.options`, 429
 * `rate_limited`, 503 when nothing is certain (send the same again). This
 * device keeps it (`kept`, `server/utils/keptReservations.ts`), and so does
 * the account of who is logged in (`requestLogin`).
 */
export default defineEventHandler((event) =>
  answerReservations(event, tableRequest, async (port, request, sender) =>
    keepReservation(
      event,
      await port.request(request, sender, await requestLogin(event)),
    ),
  ),
);
