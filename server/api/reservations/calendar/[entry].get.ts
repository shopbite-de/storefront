/**
 * The calendar file of a confirmed table (`text/calendar`); its address comes
 * with the reservation (`calendar.file`, `server/utils/calendarEntry.ts`) and
 * opens nothing. 404 for any other address and after the visit.
 */
export default defineEventHandler((event) => {
  answerPrivately(event);
  return answerDomain(() =>
    answerCalendarFile(event, getRouterParam(event, "entry")),
  );
});
