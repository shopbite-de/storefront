import { cartRevisions } from "../../../utils/cartRevision";

/**
 * Confirms a registration with the parameters of the e-mail link (passed
 * on as they came) and logs the session in; answers the `Customer`. 404
 * for a broken link, 409 `already_confirmed`.
 */
export default defineEventHandler((event) =>
  answerVisitor(event, "write", async (backend, session) => {
    const token = confirmationBody(await readBody(event));
    const customer = await cartRevisions.merge(session, () =>
      backend.customer.confirmRegistration(session, token),
    );
    return withReservations(event, customer);
  }),
);
