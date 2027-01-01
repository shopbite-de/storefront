/**
 * How long a tab may keep a table request without an answer (#714), and the
 * end of it on a page that did not send it. Apart from the rest, and without
 * the shop's clock, so that a page without such a request loads no byte more.
 */
import { TABLE_ATTEMPT_KEY } from "./tableAttemptKey";
import { TABLES_LEFT_KEY, tablesLeft } from "./tablesLeft";

export const KEEP_ATTEMPT_MS = 30 * 60_000;

/** So long name and number may stay; a clock set back gives no more. */
export function ageLeftMs(startedAt: number): number {
  const age = Date.now() - startedAt;
  return age >= 0 ? Math.max(0, KEEP_ATTEMPT_MS - age) : 0;
}

/** Somebody may have left in another tab; also after a page was put aside. */
export function onTablesLeft(then: () => void): () => void {
  const hear = (event: Event) => {
    const { key = null } = event as StorageEvent;
    if (key === null || key === TABLES_LEFT_KEY) then();
  };
  window.addEventListener("storage", hear);
  window.addEventListener("pageshow", hear);
  return () => {
    window.removeEventListener("storage", hear);
    window.removeEventListener("pageshow", hear);
  };
}

let isHeard = false;
/** The attempt goes as soon as another tab says so, whatever page is open. */
export function dropWhenLeft(): void {
  if (isHeard) return;
  isHeard = true;
  onTablesLeft(() => {
    try {
      const kept = sessionStorage.getItem(TABLE_ATTEMPT_KEY);
      if (kept && (JSON.parse(kept).left ?? "") !== tablesLeft()) {
        sessionStorage.removeItem(TABLE_ATTEMPT_KEY);
      }
    } catch {
      // broken or no storage: the form deals with it
    }
  });
}

/** Leaves only the start of the visit, once it is time. */
export function followTableAttempt(): void {
  dropWhenLeft();
  let wait = 0;
  try {
    const kept = JSON.parse(sessionStorage.getItem(TABLE_ATTEMPT_KEY) ?? "{}");
    const { request, startedAt, option, left = "" } = kept;
    if (left !== tablesLeft()) {
      return sessionStorage.removeItem(TABLE_ATTEMPT_KEY);
    }
    if (!request) return;
    wait = ageLeftMs(startedAt);
    if (!wait) {
      const lapsed = { lapsed: option?.startsAt, left };
      sessionStorage.setItem(TABLE_ATTEMPT_KEY, JSON.stringify(lapsed));
    }
  } catch {
    // broken or no storage: the form deals with it
  }
  if (wait) setTimeout(followTableAttempt, wait);
}
