import type { PlacedOrder, ShownOrder, WishedTime } from "../../shared/domain";

const newAttemptId = () =>
  globalThis.crypto?.randomUUID?.() ??
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

/**
 * Places the visitor's cart as an order (`POST /api/checkout/orders`,
 * ADR 0001 step 5) with one attempt id per press of the order button. It
 * is sent again only after an outdated session (twice after 150 ms: that
 * request did not reach the backend). Any other failure ends the attempt:
 * the browser never sends an order a second time on its own.
 *
 * The server waits for an unanswered order itself and answers
 * `order_status_unknown` when it cannot tell whether the order arrived. A
 * request without the server's answer (none within `ORDER_LIMIT_MS`, the
 * connection lost, a proxy's error) rejects with the same code: the order
 * may be placed, or may still wait on the server for the visitor's other
 * requests. The next press asks behind it (`unansweredWrites`).
 */
export function usePlaceOrder() {
  async function placeOrder(input: {
    wishedTime: WishedTime | { date: string; time: string };
    note?: string | null;
    /** What the page showed: the server orders nothing else (#606). */
    shown?: ShownOrder;
  }): Promise<PlacedOrder> {
    const attemptId = newAttemptId();
    return queuedWrite(() =>
      withStaleRetry(() =>
        limitedFetch<PlacedOrder>(
          "/api/checkout/orders",
          {
            method: "POST",
            body: {
              attemptId,
              wishedTime: input.wishedTime,
              note: input.note ?? null,
              shown: input.shown,
            },
          },
          ORDER_LIMIT_MS,
        ),
      ),
    ).catch((error) => {
      if (domainErrorCode(error)) throw error;
      throw Object.assign(new Error("The order got no answer."), {
        cause: error,
        data: { code: "order_status_unknown" },
      });
    });
  }

  return { placeOrder };
}
