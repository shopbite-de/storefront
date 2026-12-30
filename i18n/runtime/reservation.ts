import { messages as late } from "#shopbite-late-messages";
import { messages } from "#shopbite-messages";

/**
 * Adds the messages `reservation.*` (LATE_AREAS): called first by each page
 * and lazy component that shows them, so they are in those chunks only. A
 * call, because the server's bundle drops an import for its effect alone.
 */
export function addReservationMessages(): void {
  const all = messages as Record<string, Record<string, unknown>>;
  for (const [code, areas] of Object.entries(late)) {
    Object.assign((all[code] ??= {}), areas);
  }
}
