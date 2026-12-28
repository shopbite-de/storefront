import type { Order } from "../../../shared/domain";
import { isFeatureOn } from "../../utils/previewFeature";

/**
 * An order of the session's guest or customer (`Order`), for the
 * confirmation and the order page. Another visitor's order, a guessed id
 * and a visitor without a session are all 404. An open page asks again for
 * the state of the order (`useOrderStatus`, #647), so the read never
 * extends the session. Apart from the one-time takeover of the old layer's
 * `sw-context-token` cookie it sets a cookie only when the backend hands
 * out a new token, and never seals one over a version this process knows
 * to be newer (`visitorSession.ts`).
 * `orderAgain: true` only while the feature is on (#674, in preview).
 */
export default defineEventHandler((event) =>
  answerVisitor(
    event,
    "read",
    async (backend, session): Promise<Order & { orderAgain?: true }> => {
      const order = await backend.orders.getOrder(
        session,
        opaqueId(getRouterParam(event, "orderId"), "orderId"),
      );
      return isFeatureOn("orderAgain", useRuntimeConfig())
        ? { ...order, orderAgain: true }
        : order;
    },
    { repeatedRead: true },
  ),
);
