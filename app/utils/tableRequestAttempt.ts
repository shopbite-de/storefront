/**
 * A table request on its way (#714), kept for the tab until there is a
 * definite answer: after a reload the same attempt is sent again, and the
 * backend counts it once. It holds the guest's name and number, so it never
 * leaves the tab, goes with the answer, and is dropped half an hour after it
 * was first sent, whatever page the guest is on
 * (`plugins/table-attempt.client.ts`), or once the visit would have begun. What
 * stays then is the start of the visit alone, to tell the guest that it may
 * have arrived.
 *
 * It is somebody's (`owner`), and nobody else sees or sends it: a logout takes
 * it along (`tablesLeft.ts`), and so does the login of another customer. Who
 * still sees the page after a logout is told, as above, that it may have
 * arrived.
 */
import type {
  Id,
  TableOption,
  TableRequest,
  TableWish,
} from "../../shared/domain";
import { shopNow } from "./shopClock";
import { ageLeftMs, dropWhenLeft } from "./tableAttemptAge";
import { TABLE_ATTEMPT_KEY as KEY } from "./tableAttemptKey";
import { leaveTableAttempt, tablesLeft } from "./tablesLeft";

export type TableAttempt = Readonly<{
  request: TableRequest;
  /** The customer it was first sent for; null: nobody was logged in. */
  owner: Id | null;
  /** `tablesLeft()` when it was first sent. */
  left: string;
  option: TableOption;
  /** What the option was the answer to. */
  wish: TableWish;
  /** `Date.now()` when it was first and when it was last sent. */
  startedAt: number;
  sentAt: number;
}>;
/** `hasLeft`: by a logout. */
type Lapsed = Readonly<{ lapsed: string; left: string; hasLeft?: true }>;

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
  return Math.max(
    0,
    Math.min(
      ageLeftMs(startedAt),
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
export function keepTableAttempt(attempt: TableAttempt): void {
  dropWhenLeft();
  keep(attempt);
}

/**
 * The attempt without an answer; "lapsed": there was one, and its visit is
 * still ahead. Also takes name and number out of the tab when it is time.
 *
 * `viewer`: who is logged in now. One of nobody's lapses with a login, which
 * may be the same guest's; of another customer's nothing is told, nor what a
 * logout has left to somebody who has logged in since.
 */
export function keptTableAttempt(
  viewer: Id | null = null,
): TableAttempt | "lapsed" | null {
  let kept: Partial<TableAttempt & Lapsed> | null;
  try {
    kept = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    // the logout was in a tab this one has not heard of
    if (kept && (kept.left ?? "") !== tablesLeft()) leaveTableAttempt();
    kept = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
  } catch {
    kept = null;
  }
  const startsAt = kept?.lapsed ?? kept?.option?.startsAt;
  const left = tablesLeft();
  const isOthers =
    !!viewer && (!!kept?.hasLeft || (kept?.owner ?? viewer) !== viewer);
  if (
    typeof startsAt !== "string" ||
    !isAhead(startsAt) ||
    (kept?.left ?? "") !== left ||
    isOthers
  ) {
    dropTableAttempt();
    return null;
  }
  const isTheirs = !viewer || kept?.owner === viewer;
  if (isTheirs && typeof kept?.request?.attemptId === "string" && kept.wish) {
    const attempt = kept as TableAttempt;
    if (attemptLeftMs(attempt) > 0) return attempt;
  }
  if (!kept?.hasLeft) keep({ lapsed: startsAt, left });
  return "lapsed";
}

export function dropTableAttempt(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // nothing was kept
  }
}
