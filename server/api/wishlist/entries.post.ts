/**
 * Keeps a dish configuration (`{ dishId, variantId?, extraIds?,
 * removedIngredientIds? }`) and answers its `WishlistEntry`; an equal one
 * is answered as it is.
 */
export default defineEventHandler(async (event) => {
  assertSameOriginWrite(event);
  // before the visitor's turn (`receiveBody`), with its own cap
  const body = await readSmallBody(event);
  return answerVisitor(event, "write", async (backend, session) =>
    backend.wishlist.addEntry(session, wishlistEntryBody(body)),
  );
});
