import type { Id, Reorder } from "../../shared/domain";

/** What the last "order again" did; the cart sheet shows it until it closes. */
export const useOrderAgainResult = () => ({
  result: useState<Reorder | null>("order-again-result", () => null),
});

/** Why it failed: for good, or `unknown` (then the same press goes on). */
export type OrderAgainFailure = "unknown" | "logged_out" | "not_found";

const attemptKey = (orderId: Id) => `shopbite-order-again-${orderId}`;
/**
 * After this a press is a new one. The server knows an attempt for 30
 * minutes after its last request (`ATTEMPT_TTL_MS` in
 * `server/utils/orderAgain.ts`); an id it has forgotten must not look like
 * a repetition.
 */
export const ATTEMPT_AGE_MS = 25 * 60_000;
type OpenAttempt = { id: string; at: number };
// where the browser keeps nothing (private mode)
const openAttempts = new Map<Id, OpenAttempt>();

function storedAttempt(orderId: Id): OpenAttempt | undefined {
  try {
    const [id, at] = (sessionStorage.getItem(attemptKey(orderId)) ?? "").split(
      " ",
    );
    return id ? { id, at: Number(at) } : undefined;
  } catch {
    return undefined; // no storage
  }
}

/** The attempt of this order that has no answer yet, else a new one. */
function attemptOf(orderId: Id): string {
  const open = openAttempts.get(orderId) ?? storedAttempt(orderId);
  const age = open ? Date.now() - open.at : NaN;
  const attempt =
    open && age >= 0 && age < ATTEMPT_AGE_MS
      ? open
      : { id: newAttemptId(), at: Date.now() };
  openAttempts.set(orderId, attempt);
  try {
    sessionStorage.setItem(attemptKey(orderId), `${attempt.id} ${attempt.at}`);
  } catch {
    // no storage
  }
  return attempt.id;
}

function endAttempt(orderId: Id) {
  openAttempts.delete(orderId);
  try {
    sessionStorage.removeItem(attemptKey(orderId));
  } catch {
    // no storage
  }
}

/** Whether nobody knows what became of the request. */
const isOpen = (code: string | undefined) =>
  !code || code === "backend_unavailable" || code === "stale_session";

/**
 * One press puts the dishes of an earlier order into the cart again (`POST
 * /api/account/orders/[orderId]/again`, #674) and opens the cart with what
 * became of them. A press that got no answer is repeated with the same
 * attempt id by the next one, also after a reload, so nothing is added
 * twice. One at a time on a page: the second would hide what the first said.
 */
export function useOrderAgain(orderId: Id) {
  const running = useState<Id | null>("order-again-running", () => null);
  const { result } = useOrderAgainResult();
  const { setCart, refresh } = useCartData();
  const { show } = useCartQuickView();
  const failure = ref<OrderAgainFailure | null>(null);

  async function orderAgain() {
    if (running.value) return;
    running.value = orderId;
    failure.value = null;
    const attemptId = attemptOf(orderId);
    try {
      const answer = await queuedWrite(() =>
        withStaleRetry(() => {
          // as for a dish of the menu: it also lands when the guest leaves
          noteCartWrite();
          return limitedFetch<Reorder>(
            `/api/account/orders/${encodeURIComponent(orderId)}/again`,
            { method: "POST", body: { attemptId }, keepalive: true },
            ORDER_AGAIN_LIMIT_MS,
          );
        }),
      );
      endAttempt(orderId);
      setCart(answer.cart, {
        reordered: answer.lines.map(({ dishId }) => dishId),
        quantity: answer.lines
          .flatMap(({ added, changed }) => [
            added,
            ...changed.map(({ quantity }) => quantity),
          ])
          .reduce((sum, quantity) => sum + quantity, 0),
      });
      result.value = answer;
      await show();
    } catch (error) {
      const code = domainErrorCode(error);
      console.error("[order-again]", code ?? "no answer");
      if (!isOpen(code)) endAttempt(orderId);
      failure.value =
        code === "unauthenticated"
          ? "logged_out"
          : code === "not_found"
            ? "not_found"
            : "unknown";
      // it may have landed: the page shows the cart as it is
      refresh().catch(() => {});
    } finally {
      running.value = null;
    }
  }

  return {
    orderAgain,
    isRunning: computed(() => running.value === orderId),
    /** Another order of the page is being ordered again. */
    isWaiting: computed(
      () => running.value !== null && running.value !== orderId,
    ),
    failure: computed(() => failure.value),
  };
}
