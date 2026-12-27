import { randomUUID } from "node:crypto";
import { isDomainError, type CartRevision } from "../../shared/domain";
import type { BackendSession } from "../ports";

/**
 * Tells a change the guest made to the cart from one the shop made (#660).
 *
 * A backend says that it took a sold-out dish out of a cart only once, to
 * whichever request calculates the cart first, so the browser compares the
 * cart it showed last with the one now answered. That is only right when no
 * guest changed the cart in between: every write through the storefront
 * (this tab, another tab, an order) gives the cart a new revision, and an
 * answer names its own and the one it `follows`.
 *
 * Kept per cart (the backend's session state) and process, bounded, least
 * recently used first out. Whatever it does not know (a restart, another
 * process, a write that got no answer and may still land) becomes a
 * revision nobody has seen: a message may be missing then, but a guest's
 * own change is never told as the shop's.
 */
type Entry = {
  revision: string;
  /** Writes on their way to the backend. */
  running: number;
  /** Until then a write without an answer may still land (ms). */
  unsettledUntil: number;
};

const unknown = (): CartRevision => ({
  revision: randomUUID(),
  follows: randomUUID(),
});

/** The write may have reached the backend although it failed. */
const mayHaveLanded = (error: unknown) =>
  !isDomainError(error) ||
  isDomainError(error, "backend_unavailable") ||
  isDomainError(error, "order_status_unknown");

export function createCartRevisions(
  options: {
    maxEntries?: number;
    unsettledMs?: number;
    now?: () => number;
  } = {},
) {
  const maxEntries = options.maxEntries ?? 50_000;
  const unsettledMs = options.unsettledMs ?? 5 * 60_000;
  const now = options.now ?? Date.now;
  const entries = new Map<string, Entry>();

  function put(key: string, entry: Entry): Entry {
    entries.delete(key);
    entries.set(key, entry);
    while (entries.size > maxEntries) {
      entries.delete(entries.keys().next().value!);
    }
    return entry;
  }

  const entryOf = (key: string) =>
    put(
      key,
      entries.get(key) ?? {
        revision: randomUUID(),
        running: 0,
        unsettledUntil: 0,
      },
    );

  const isCalm = (entry: Entry) =>
    entry.running === 0 && entry.unsettledUntil <= now();

  /** A read of the cart: it follows its own revision. */
  async function read<T extends object>(
    session: BackendSession,
    run: () => Promise<T>,
  ): Promise<T & CartRevision> {
    const key = await session.read();
    if (!key) return { ...(await run()), revision: null, follows: null };
    const entry = entryOf(key);
    const { revision } = entry;
    const wasCalm = isCalm(entry);
    const answer = await run();
    const isSame =
      wasCalm &&
      isCalm(entry) &&
      entry.revision === revision &&
      (await session.read()) === key;
    return {
      ...answer,
      ...(isSame ? { revision, follows: revision } : unknown()),
    };
  }

  async function track<T>(
    session: BackendSession,
    run: () => Promise<T>,
  ): Promise<{ answer: T; revision: CartRevision }> {
    const key = await session.read();
    const entry = key ? entryOf(key) : undefined;
    const before = entry?.revision;
    const follows = !entry ? null : isCalm(entry) ? before! : randomUUID();
    const mine = randomUUID();
    if (entry) {
      entry.running++;
      entry.revision = mine;
    }
    let answer: T;
    try {
      answer = await run();
    } catch (error) {
      if (entry) {
        if (mayHaveLanded(error)) entry.unsettledUntil = now() + unsettledMs;
        // refused: the cart is still the guest's of before
        else if (entry.revision === mine) entry.revision = before!;
      }
      throw error;
    } finally {
      if (entry) entry.running--;
    }
    const after = await session.read();
    if (!after) return { answer, revision: unknown() };
    // the first write gives the session its state, a backend may replace it
    if (after !== key) {
      put(after, { revision: mine, running: 0, unsettledUntil: 0 });
      return { answer, revision: { revision: mine, follows } };
    }
    return {
      answer,
      revision:
        isCalm(entry!) && entry!.revision === mine
          ? { revision: mine, follows }
          : unknown(),
    };
  }

  /** A guest's write to the cart, answered with the cart. */
  async function write<T extends object>(
    session: BackendSession,
    run: () => Promise<T>,
  ): Promise<T & CartRevision> {
    const { answer, revision } = await track(session, run);
    return { ...answer, ...revision };
  }

  /** A guest's request that changes the cart but answers something else. */
  const change = async <T>(session: BackendSession, run: () => Promise<T>) =>
    (await track(session, run)).answer;

  /**
   * A request that replaces the session's state but keeps the cart (a guest
   * saves their details): the new state goes on with the revision.
   */
  async function keep<T>(
    session: BackendSession,
    run: () => Promise<T>,
  ): Promise<T> {
    const key = await session.read();
    const answer = await run();
    const after = await session.read();
    const entry = key ? entries.get(key) : undefined;
    if (entry && after && after !== key) put(after, entry);
    return answer;
  }

  return { read, write, change, keep, size: () => entries.size };
}

export const cartRevisions = createCartRevisions();
