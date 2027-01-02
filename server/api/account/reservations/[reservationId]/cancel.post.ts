/**
 * The customer cancels: the `AccountReservation` afterwards, refused as by
 * its link (`/api/reservations/cancel`). `told`: ids of it among what this
 * device keeps, whose bar goes (`endKeptReservations`).
 */
export default defineEventHandler(async (event) => {
  const reservation = await answerAccountReservations(
    event,
    "write",
    async (backend, session) =>
      backend.reservations.cancelAccountReservation(
        session,
        accountReservationId(getRouterParam(event, "reservationId")),
      ),
  );
  const { reservations } = useBackend(event);
  const sender = contactSender(event);
  const told = await endKeptReservations(
    event,
    reservation,
    (code) => reservations.getReservation(code, sender),
    reservations.accountIdOf,
  );
  return { ...withCalendarEntry(event, reservation, reservation.id), told };
});
