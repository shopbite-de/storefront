/**
 * Takes over the guest's entries right after the login (`{ configurations }`,
 * newest first, at most 100) and answers the whole wishlist.
 */
export default defineEventHandler(async (event) => {
  assertSameOriginWrite(event);
  // before the visitor's turn (`receiveBody`), with its own cap
  const body = await readSmallBody(event);
  return answerVisitor(event, "write", async (backend, session) =>
    backend.wishlist.merge(session, wishlistMergeBody(body)),
  );
});
