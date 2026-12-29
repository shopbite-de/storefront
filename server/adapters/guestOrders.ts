import type { Id } from "../../shared/domain";
import type { BackendSession } from "../ports";

/**
 * The proofs a browser keeps for the orders its guests placed (#700), in
 * `BackendSession.guestOrders`: a backend forgets a guest long before an
 * order for a later day is due, and this is what it is asked with then.
 *
 * - Only a browser in which a guest has given their details keeps any
 *   (`begin`): an account's orders are opened by the login alone.
 * - Each opens one order, to read, until a day after it was due.
 * - A login, a new account and a logout end them all (`end`).
 */
const DAY_MS = 86_400_000;

/**
 * The cookie holds the visitor's whole session and is refused above 2 KB
 * (`MAX_COOKIE`): this leaves room for the rest. Four to seven orders,
 * fewer with very long e-mail addresses; those due first make room.
 */
const MAX_BYTES = 1000;

/** `until` in seconds, then what this backend asks for. */
type Proof = readonly [id: Id, until: number, ...secret: string[]];

function parse(state: string | undefined): Proof[] {
  try {
    const proofs: unknown = JSON.parse(state ?? "[]");
    return Array.isArray(proofs) ? (proofs as Proof[]) : [];
  } catch {
    return [];
  }
}

/** As the cookie holds it: a text within the session's JSON. */
const bytesOf = (state: string) => Buffer.byteLength(JSON.stringify(state));

/** Until when the page of an order opens. `dueAt`: only of a later day's. */
function validUntil(placedAt: Date, dueAt: Date | null): number {
  // an order of today is due within a day of being placed
  const due = dueAt?.getTime() ?? placedAt.getTime() + DAY_MS;
  return Math.ceil((due + DAY_MS) / 1000);
}

export const guestOrders = {
  /** A guest has given their details in this browser. */
  async begin({ guestOrders }: BackendSession): Promise<void> {
    if ((await guestOrders.read()) === undefined) await guestOrders.write("[]");
  },

  /** Keeps the proof of an order this browser's guest has just been shown. */
  async keep(
    { guestOrders }: BackendSession,
    order: Readonly<{ id: Id; placedAt: Date; dueAt: Date | null }>,
    secret: readonly string[],
  ): Promise<void> {
    const state = await guestOrders.read();
    if (state === undefined) return;
    const known = parse(state);
    if (known.some(([id]) => id === order.id)) return;
    const proofs = [
      ...known,
      [order.id, validUntil(order.placedAt, order.dueAt), ...secret] as Proof,
    ]
      .filter(([, until]) => until * 1000 > Date.now())
      .sort((a, b) => a[1] - b[1]);
    while (bytesOf(JSON.stringify(proofs)) > MAX_BYTES) proofs.shift();
    await guestOrders.write(JSON.stringify(proofs));
  },

  /** What opens the order, undefined without a proof that still holds. */
  async secretOf(
    { guestOrders }: BackendSession,
    orderId: Id,
  ): Promise<readonly string[] | undefined> {
    const proof = parse(await guestOrders.read()).find(
      ([id]) => id === orderId,
    );
    if (!proof || proof[1] * 1000 <= Date.now()) return undefined;
    return proof.slice(2) as string[];
  },

  end: ({ guestOrders }: BackendSession): Promise<void> =>
    guestOrders.write(undefined),
};
