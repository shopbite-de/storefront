/**
 * The reservations this device keeps, as they stand now
 * (`{ reservations: KeptReservation[] }`); asked only while it keeps one.
 */
export default defineEventHandler((event) =>
  answerReservations(
    event,
    () => null,
    async (port, _, sender) => ({
      reservations: await refreshKeptReservations(event, (code) =>
        port.getReservation(code, sender),
      ),
    }),
  ),
);
