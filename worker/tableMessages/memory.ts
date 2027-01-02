/**
 * What the worker knows of the tables this device gets messages about: where
 * a tap leads to. Only ids, which open nothing without the device's cookies or
 * the login; never the code of a link, a name or a day. One record, so that
 * every change is one transaction, also next to another tab's.
 */
export type KnownTable = Readonly<{
  /**
   * The ways to it, one or both: its id among those the device keeps, and in
   * the account of `customer`. Where there are both, the kept one goes first,
   * because it needs no login, whichever page looked last.
   */
  kept?: string;
  account?: string;
  customer?: string;
  /** Its name in the messages. */
  reference: string;
  /** From then on it is forgotten (ms). */
  until: number;
  /** When the newest answer was sent (ms). */
  newest: number;
  /** When the newest reminder was sent (ms). */
  reminded?: number;
}>;

export type Known = Readonly<{
  tables: readonly KnownTable[];
  /** The restaurant's key the browser has subscribed with. */
  key: string | null;
  /**
   * A table is being sent to the shop. Still so at the next request: the
   * worker was stopped in the middle, and the shop may have one that is not
   * among these.
   */
  isStarting?: boolean;
}>;

export interface Memory {
  read(): Promise<Known>;
  /** Changes it in one go; answers what `change` has made of it. */
  change(change: (known: Known) => Known): Promise<Known>;
}

export const NOTHING: Known = { tables: [], key: null };

const withoutPast = ({ tables, ...known }: Known, now: number): Known => ({
  ...known,
  tables: tables.filter(({ until }) => until > now),
});

const NAME = "shopbite-table-messages";

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

export function browserMemory(
  factory: IDBFactory,
  now: () => number = Date.now,
): Memory {
  async function open(): Promise<IDBDatabase> {
    const request = factory.open(NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(NAME);
    return done(request);
  }
  async function change(how: (known: Known) => Known): Promise<Known> {
    const db = await open();
    try {
      const store = db.transaction(NAME, "readwrite").objectStore(NAME);
      const known = (await done(store.get(NAME))) as Known | undefined;
      const next = how(withoutPast(known ?? NOTHING, now()));
      await done(store.put(next, NAME));
      return next;
    } finally {
      db.close();
    }
  }
  return { read: () => change((known) => known), change };
}
