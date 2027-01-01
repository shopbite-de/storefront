/**
 * The customer's table reservations (`AccountReservationPage`, `?page=`),
 * what is to come first. 401 without the login of an account, 409
 * `reservations_off` when the backend has none in accounts.
 */
export default defineEventHandler((event) =>
  answerAccountReservations(event, "read", async (backend, session) =>
    backend.reservations.listReservations(
      session,
      orderPageParam(getQuery(event).page),
      RESERVATIONS_PER_PAGE,
    ),
  ),
);
