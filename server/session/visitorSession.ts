import { randomBytes } from "node:crypto";
import type { SessionState } from "../ports";
import type { Sealer } from "./seal";

/** The cookies of one request and its answer. */
export interface CookieJar {
  get(name: string): string | undefined;
  /** Sets the session cookie (HttpOnly, SameSite=Lax; Secure on https). */
  write(name: string, value: string, maxAgeSeconds: number): void;
  remove(name: string): void;
}

/**
 * A backend's view of the session; `create` allows the first write.
 * `extend: false` leaves the daily extension of the cookie (and its new
 * seal after a password rotation) to the visitor's other requests: for a
 * read an open page repeats for hours. An extension keeps the version, so
 * one on its way back would replace the newer cookie another tab's login
 * has set meanwhile.
 */
export type ScopeOptions = Readonly<{ create: boolean; extend?: boolean }>;

/**
 * What the sealed cookie carries: the session's id (`sid`, random, stays
 * the same for the session), its version (`ver`, raised by every change of
 * a state), when it was sealed (`t`, ms) and one opaque state per adapter.
 */
type Payload = Readonly<{
  v: 1;
  sid: string;
  ver: number;
  t: number;
  s: Readonly<Record<string, string>>;
}>;

/** Versions a session can reach; anything above is not ours. */
const MAX_VERSION = 1_000_000;
/** Clocks of several instances may differ this much. */
const CLOCK_SKEW_MS = 300_000;
/**
 * How long a cookie older than the newest version counts as outdated:
 * long enough for the answer that carried the newer cookie to reach the
 * browser. A browser still sending the older cookie after that never got
 * the newer one (an answer that sealed it was lost or overtaken by an
 * older cookie, e.g. the daily extension of a parallel request); its next
 * write takes its own cookie up again under a newer version.
 */
export const STALE_GRACE_MS = 10_000;

function isPayload(value: unknown, now: number): value is Payload {
  const payload = value as Payload | null;
  return (
    !!payload &&
    typeof payload === "object" &&
    payload.v === 1 &&
    typeof payload.sid === "string" &&
    payload.sid.length > 0 &&
    payload.sid.length <= 64 &&
    Number.isInteger(payload.ver) &&
    payload.ver >= 1 &&
    payload.ver <= MAX_VERSION &&
    typeof payload.t === "number" &&
    payload.t <= now + CLOCK_SKEW_MS &&
    !!payload.s &&
    typeof payload.s === "object" &&
    Object.values(payload.s).every((state) => typeof state === "string")
  );
}

/**
 * The process's knowledge of the sessions it saw: the newest version of
 * each and since when it is the newest (bounded, least recently used first
 * out) and a lock per session. A request whose cookie is older than the
 * newest version this process sealed carries an outdated session (a
 * parallel request replaced it).
 */
export interface SessionRegistry {
  newest(sid: string): number | undefined;
  /** When (ms) the newest version was noted. */
  newestSince(sid: string): number | undefined;
  /** Notes a version at `at` (ms); an older one never replaces a newer one. */
  note(sid: string, ver: number, at: number): void;
  /**
   * A state was forgotten with this version (a logout): an older cookie of
   * the session, wherever it was kept, no longer has it in this process.
   */
  forget(sid: string, name: string, ver: number): void;
  /** The session's first request here in more than a day. */
  isFirstOfDay(sid: string, at: number): boolean;
  /** Whether a cookie of this version still has the state. */
  has(sid: string, name: string, ver: number): boolean;
  exclusive<T>(sid: string, task: () => Promise<T>): Promise<T>;
  size(): number;
}

