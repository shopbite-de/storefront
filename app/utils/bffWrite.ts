/**
 * Writes to the storefront's BFF routes (ADR 0001): the answer's domain
 * error code, and a write sent again when it carried an outdated session
 * (409 `stale_session`, a parallel request replaced it; by then the
 * browser has the new cookie). A request without an answer ends after a
 * limit.
 */

/** Retries of a write that carried an outdated session, and the pause. */
export const STALE_RETRIES = 2;
export const STALE_RETRY_MS = 150;

/*
 * How long the browser waits for an answer. `fetch` has no limit of its
 * own: on a connection that died without an error (a phone changing the
 * network) a request never settles. Each limit is longer than the server
 * works on the same request, its backend requests in a row at 10 s each.
 * Before that the request may wait for the visitor's other requests (a
 * wishlist read, another tab's order), and that wait has no limit here: a
 * write given up may still land later. `unansweredWrites()` counts them;
 * the order button then asks for the selection behind them (`?settled=1`).
 */

/** A write: at most five in a row (a dish with extras) and a lock's pause. */
export const WRITE_LIMIT_MS = 60_000;
/** The shipping or payment method: two in a row. */
export const SELECTION_LIMIT_MS = 30_000;
/** The payment retry: the order, its new method, the order, the payment. */
export const PAYMENT_LIMIT_MS = 90_000;
/**
 * The order. The server works on it for at most 310 s
 * (`test/unit/orderLimit.spec.ts` measures it), each backend request at its
 * deadline of 10 s (`REQUEST_TIMEOUT_MS`), the order's at 60 s
 * (`ORDER_TIMEOUT_MS`):
 *
 * -  50 s before the order: the cart (2), the switch, the selection, the
 *   opening hours and shipping methods
 * -  90 s the order and reading it (3)
 * - 160 s looking for an order without an answer: 30 s of pauses, six looks
 *   of 20 s, one of them 10 s longer (`pollDelaysMs` in
 *   `server/utils/orderPlacement.ts`)
 * -  10 s the payment
 *
 * A Shopware that falls silent on the order is answered after 150 s and
 * the checks before.
 */
export const ORDER_LIMIT_MS = 330_000;
/**
 * An earlier order again (#674), at most 120 s when every request takes its
 * 10 s: about 70 s for the order, the menu and the cart
 * (`test/unit/orderAgain.spec.ts` measures it), 10 s to look what became of
 * a write without an answer, 40 s to take dishes back (`TAKE_BACK_MS` in
 * `server/utils/orderAgain.ts` and the last one). The rest is for a locked
 * cart.
 */
export const ORDER_AGAIN_LIMIT_MS = 150_000;
/** The start of a session: no backend is asked. */
export const SESSION_LIMIT_MS = 10_000;
/**
 * The payment methods: the backend's two requests side by side. Shorter
 * than other reads, since no method can be picked meanwhile.
 */
export const PAYMENT_LIST_LIMIT_MS = 12_000;
/** A read that a write or the order button waits for: two in a row. */
export const READ_LIMIT_MS = 30_000;

/**
 * `request`'s answer, or a TimeoutError after `ms`; the request is then
 * aborted. The limit covers the answer's body and every retry inside
 * (ofetch's `timeout` ends with the headers).
 */
export async function answeredWithin<T>(
  ms: number,
  request: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = Object.assign(new Error("No answer in time."), {
        name: "TimeoutError",
      });
      reject(error);
      controller.abort(error);
    }, ms);
  });
  try {
    return await Promise.race([request(controller.signal), limit]);
  } finally {
    clearTimeout(timer);
  }
}

/** Names one press of a button, so the server knows it when it is repeated. */
export const newAttemptId = (): string =>
  globalThis.crypto?.randomUUID?.() ??
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

let unanswered = 0;

/**
 * How many writes ended without an answer of the BFF so far (given up, the
 * connection lost, a proxy's error): each may still be landing.
 */
