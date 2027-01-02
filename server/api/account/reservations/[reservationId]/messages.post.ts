/**
 * As `/api/reservations/messages`, about a table in the customer's account;
 * 404 for an unknown one and somebody else's alike.
 */
export default defineEventHandler((event) =>
  answerAccountMessages(event, () =>
    accountReservationId(getRouterParam(event, "reservationId")),
  ),
);
