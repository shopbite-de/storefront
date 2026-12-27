import { cartRevisions } from "../../utils/cartRevision";

/**
 * Makes the visitor a guest with the details of the checkout form
 * (`GuestDetails`) and answers the `Orderer`. The cart stays.
 */
export default defineEventHandler((event) =>
  answerVisitor(event, "write", async (backend, session) => {
    const guest = guestBody(await readBody(event));
    return cartRevisions.keep(session, () =>
      backend.checkout.registerGuest(session, guest, storefrontUrl(event)),
    );
  }),
);
