/**
 * This device forgets a reservation (`{ kept }`, its id), which itself stays;
 * or, with `isTold`, a page has shown how it ended: its page still opens
 * then. The backend is not asked.
 */
export default defineEventHandler((event) =>
  answerReservations(
    event,
    (body) => ({
      id: keptReservationId(body),
      isTold: (body as { isTold?: unknown }).isTold === true,
    }),
    async (_port, { id, isTold }) => {
      if (isTold) toldReservation(event, id);
      else forgetReservation(event, id);
      return { kept: null };
    },
  ),
);