export const unansweredWrites = (): number => unanswered;

/** A BFF request that ends after `ms` without an answer: every write. */
export const limitedFetch = <T>(
  path: string,
  options: {
    method?: "POST" | "PATCH" | "DELETE";
    body?: Record<string, unknown>;
    keepalive?: boolean;
  } = {},
  ms: number = WRITE_LIMIT_MS,
): Promise<T> =>
  answeredWithin(
    ms,
    // the routes answer domain types; Nitro's route typing does not know them
    (signal) => $fetch(path, { ...options, signal }) as Promise<T>,
  ).catch((error) => {
    if (!domainErrorCode(error)) unanswered++;
    throw error;
  });

/** The domain error code of a failed BFF request (`data.code`), if any. */
export function domainErrorCode(error: unknown): string | undefined {
  const value = error as {
    data?: { data?: { code?: unknown }; code?: unknown };
  } | null;
  const code = value?.data?.data?.code ?? value?.data?.code;
  return typeof code === "string" ? code : undefined;
}

/** The details of a failed BFF request's domain error (`data.details`). */
export function domainErrorDetails(error: unknown): Record<string, unknown> {
  const value = error as {
    data?: { data?: { details?: unknown }; details?: unknown };
  } | null;
  const details = value?.data?.data?.details ?? value?.data?.details;
  return details && typeof details === "object"
    ? (details as Record<string, unknown>)
    : {};
}

export const isStaleSession = (error: unknown): boolean =>
  domainErrorCode(error) === "stale_session";

/** Sends `request`, again (twice at most) after an outdated session. */
export async function withStaleRetry<T>(request: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await request();
    } catch (error) {
      if (!isStaleSession(error) || attempt >= STALE_RETRIES) throw error;
      await new Promise((resolve) => setTimeout(resolve, STALE_RETRY_MS));
    }
  }
}

// Module-level, so the whole page shares it. On the server this state
// would span unrelated requests, so server-side writes bypass it.
let writes: Promise<unknown> = Promise.resolve();
let failures = 0;

/**
 * Runs a BFF write after every write sent before it has its answer (ADR
 * 0001, step 5): the first write of a new visitor gets the session cookie
 * with its answer, and a second write sent before that answer would start
 * a second session (the later cookie wins, the other write's state is
 * lost). Cart, vouchers, the checkout's methods, the guest, addresses, the
 * order and the payment all go through it. A failed write does not stop
 * the next one.
 */
export function queuedWrite<T>(task: () => Promise<T>): Promise<T> {
  if (import.meta.server) return task();
  const result = writes.then(task, task);
  writes = result.catch(() => {
    failures++;
  });
  return result;
}

/**
 * The newest write of the queue: settled (it never rejects) once every
 * write sent so far has its answer, and another promise as soon as a new
 * one is sent. Not to be awaited inside a queued write (it waits for it).
 */
export const newestWrite = (): Promise<unknown> => writes;

/**
 * How many writes of the queue have failed so far: whoever waited for
 * `newestWrite()` sees from it whether what the guest changed was saved.
 */
export const failedWrites = (): number => failures;

const CART_WRITE_KEY = "shopbite-cart-write";

/**
 * Notes a cart write in the tab: a full navigation right after it loads
 * the next page while the write (`keepalive`) may still be landing.
 */
export function noteCartWrite(): void {
  try {
    sessionStorage.setItem(CART_WRITE_KEY, String(Date.now()));
  } catch {
    // no storage (private mode): the next page does not look again
  }
}

/** Whether this tab wrote to the cart within the last `ms`. */
export function cartWrittenWithin(ms: number): boolean {
  try {
    const at = Number(sessionStorage.getItem(CART_WRITE_KEY));
    return Number.isFinite(at) && at > 0 && Date.now() - at <= ms;
  } catch {
    return false;
  }
}