export function createSessionRegistry(options: {
  maxEntries: number;
}): SessionRegistry {
  const versions = new Map<
    string,
    {
      ver: number;
      at: number;
      forgotten?: Record<string, number>;
      visit?: number;
    }
  >();
  const locks = new Map<string, Promise<unknown>>();
  return {
    newest: (sid) => versions.get(sid)?.ver,
    newestSince: (sid) => versions.get(sid)?.at,
    note: (sid, ver, at) => {
      const known = versions.get(sid);
      versions.delete(sid);
      versions.set(
        sid,
        known && known.ver >= ver ? known : { ...known, ver, at },
      );
      while (versions.size > options.maxEntries) {
        versions.delete(versions.keys().next().value!);
      }
    },
    forget: (sid, name, ver) => {
      const known = versions.get(sid);
      if (known) known.forgotten = { ...known.forgotten, [name]: ver };
    },
    isFirstOfDay: (sid, at) => {
      const known = versions.get(sid);
      if (!known || at - (known.visit ?? -Infinity) <= TOUCH_AFTER_MS) {
        return false;
      }
      known.visit = at;
      return true;
    },
    has: (sid, name, ver) => ver >= (versions.get(sid)?.forgotten?.[name] ?? 0),
    exclusive: <T>(sid: string, task: () => Promise<T>): Promise<T> => {
      const before = locks.get(sid) ?? Promise.resolve();
      const run = before.then(task, task);
      const settled = run.then(
        () => {},
        () => {},
      );
      locks.set(sid, settled);
      void settled.then(() => {
        if (locks.get(sid) === settled) locks.delete(sid);
      });
      return run;
    },
    size: () => versions.size,
  };
}

/**
 * The storefront session of one request (ADR 0001, step 4).
 *
 * - The cookie carries the states sealed (encrypted and authenticated,
 *   `seal.ts`): no server-side storage, so sessions survive restarts and
 *   deploys, and visitors without one cost nothing.
 * - A session is created by the first state an adapter writes (`create`).
 * - Every change of a state seals a new value with a higher version; a
 *   planted or leaked old value never carries the new state (fixation).
 * - A cookie is only set when this request changed a state (or extends
 *   the session once a day), so a request that changed nothing never
 *   overwrites a newer cookie.
 * - A request whose cookie is older than the newest version this process
 *   sealed is stale: its writes are dropped (`isStale()` lets routes answer
 *   409 before they act). Writes of one visitor run one after the other
 *   in `exclusive`. Only for `STALE_GRACE_MS` after that version: a write
 *   route still bringing the older cookie later takes it up again
 *   (`isStale()` seals it under a newer version and answers false), so a
 *   browser that never got the newer cookie is not shut out for good.
 * - A state forgotten here (logout) is gone from older copies of the
 *   cookie too, as long as this process runs.
 * - An expired, foreign or malformed cookie is a new visitor.
 */
export interface VisitorSession {
  scope(adapter: string, options: ScopeOptions): SessionState;
  /** Runs `task` after the other exclusive tasks of this visitor. */
  exclusive<T>(task: () => Promise<T>): Promise<T>;
  /**
   * The request's cookie is older than a state this process sealed within
   * `STALE_GRACE_MS`. Asked by write routes before they act: a cookie
   * outdated for longer is taken up again under a newer version.
   */
  isStale(): Promise<boolean>;
  /**
   * The session's id (the same over all its versions), null for a visitor
   * without a session. Never sent to the browser or a backend.
   */
  id(): Promise<string | null>;
  /**
   * Whether the backend is to be told of this visit: true once, for the
   * first one of a day's requests that asks. Any request that extended the
   * session may ask, since several bring the same cookie (a page and what
   * it loads); one that does not ask leaves it to the others.
   */
  takeVisit(): boolean;
  /**
   * Takes over a backend token that an older storefront kept in a cookie
   * the browser could read (the Shopware layer's `sw-context-token`), once:
   * without a session it becomes the adapter's state; the cookie is
   * deleted either way.
   */
  migrateLegacyCookie(cookie: string, adapter: string): Promise<void>;
}

/** What a backend token of an older storefront may look like. */
const LEGACY_TOKEN = /^[A-Za-z0-9_-]{8,128}$/;

/** A returning visitor's session is extended at most once a day. */
const TOUCH_AFTER_MS = 86_400_000;

/** Cookies longer than this are not ours. */
const MAX_COOKIE = 2048;

