/**
 * What the worker knows of the tables this device gets messages about: where
 * a tap leads to. Only ids, which open nothing without the device's cookies or
 * the login; never the code of a link, a name or a day. One record, so that
 * every change is one transaction, also next to another tab's.
 */
export type KnownTable = Readonly<{
  /** Its id among those the device keeps, or in the customer's account. */
  id: string;
  kind: "kept" | "account";
  /** Whose account it is in. */
  customer?: string;
  /** Its name in the messages. */
  reference: string;
  /** From then on it is forgotten (ms). */
  until: number;
  /** When the newest answer was sent (ms). */
  newest: number;
}>;

export type Known = Readonly<{
  tables: readonly KnownTable[];
  /** The restaurant's key the browser has subscribed with. */
  key: string | null;
}>;

export interface Memory {
  read(): Promise<Known>;
  /** Changes it in one go; answers what `change` has made of it. */
  change(change: (known: Known) => Known): Promise<Known>;
}

export const NOTHING: Known = { tables: [], key: null };

const withoutPast = ({ tables, key }: Known, now: number): Known => ({
  key,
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
