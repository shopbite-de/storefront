/**
 * Somebody has left this device: a real logout, or a deleted account. What
 * the browser still has of their table requests goes with it, in every tab:
 * each such event leaves another mark, which says nothing but that, and
 * whatever was kept under an older one is dropped. In the entry chunk, so it
 * is small.
 */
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
    sessionStorage.removeItem(TABLE_ATTEMPT_KEY);
    localStorage.setItem(TABLES_LEFT_KEY, mark);
  } catch {
    // no storage: nothing was kept either
  }
}

export function hasTableAttempt(): boolean {
  try {
    return !!sessionStorage.getItem(TABLE_ATTEMPT_KEY);
  } catch {
    return false;
  }
}
