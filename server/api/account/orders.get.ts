import { isFeatureOn } from "../../utils/previewFeature";

/**
 * The customer's orders, newest first (`OrderPage`, `?page=`); 401
 * without a customer or guest. `orderAgain: true` only while the feature
 * is on (#674, in preview).
 */
export default defineEventHandler((event) =>
  answerVisitor(event, "read", async (backend, session) => {
    const page = await backend.orders.listOrders(
      session,
      orderPageParam(getQuery(event).page),
      ORDERS_PER_PAGE,
    );
    return isFeatureOn("orderAgain", useRuntimeConfig())
      ? { ...page, orderAgain: true }
      : page;
  }),
);
