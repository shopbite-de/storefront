import {
  DomainError,
  type CartAnswer,
  type Reorder,
} from "../../../../../shared/domain";
import { cartRevisions } from "../../../../utils/cartRevision";
import {
  createOrderAgain,
  orderAgainBody,
  orderAgainId,
} from "../../../../utils/orderAgain";

const orderAgain = createOrderAgain();

/**
 * Puts the dishes of the customer's own order into the cart again (#674):
 * `{ attemptId }` answers `Reorder` (the cart and what became of each
 * dish). The browser sends the same attempt id again when it got no
 * answer, and nothing is added twice (`server/utils/orderAgain.ts`). For
 * the cart it is one change of the guest's (`cartRevision.ts`). 404
 * for an order this visitor cannot open, 401 when the shop knows no
 * customer or guest of the session either. A guest who can still open the
 * order may repeat it; the pages offer it in the account only.
 */
type Answer = Reorder & Readonly<{ cart: CartAnswer }>;

export default defineEventHandler(async (event): Promise<Answer> => {
  const { orderId, attemptId } = await answerDomain(async () => ({
    orderId: orderAgainId(getRouterParam(event, "orderId")),
    attemptId: orderAgainBody(await readBody(event)),
  }));
  const visitorKey = await useVisitorSession(event).id();
  return answerVisitor(event, "write", async (backend, session) => {
    if (!visitorKey) {
      throw new DomainError("unauthenticated", "Nobody is logged in.");
    }
    const { revision, follows, ...reorder } = await cartRevisions.write(
      session,
      () =>
        orderAgain.again({ backend, session, visitorKey, orderId, attemptId }),
      ({ isUnsettled }) => isUnsettled,
    );
    return { ...reorder, cart: { ...reorder.cart, revision, follows } };
  });
});
