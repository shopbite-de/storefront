/**
 * How long a tab may keep a table request without an answer (#714), and the
 * end of it on a page that did not send it. Apart from the rest, and without
 * the shop's clock, so that a page without such a request loads no byte more.
 */
import { TABLE_ATTEMPT_KEY } from "./tableAttemptKey";

export const KEEP_ATTEMPT_MS = 30 * 60_000;

/** So long name and number may stay; a clock set back gives no more. */
export function ageLeftMs(startedAt: number): number {
  const age = Date.now() - startedAt;
  return age >= 0 ? Math.max(0, KEEP_ATTEMPT_MS - age) : 0;
}

/** Leaves only the start of the visit, once it is time. */
export function followTableAttempt(): void {
  let left = 0;
  try {
    const kept = JSON.parse(sessionStorage.getItem(TABLE_ATTEMPT_KEY) ?? "{}");
    if (!kept.request) return;
    left = ageLeftMs(kept.startedAt);
    if (!left) {
      const lapsed = { lapsed: kept.option?.startsAt };
      sessionStorage.setItem(TABLE_ATTEMPT_KEY, JSON.stringify(lapsed));
    }
  } catch {
    // broken or no storage: the form deals with it
  }
  if (left) setTimeout(followTableAttempt, left);
}
