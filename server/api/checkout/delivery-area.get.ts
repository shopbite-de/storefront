/**
 * The delivery area of the visitor's delivery address: `{ area }`, null
 * outside every area, before the address is known and when the restaurant
 * delivers everywhere. The checkout asks it only while delivery areas are
 * in effect (`ShopConfig.deliveryAreas`).
 */
export default defineEventHandler((event) =>
  answerVisitor(event, "read", async (backend, session) => ({
    area: await backend.checkout.getDeliveryArea(session),
  })),
);
