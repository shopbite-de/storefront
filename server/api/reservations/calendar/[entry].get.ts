/**
 * The calendar file of a confirmed table (`text/calendar`), or with
 * `?in=google|outlook|outlook-work` the way to that calendar with the visit
 * filled in. The address comes with the reservation (`calendar.file`,
 * `server/utils/calendarEntry.ts`) and opens nothing. 404 for any other
 * address and after the visit.
 */
export default defineEventHandler((event) => {
  answerPrivately(event);
  return answerDomain(() =>
    answerCalendarEntry(
      event,
      getRouterParam(event, "entry"),
      getQuery(event).in,
    ),
  );
});
