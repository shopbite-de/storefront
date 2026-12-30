import type {
  Id,
  Order,
  OrderStatus,
  ShippingMethod,
} from "../../shared/domain";
import { SHIPPING_METHODS_KEY } from "./useShippingMethods";

/**
 * The state of the order an open page shows (#647), read again with the
 * page's own request (`GET /api/orders/[orderId]`) while the kitchen may
 * still change it. `test/nuxt/useOrderStatus.test.ts` has the table of the
 * states. The rules:
 *
 * - one request at a time: the next is planned when the last has ended, by
 *   its answer or after `READ_LIMIT_MS`; an answer given up is dropped
 * - 15 s after an answer, 30 and then 60 s after failures in a row; 5
 *   minutes while an order for a later day (#694) is far away
 * - a hidden page asks nothing; back again (a tab, or the browser's back
 *   button) it asks at once, but never within 15 s of the last request. A
 *   request still running after that time is given up for it: its
 *   connection may have died while the phone was locked
 * - it ends with a final state, with the session (`not_found`), three
 *   hours after the order was due, and when the guest leaves the page. A
 *   guest who comes back after those three hours gets the state read once
 *   more, so "in the kitchen" does not stay for good
 * - the time is the shop's (`shopNow`), told by the order's own answers too.
 *   When an answer moves it and the end is not reached after all, the
 *   questions start again as for a guest who comes back (#685)
 *
 * `status` is null, and nothing is listened to or asked, until the page has
 * read the order. `expected` is when the guest can expect the order, on the
 * restaurant's clock (`timeZone`); `isOver` once an approximate time no
 * longer means anything. `isForLater`: the kitchen need not start yet with
 * an order wished for hours ahead (#653) or for an opening still to come
 * (#707); it ends by the clock, without an answer, and does not come back.
 */
export function useOrderStatus(
  orderId: Id,
  order: Readonly<Ref<Order | null>>,
  timeZone: Readonly<Ref<string>>,
) {
  const status = ref<OrderStatus | null>(null);
  // what the page has loaded already: no request of its own
  const { data: methods } =
    useNuxtData<readonly ShippingMethod[]>(SHIPPING_METHODS_KEY);
  const { schedule } = useServiceSchedule();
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
  const lookedAt = shallowRef(shopNow());
  const minutesToKitchen = computed(() =>
    // a hotspot's login page is no order
    order.value && ORDER_STATUS_MESSAGE[order.value.status]
      ? minutesUntilKitchen(
          order.value,
          leadMinutes.value,
          timeZone.value,
          lookedAt.value,
          schedule.value,
        )
      : 0,
  );
  /**
   * The page has said "in the kitchen": hours that arrive or change later, or
   * a clock set back in autumn, do not take that back.
   */
  const hasStarted = ref(false);
  const noteStarted = () => {
    hasStarted.value ||=
      status.value === "in_progress" && minutesToKitchen.value === 0;
  };
  watch([status, minutesToKitchen], noteStarted, { flush: "sync" });
  const isForLater = computed(
    () => !hasStarted.value && minutesToKitchen.value > 0,
  );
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

  function lookAtClock() {
    lookedAt.value = shopNow();
    isPast.value =
      !!order.value &&
      isPastCooking(
        order.value,
        leadMinutes.value,
        timeZone.value,
        lookedAt.value,
      );
  }

  const pauseNow = () =>
    order.value?.isForLaterDay &&
    minutesToKitchen.value > STATUS_LONG_PAUSE_MINUTES
      ? STATUS_LONG_PAUSE_MS
      : statusPause(failures);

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
    let read: Order | undefined;
    let error: unknown;
    try {
      read = await answeredWithin(READ_LIMIT_MS, (signal) => {
        signal.addEventListener("abort", () => request.abort());
        return $fetch<Order>(
          `/api/orders/${encodeURIComponent(orderId)}`,
          // ofetch would send a failed read a second time at once
          {
            signal: request.signal,
            retry: 0,
            ...tellsShopTime((data) => (data as Order | null)?.id === orderId),
          },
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
    } else {
      failures++;
      // by the code: a proxy answers 404 as well while the shop restarts
      const code = domainErrorCode(error);
      isOver = code === "not_found" || code === "unauthenticated";
    }
    plan(pauseNow());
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
  // an answer moved the shop's time, maybe one of this page
  watch(
    shopTimeMoved,
    () => {
      const wasPast = isPast.value;
      lookAtClock();
      if (!wasPast || isPast.value) return;
      isReadPastEnd = false;
      plan(STATUS_PAUSE_MS - sinceAsked());
    },
    { flush: "sync" },
  );
  // after the look above: it was said by a wrong clock, or without the
  // method's lead time
  watch(
    [shopTimeMoved, methods],
    () => {
      hasStarted.value = false;
      noteStarted();
    },
    { flush: "sync" },
  );
  const followRestore = (event: PageTransitionEvent) => {
    if (event.persisted) followVisibility();
  };

  // the first answer is the page's own (`useOrder`), only in the browser
  const stopWaiting = watch(
    order,
    (loaded) => {
      if (!loaded || !ORDER_STATUS_MESSAGE[loaded.status]) return;
      stopWaiting();
      // before the state: "in the kitchen" is not taken back
      lookAtClock();
      status.value = loaded.status;
      noteAsked();
      isReadPastEnd = isPast.value;
      document.addEventListener("visibilitychange", followVisibility);
      window.addEventListener("pageshow", followRestore);
      // the browser may keep the page and freeze its request with it
      window.addEventListener("pagehide", giveUp);
      plan(pauseNow());
    },
    { flush: "sync" },
  );

  // the kitchen starts while the page is open: also when nothing is asked any
  // more; a phone that slept through it looks at the clock on return
  let kitchenTimer: ReturnType<typeof setTimeout> | undefined;
  watch([minutesToKitchen, lookedAt], ([minutes, at]) => {
    clearTimeout(kitchenTimer);
    if (!minutes) return;
    const passed = at.getTime() % 60_000;
    kitchenTimer = setTimeout(lookAtClock, minutes * 60_000 - passed);
  });

  onScopeDispose(() => {
    clearTimeout(kitchenTimer);
    isOver = true;
    if (import.meta.server) return;
    giveUp();
    document.removeEventListener("visibilitychange", followVisibility);
    window.removeEventListener("pageshow", followRestore);
    window.removeEventListener("pagehide", giveUp);
  });

  return { status, expected, isForLater };
}
