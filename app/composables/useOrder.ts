import type { Id, Order } from "../../shared/domain";

/**
 * An order of the session's guest or customer (`/api/orders/[orderId]`,
 * ADR 0001 step 5), loaded in the browser: the confirmation, the order
 * page and the payment retry. Another visitor's order is not found. The
 * answer also tells the shop's time (`shopNow`), before the order is there.
 */
export function useOrder(orderId: Id) {
  /** `orderAgain`: the guest can order it again (#674, in preview). */
  const order = ref<(Order & { orderAgain?: true }) | null>(null);

  async function load(): Promise<Order> {
    order.value = await $fetch<Order>(
      `/api/orders/${encodeURIComponent(orderId)}`,
      tellsShopTime((data) => (data as Order | undefined)?.id === orderId),
    );
    return order.value;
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