export function createVisitorSession(options: {
  sealer: Sealer;
  registry: SessionRegistry;
  cookies: CookieJar;
  cookieName: string;
  maxAgeSeconds: number;
  now?: () => number;
}): VisitorSession {
  const { sealer, registry, cookies, cookieName, maxAgeSeconds } = options;
  const now = options.now ?? Date.now;
  let loaded: Promise<Payload | null> | null = null;
  /** The session as this request knows it, after its own writes. */
  let current: Payload | null = null;
  let stale = false;
  let extended = false;

  /** Inside this visitor's `exclusive`: the lock is held already. */
  let holding = false;
  const locked = <T>(sid: string, task: () => Promise<T>) =>
    holding ? task() : registry.exclusive(sid, task);

  const seal = (payload: Payload) =>
    cookies.write(cookieName, sealer.seal(payload), maxAgeSeconds);

  const outdated = (payload: Payload) =>
    (registry.newest(payload.sid) ?? 0) > payload.ver;

  function load(extend = true): Promise<Payload | null> {
    loaded ??= (async () => {
      const value = cookies.get(cookieName);
      if (!value || value.length > MAX_COOKIE) return null;
      const sealed = sealer.unseal(value);
      if (!isPayload(sealed, now())) return null;
      if (now() - sealed.t > maxAgeSeconds * 1000) return null;
      const payload: Payload = {
        ...sealed,
        s: Object.fromEntries(
          Object.entries(sealed.s).filter(([name]) =>
            registry.has(sealed.sid, name, sealed.ver),
          ),
        ),
      };
      if (outdated(payload)) {
        stale = true;
      } else {
        registry.note(payload.sid, payload.ver, now());
        // extended once a day; a cookie of a previous password is sealed
        // with the current one at once, so a rotation completes
        if (
          extend &&
          (now() - payload.t > TOUCH_AFTER_MS || !sealer.isCurrent(value))
        ) {
          current = { ...payload, t: now() };
          seal(current);
          extended = true;
          return current;
        }
      }
      current = payload;
      return payload;
    })();
    return loaded;
  }

  function start(adapter: string, state: string) {
    current = {
      v: 1,
      sid: randomBytes(16).toString("base64url"),
      ver: 1,
      t: now(),
      s: { [adapter]: state },
    };
    registry.note(current.sid, current.ver, now());
    loaded = Promise.resolve(current);
    seal(current);
  }

  function scope(
    adapter: string,
    { create, extend }: ScopeOptions,
  ): SessionState {
    return {
      read: async () => {
        await load(extend);
        return current?.s[adapter];
      },
      write: async (state) => {
        await load(extend);
        const base = current;
        if (!base) {
          if (state !== undefined && create && !stale) start(adapter, state);
          return;
        }
        await locked(base.sid, async () => {
          const payload = current;
          if (!payload) return;
          if (outdated(payload)) {
            // a parallel request replaced the session: its state wins
            stale = true;
            return;
          }
          if (payload.s[adapter] === state) return;
          const states = Object.fromEntries([
            ...Object.entries(payload.s).filter(([name]) => name !== adapter),
            ...(state === undefined ? [] : [[adapter, state]]),
          ]);
          const next: Payload = {
            ...payload,
            ver: payload.ver + 1,
            t: now(),
            s: states,
          };
          registry.note(next.sid, next.ver, now());
          if (state === undefined) registry.forget(next.sid, adapter, next.ver);
          if (Object.keys(states).length === 0) {
            cookies.remove(cookieName);
            current = null;
            return;
          }
          current = next;
          seal(next);
        });
      },
    };
  }

  return {
    scope,
    isStale: async () => {
      await load();
      if (current && outdated(current)) {
        const since = registry.newestSince(current.sid) ?? 0;
        if (now() - since < STALE_GRACE_MS) {
          stale = true;
        } else {
          // the newer cookie never reached this browser: its own state
          // goes on under a version above the newest
          current = {
            ...current,
            ver: (registry.newest(current.sid) ?? current.ver) + 1,
            t: now(),
          };
          registry.note(current.sid, current.ver, now());
          seal(current);
          stale = false;
        }
      }
      return stale;
    },
    id: async () => {
      await load();
      return current?.sid ?? null;
    },
    takeVisit: () =>
      extended && !!current && registry.isFirstOfDay(current.sid, now()),
    exclusive: async (task) => {
      const payload = await load();
      if (!payload || holding) return task();
      return registry.exclusive(payload.sid, async () => {
        holding = true;
        try {
          return await task();
        } finally {
          holding = false;
        }
      });
    },
    migrateLegacyCookie: async (cookie, adapter) => {
      const token = cookies.get(cookie);
      if (token === undefined) return;
      cookies.remove(cookie);
      if (!LEGACY_TOKEN.test(token)) return;
      if (await load()) return;
      if (!stale) start(adapter, token);
    },
  };
}
