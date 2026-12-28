import { DomainError, type Reorder } from "../../../../../shared/domain";
import {
  createOrderAgain,
  orderAgainBody,
  orderAgainId,
} from "../../../../utils/orderAgain";
import { isFeatureOn } from "../../../../utils/previewFeature";

const orderAgain = createOrderAgain();

/**
 * Puts the dishes of the customer's own order into the cart again (#674):
 * `{ attemptId }` answers `Reorder` (the cart and what became of each
 * dish). The browser sends the same attempt id again when it got no
 * answer, and nothing is added twice (`server/utils/orderAgain.ts`). 404
 * for another visitor's order and while the feature is off, 401 when
 * nobody is logged in.
 */
export default defineEventHandler(async (event): Promise<Reorder> => {
  const { orderId, attemptId } = await answerDomain(async () => {
    if (!isFeatureOn("orderAgain", useRuntimeConfig())) {
      throw new DomainError("not_found", "Order again is switched off.");
    }
    return {
      orderId: orderAgainId(getRouterParam(event, "orderId")),
      attemptId: orderAgainBody(await readBody(event)),
    };
  });
  const visitorKey = await useVisitorSession(event).id();
  return answerVisitor(event, "write", async (backend, session) => {
    if (!visitorKey) {
      throw new DomainError("unauthenticated", "Nobody is logged in.");
    }
    return orderAgain.again({
      backend,
      session,
      visitorKey,
      orderId,
      attemptId,
    });
  });
});
