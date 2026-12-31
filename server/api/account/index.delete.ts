/**
 * Deletes the customer's account; the session is a new visitor's (the
 * backend issues a new state), and this device forgets its reservations
 * (#714). Answers 204.
 */
export default defineEventHandler(async (event) => {
  await answerVisitor(event, "write", (backend, session) =>
    backend.customer.deleteAccount(session),
  );
  forgetReservations(event);
  setResponseStatus(event, 204);
  return null;
});
