import type { Id, OrderStatus, ShippingMethod } from "../../shared/domain";
import type { OrderAnswer } from "../utils/orderStatus";
import { SHIPPING_METHODS_KEY } from "./useShippingMethods";

/**
 * The state of the order an open page shows (#647), read again with the
 * page's own request (`GET /api/orders/[orderId]`) while the kitchen may
 * still change it. `test/nuxt/useOrderStatus.test.ts` has the table of the
 * states. The rules:
 *
 * - one request at a time: the next is planned when the last has ended, by
 *   its answer or after `READ_LIMIT_MS`; an answer given up is dropped
 * - 15 s after an answer, 30 and then 60 s after failures in a row
 * - a hidden page asks nothing; back again (a tab, or the browser's back
 *   button) it asks at once, but never within 15 s of the last request
 * - it ends with a final state, with the session (`not_found`), three
 *   hours after the order was due, and when the guest leaves the page
 *
 * `status` is null, and nothing is listened to or asked, unless the order
 * carries the mark `followsStatus`. `expected` is when the guest can expect
 * the order, on the restaurant's clock (`timeZone`).
 */
export function useOrderStatus(
  orderId: Id,
  order: Readonly<Ref<OrderAnswer | null>>,
  timeZone: Readonly<Ref<string>>,
) {
  const status = ref<OrderStatus | null>(null);
  // what the page has loaded already: no request of its own
  const { data: methods } =
    useNuxtData<readonly ShippingMethod[]>(SHIPPING_METHODS_KEY);
  const leadMinutes = computed(
    () =>
      shippingLeadTime(methods.value, order.value?.shippingMethod.id).minutes,
  );
  const expected = computed(
    () =>
      order.value &&
      expectedTime(order.value, leadMinutes.value, timeZone.value),
  );

  let running: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let askedAt = 0;
  let failures = 0;
  let isOver = false;

  function mayAsk(): boolean {
    if (isOver || running || !status.value || !order.value) return false;
    if (isFinalStatus(status.value)) return false;
    if (document.visibilityState !== "visible") return false;
    return !isPastCooking(
      order.value,
      leadMinutes.value,
      timeZone.value,
      new Date(),
    );
  }

  function plan(pause: number) {
    clearTimeout(timer);
    if (!mayAsk()) return;
    if (pause > 0) timer = setTimeout(() => mayAsk() && ask(), pause);
    else ask();
  }

  async function ask() {
    const request = new AbortController();
    running = request;
    askedAt = Date.now();
    let read: OrderAnswer | undefined;
    let error: unknown;
    try {
      read = await answeredWithin(READ_LIMIT_MS, (signal) => {
        signal.addEventListener("abort", () => request.abort());
        return $fetch<OrderAnswer>(
          `/api/orders/${encodeURIComponent(orderId)}`,
          // ofetch would send a failed read a second time at once
          { signal: request.signal, retry: 0 },
        );
      });
    } catch (reason) {
      error = reason;
    }
    // given up meanwhile: whoever did that plans the next one
    if (running !== request) return;
    running = undefined;
    // a hotspot's login page answers 200 too
    if (read?.id === orderId && ORDER_STATUS_MESSAGE[read.status]) {
      failures = 0;
      status.value = read.status;
      if (!read.followsStatus) isOver = true;
    } else {
      failures++;
      // by the code: a proxy answers 404 as well while the shop restarts
      const code = domainErrorCode(error);
      isOver = code === "not_found" || code === "unauthenticated";
    }
    plan(statusPause(failures));
  }

  function giveUp() {
    clearTimeout(timer);
    const request = running;
    running = undefined;
    request?.abort();
  }

  function followVisibility() {
    if (document.visibilityState !== "visible") return clearTimeout(timer);
    // a clock set back must not hold the question up for longer
    const passed = Math.max(0, Date.now() - askedAt);
    plan(STATUS_PAUSE_MS - passed);
  }
  const followRestore = (event: PageTransitionEvent) => {
    if (event.persisted) followVisibility();
  };

  // the first answer is the page's own (`useOrder`), only in the browser
  const stopWaiting = watch(
    order,
    (loaded) => {
      if (!loaded?.followsStatus) return;
      stopWaiting();
      status.value = loaded.status;
      askedAt = Date.now();
      document.addEventListener("visibilitychange", followVisibility);
      window.addEventListener("pageshow", followRestore);
      // the browser may keep the page and freeze its request with it
      window.addEventListener("pagehide", giveUp);
      plan(STATUS_PAUSE_MS);
    },
    { flush: "sync" },
  );

  onScopeDispose(() => {
    isOver = true;
    if (import.meta.server) return;
    giveUp();
    document.removeEventListener("visibilitychange", followVisibility);
    window.removeEventListener("pageshow", followRestore);
    window.removeEventListener("pagehide", giveUp);
  });

  return { status, expected };
}
