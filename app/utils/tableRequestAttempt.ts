/**
 * A table request on its way (#714), kept for the tab until there is a
 * definite answer: after a reload the same attempt is sent again, and the
 * backend counts it once. It holds the guest's name and number, so it never
 * leaves the tab, goes with the answer, and is dropped half an hour after it
 * was first sent or once the visit would have begun, whatever page the guest
 * is on (`plugins/table-attempt.client.ts`). What stays then is the
 * start of the visit alone, to tell the guest that it may have arrived.
 */
import type { TableOption, TableRequest, TableWish } from "../../shared/domain";
import { shopNow } from "./shopClock";
import { TABLE_ATTEMPT_KEY as KEY } from "./tableAttemptKey";

export const KEEP_ATTEMPT_MS = 30 * 60_000;

export type TableAttempt = Readonly<{
  request: TableRequest;
  option: TableOption;
  /** What the option was the answer to. */
  wish: TableWish;
  /** `Date.now()` when it was first and when it was last sent. */
  startedAt: number;
  sentAt: number;
}>;
type Lapsed = Readonly<{ lapsed: string }>;

/**
 * Random enough to be a secret: whoever has it gets the reservation's code.
 * `crypto.randomUUID` is missing on a page without https.
 */
export const newTableAttemptId = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(24)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

const isAhead = (startsAt: string) =>
  Date.parse(startsAt) > shopNow().getTime();

/** So long it may be kept from now on; 0 once it must go. */
export function attemptLeftMs({ option, startedAt }: TableAttempt): number {
  const age = Date.now() - startedAt;
  // a device clock set back must not keep it for longer
  if (!(age >= 0)) return 0;
  return Math.max(
    0,
    Math.min(
      KEEP_ATTEMPT_MS - age,
      Date.parse(option.startsAt) - shopNow().getTime(),
    ),
  );
}

function keep(value: TableAttempt | Lapsed): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(value));
  } catch {
    // no storage: a reload starts anew
  }
}
export const keepTableAttempt = (attempt: TableAttempt): void => keep(attempt);

/**
 * The attempt without an answer; "lapsed": there was one, and its visit is
 * still ahead. Also takes name and number out of the tab when it is time.
 */
export function keptTableAttempt(): TableAttempt | "lapsed" | null {
  let kept: Partial<TableAttempt & Lapsed> | null;
  try {
    kept = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
  } catch {
    kept = null;
  }
  const startsAt = kept?.lapsed ?? kept?.option?.startsAt;
  if (typeof startsAt !== "string" || !isAhead(startsAt)) {
    dropTableAttempt();
    return null;
  }
  if (typeof kept?.request?.attemptId === "string" && kept.wish) {
    const attempt = kept as TableAttempt;
    if (attemptLeftMs(attempt) > 0) return attempt;
  }
  keep({ lapsed: startsAt });
  return "lapsed";
}

/** On a page that did not send it: takes it out of the tab when it is time. */
export function followTableAttempt(): void {
  const kept = keptTableAttempt();
  if (kept && kept !== "lapsed") {
    setTimeout(keptTableAttempt, attemptLeftMs(kept));
  }
}

export function dropTableAttempt(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // nothing was kept
  }
}
