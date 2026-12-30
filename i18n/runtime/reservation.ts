import { messages as late } from "#shopbite-late-messages";
import { messages } from "#shopbite-messages";

/*
 * Adds the messages `reservation.*` (LATE_AREAS): imported by each page and
 * lazy component that shows them, so they are in those chunks only.
 */
const all = messages as Record<string, Record<string, unknown>>;
for (const [code, areas] of Object.entries(late)) {
  Object.assign((all[code] ??= {}), areas);
}
