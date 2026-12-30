/**
 * Free tables near a wish (`{ people, day, time }`, the restaurant's clock)
 * as `TableOptions`; `reservations_off`, 429 `rate_limited`.
 */
export default defineEventHandler((event) =>
  answerReservations(event, tableWish, (port, wish, sender) =>
    port.findTables(wish, sender),
  ),
);
