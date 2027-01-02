/**
 * Asks for a table (`TableRequest`) and answers the `Reservation` with the
 * `code` of its link. The same `attemptId` again answers the same
 * reservation. 409 `reservation_not_available` with `details.options`, 429
 * `rate_limited`, 503 when nothing is certain (send the same again). This
 * device keeps it (`kept`, `server/utils/keptReservations.ts`), and so does
 * the account of who is logged in (`requestLogin`): 409 `customer_changed`,
 * and nothing is sent, when that is not whom the page says (`customer`).
 */
export default defineEventHandler((event) =>
  answerReservations(
    event,
    (body) => ({ request: tableRequest(body), shown: shownCustomer(body) }),
    async (port, { request, shown }, sender) => {
      const login = await requestLogin(event, shown);
      const made = await port.request(request, sender, login);
      // sent again, it may be confirmed already
      const kept = withCalendarEntry(
        event,
        keepReservation(event, made),
        port.accountIdOf(made.code) ?? made.code,
      );
      return withMessages(event, kept);
    },
  ),
);
