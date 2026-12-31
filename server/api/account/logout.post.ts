import { cartRevisions } from "../../utils/cartRevision";

/**
 * Logs the session out; the backend issues a new state, so the cookie of
 * the logged-in session opens nothing. This device forgets its reservations
 * too (#714), unless the guest only takes an order off it
 * (`{ keepsReservations: true }`). Answers 204.
 */
export default defineEventHandler(async (event) => {
  await answerVisitor(event, "write", async (backend, session) => {
    const body = Object(await readSmallBody(event)) as {
      keepsReservations?: unknown;
    };
    await cartRevisions.merge(session, () => backend.customer.logout(session));
    if (body.keepsReservations !== true) forgetReservations(event);
  });
  setResponseStatus(event, 204);
  return null;
});
