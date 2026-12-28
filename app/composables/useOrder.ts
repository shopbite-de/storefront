import type { Id, Order } from "../../shared/domain";

/**
 * An order of the session's guest or customer (`/api/orders/[orderId]`,
 * ADR 0001 step 5), loaded in the browser: the confirmation, the order
 * page and the payment retry. Another visitor's order is not found, and an
 * answer that is not this order counts as a failed load. The
 * answer also tells the shop's time (`shopNow`), before the order is there.
 */
export function useOrder(orderId: Id) {
  const order = ref<Order | null>(null);

  async function load(): Promise<Order> {
    const read = await $fetch<Order>(
      `/api/orders/${encodeURIComponent(orderId)}`,
      tellsShopTime((data) => (data as Order | undefined)?.id === orderId),
    );
    // a hotspot's login page answers 200 too
    if (read?.id !== orderId) throw new Error("The answer is not this order.");
    order.value = read;
    return read;
  }

  /**
   * Retries the payment, with another payment method if given; answers
   * where to pay when that happens on another site.
   */
  async function retryPayment(
    paymentMethodId: Id | null,
  ): Promise<string | null> {
    const answer = await queuedWrite(() =>
      withStaleRetry(() =>
        limitedFetch<{ redirectUrl: string | null }>(
          `/api/orders/${encodeURIComponent(orderId)}/payment`,
          { method: "POST", body: { paymentMethodId } },
          PAYMENT_LIMIT_MS,
        ),
      ),
    );
    return answer.redirectUrl;
  }

  return { order, load, retryPayment };
}
