/**
 * One of the customer's table reservations (`AccountReservation`); 404 for
 * an unknown one and somebody else's alike.
 */
export default defineEventHandler((event) =>
  answerAccountReservations(event, "read", async (backend, session) => {
    const reservation = await backend.reservations.getAccountReservation(
      session,
      accountReservationId(getRouterParam(event, "reservationId")),
    );
    return withMessages(
      event,
      withCalendarEntry(event, reservation, reservation.id),
    );
  }),
);
