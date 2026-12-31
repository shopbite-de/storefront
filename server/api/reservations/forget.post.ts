/**
 * This device forgets a reservation (`{ kept }`, its id): the guest takes it
 * off, or a page has shown how it ended. The reservation itself stays; the
 * backend is not asked.
 */
export default defineEventHandler((event) =>
  answerReservations(event, keptReservationId, async (_port, id) => {
    forgetReservation(event, id);
    return { kept: null };
  }),
);
