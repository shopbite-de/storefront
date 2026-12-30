/**
 * A table request on its way (#714), kept for the tab until there is a
 * definite answer: after a reload the same attempt is sent again, and the
 * backend counts it once. It holds the guest's name and number, so it never
 * leaves the tab and goes with the answer.
 */
import type { TableOption, TableRequest } from "../../shared/domain";

const KEY = "shopbite-table-request";

export type TableAttempt = Readonly<{
  request: TableRequest;
  option: TableOption;
  /** `Date.now()` when it was last sent. */
  sentAt: number;
}>;

/**
 * Random enough to be a secret: whoever has it gets the reservation's code.
 * `crypto.randomUUID` is missing on a page without https.
 */
export const newTableAttemptId = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(24)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

export function keepTableAttempt(attempt: TableAttempt): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(attempt));
  } catch {
    // no storage: a reload starts anew
  }
}

export function keptTableAttempt(): TableAttempt | null {
  try {
    const kept = JSON.parse(
      sessionStorage.getItem(KEY) ?? "null",
    ) as TableAttempt | null;
    return typeof kept?.request?.attemptId === "string" &&
      typeof kept.option?.startsAt === "string"
      ? kept
      : null;
  } catch {
    return null;
  }
}

export function dropTableAttempt(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // nothing was kept
  }
}
