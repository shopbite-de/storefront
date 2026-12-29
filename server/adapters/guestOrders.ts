import { createHash } from "node:crypto";
import type { Id } from "../../shared/domain";
import type { BackendSession } from "../ports";

/**
 * The proofs a browser keeps for the orders its guest placed (#700), in
 * `BackendSession.guestOrders`: a backend forgets a guest long before an
 * order for a later day is due, and this is what it is asked with then.
 *
 * - Only a browser in which a guest has given their details keeps any
 *   (`begin`): an account's orders are opened by the login alone.
 * - They are one guest's: details with another e-mail address end them.
 * - Each opens one order, to read, until a day after it was due.
 * - A login, a new account and a logout end them all (`end`).
 */
const DAY_MS = 86_400_000;

/**
 * The cookie holds the visitor's whole session and is refused above 2 KB
 * (`MAX_COOKIE`): this leaves room for the rest. Four to seven orders,
 * fewer with very long e-mail addresses.
 */
const MAX_BYTES = 1000;

/** `until` in seconds, then what this backend asks for. */
type Proof = readonly [id: Id, until: number, ...secret: string[]];
/** `guest` tells one e-mail address from another (`markOf`). */
type Kept = Readonly<{ guest: string; orders: readonly Proof[] }>;

function parse(state: string | undefined): Kept | undefined {
  try {
    const kept = JSON.parse(state ?? "null") as Kept | null;
    return kept && Array.isArray(kept.orders) ? kept : undefined;
  } catch {
    return undefined;
  }
}

/** Short, whatever the address: the cookie has little room. */
const markOf = (email: string) =>
  createHash("sha256")
    .update(email.trim().toLowerCase())
    .digest("base64url")
    .slice(0, 22);

/** As the cookie holds it: a text within the session's JSON. */
const isTooLong = (kept: Kept) =>
  Buffer.byteLength(JSON.stringify(JSON.stringify(kept))) > MAX_BYTES;

/** Until when the page of an order opens. `dueAt`: only of a later day's. */
function validUntil(placedAt: Date, dueAt: Date | null): number {
  // an order of today is due within a day of being placed
  const due = dueAt?.getTime() ?? placedAt.getTime() + DAY_MS;
  return Math.ceil((due + DAY_MS) / 1000);
}

/**
 * The proofs in the order they make room for a new one: those of orders
 * already over, the oldest first, then those wished the latest.
 */
function byNeed(orders: readonly Proof[]): Proof[] {
  const isOver = ([, until]: Proof) => until * 1000 - DAY_MS <= Date.now();
  return [
    ...orders.filter(isOver).sort((a, b) => a[1] - b[1]),
    ...orders.filter((proof) => !isOver(proof)).sort((a, b) => b[1] - a[1]),
  ];
}

export const guestOrders = {
  /** A guest has given their details in this browser. */
  async begin(session: BackendSession, email: string): Promise<void> {
    const guest = markOf(email);
    const kept = parse(await session.guestOrders.read());
    if (kept?.guest === guest) return;
    // another guest: older copies of the cookie open nothing either
    if (kept) await guestOrders.end(session);
    await session.guestOrders.write(JSON.stringify({ guest, orders: [] }));
  },

  /** Keeps the proof of an order this browser's guest has just been shown. */
  async keep(
    session: BackendSession,
    order: Readonly<{ id: Id; placedAt: Date; dueAt: Date | null }>,
    secret: readonly string[],
  ): Promise<void> {
    const kept = parse(await session.guestOrders.read());
    if (!kept || kept.orders.some(([id]) => id === order.id)) return;
    const { guest } = kept;
    const added: Proof = [
      order.id,
      validUntil(order.placedAt, order.dueAt),
      ...secret,
    ];
    const others = byNeed(
      kept.orders.filter(([, until]) => until * 1000 > Date.now()),
    );
    while (others.length && isTooLong({ guest, orders: [...others, added] })) {
      others.shift();
    }
    await session.guestOrders.write(
      JSON.stringify({ guest, orders: [...others, added] }),
    );
  },

  /** What opens the order, undefined without a proof that still holds. */
  async secretOf(
    session: BackendSession,
    orderId: Id,
  ): Promise<readonly string[] | undefined> {
    const proof = parse(await session.guestOrders.read())?.orders.find(
      ([id]) => id === orderId,
    );
    if (!proof || proof[1] * 1000 <= Date.now()) return undefined;
    return proof.slice(2) as string[];
  },

  end: (session: BackendSession): Promise<void> =>
    session.guestOrders.write(undefined),
};
