/**
 * Somebody has left this device: a real logout, or a deleted account. What
 * the browser still has of their table requests goes with it, in every tab:
 * each such event leaves another mark, which says nothing but that, and
 * whatever was kept under an older one is dropped. Of a request without an
 * answer the start of the visit stays, to tell that it may have arrived. In
 * the entry chunk, so it is small.
 */
import type { Id } from "../../shared/domain";
import { TABLE_ATTEMPT_KEY } from "./tableAttemptKey";

export const TABLES_LEFT_KEY = "shopbite-tables-left";
/** Without storage it is known to this page only. */
let mark = "";

export function tablesLeft(): string {
  if (import.meta.server) return "";
  try {
    return localStorage.getItem(TABLES_LEFT_KEY) ?? mark;
  } catch {
    return mark;
  }
}

/** The mark this tab's customer was last read under. */
let seen = tablesLeft();
export const seenTablesLeft = (): string => seen;
export const seeTablesLeft = (now: string): void => {
  seen = now;
};

export function leaveTables(): void {
  seen = mark = `${Date.now()}`;
  try {
    localStorage.setItem(TABLES_LEFT_KEY, mark);
  } catch {
    // no storage: nothing was kept either
  }
  leaveTableAttempt();
}

/** `hasLeft`: for nobody who has logged in since. */
export function leaveTableAttempt(): void {
  try {
    const kept = sessionStorage.getItem(TABLE_ATTEMPT_KEY);
    if (!kept) return;
    sessionStorage.removeItem(TABLE_ATTEMPT_KEY);
    const { option, lapsed = option?.startsAt } = JSON.parse(kept);
    sessionStorage.setItem(
      TABLE_ATTEMPT_KEY,
      JSON.stringify({ lapsed, left: tablesLeft(), hasLeft: true }),
    );
  } catch {
    // broken or no storage: nothing to tell
  }
}

/**
 * `customer` has logged in, with a request of somebody else in this tab: of
 * nobody's, which may be the same guest's, the start of the visit stays to
 * tell that it may have arrived (`tableRequestAttempt.ts`).
 */
export function keepTableAttemptOf(customer: Id): void {
  try {
    const { owner, option, left, request } = JSON.parse(
      sessionStorage.getItem(TABLE_ATTEMPT_KEY) ?? "{}",
    );
    if (!request || owner === customer) return;
    const lapsed = owner ? {} : { lapsed: option.startsAt, left };
    sessionStorage.setItem(TABLE_ATTEMPT_KEY, JSON.stringify(lapsed));
  } catch {
    // broken or no storage: the form deals with it
  }
}
