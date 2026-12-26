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
 *   button) it asks at once, but never within 15 s of the last request. A
 *   request still running after that time is given up for it: its
 *   connection may have died while the phone was locked
 * - it ends with a final state, with the session (`not_found`), three
 *   hours after the order was due, and when the guest leaves the page. A
 *   guest who comes back after those three hours gets the state read once
 *   more, so "in the kitchen" does not stay for good
 *
 * `status` is null, and nothing is listened to or asked, unless the order
 * carries the mark `followsStatus`. `expected` is when the guest can expect
 * the order, on the restaurant's clock (`timeZone`); `isOver` once an
 * approximate time no longer means anything.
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
  const expectedAt = computed(
    () =>
      order.value &&
      expectedTime(order.value, leadMinutes.value, timeZone.value),
  );
  /** As of the last look at the clock: when a request is planned or due, and on return. */
  const isPast = ref(false);
  const expected = computed(() => {
    const time = expectedAt.value;
    if (!time) return null;
    const isDone = !!status.value && isFinalStatus(status.value);
    return { ...time, isOver: time.isApproximate && (isDone || isPast.value) };
  });

  let running: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let askedAt = { steady: 0, device: 0 };
  let failures = 0;
  let isOver = false;
  /** The guest came back, and that has not led to a request yet. */
  let hasReturned = false;
  /** The state was read after the kitchen's end: it is not read again. */
  let isReadPastEnd = false;

  function noteAsked() {
    askedAt = { steady: performance.now(), device: Date.now() };
  }
  /**
   * Since the last request, for a page that comes back. By a clock nobody
   * can set; it may stand still while the device sleeps, so the device's
   * own clock counts too when it says more.
   */
  const sinceAsked = () =>
    Math.max(performance.now() - askedAt.steady, Date.now() - askedAt.device);

  // The end is told by the device's clock. A wrong one ends the questions
  // early or late, and the read on return makes up for that; the server's
  // time would need the headers of `useOrder`'s answer as well.
  function lookAtClock() {
    isPast.value =
      !!order.value &&
      isPastCooking(order.value, leadMinutes.value, timeZone.value, new Date());
  }

  function mayAsk(): boolean {
    if (isOver || running || !status.value || !order.value) return false;
    if (isFinalStatus(status.value)) return false;
    if (document.visibilityState !== "visible") return false;
    lookAtClock();
    return !isPast.value || (hasReturned && !isReadPastEnd);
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
    hasReturned = false;
    noteAsked();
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
      lookAtClock();
      isReadPastEnd = isPast.value;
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
    // also when nothing is asked any more: an approximate time ends
    lookAtClock();
    hasReturned = true;
    const wait = STATUS_PAUSE_MS - sinceAsked();
    if (running && wait <= 0) giveUp();
    plan(wait);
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
      noteAsked();
      lookAtClock();
      isReadPastEnd = isPast.value;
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
