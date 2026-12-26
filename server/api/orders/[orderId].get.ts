import type { OrderAnswer } from "../../../app/utils/orderStatus";

/**
 * An order of the session's guest or customer (`Order`), for the
 * confirmation and the order page. Another visitor's order, a guessed id
 * and a visitor without a session are all 404. While the state of orders
 * is followed (#647, in preview) the answer carries the mark
 * `followsStatus` and the open page asks again. The read never extends
 * the session: it sets a cookie only when the backend hands out a new
 * token, and then not over a newer one (`visitorSession.ts`).
 */
export default defineEventHandler((event) =>
  answerVisitor(
    event,
    "read",
    async (backend, session): Promise<OrderAnswer> => {
      const order = await backend.orders.getOrder(
        session,
        opaqueId(getRouterParam(event, "orderId"), "orderId"),
      );
      return isFeatureOn("orderStatus", useRuntimeConfig())
        ? { ...order, followsStatus: true }
        : order;
    },
    { repeatedRead: true },
  ),
);
