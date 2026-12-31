import { createHash } from "node:crypto";
import type { H3Event } from "h3";
import {
  DomainError,
  type FollowedReservation,
  type KeptReservation,
  type RequestedReservation,
  type Reservation,
} from "../../shared/domain";
import { createSealer, type Sealer } from "../session/seal";

/*
 * The reservations a guest asked for on this device (#714): the shop finds
 * them again without the link. The states and events are the table in
 * `test/unit/keptReservations.spec.ts`; change it there first.
 *
 * One sealed, HttpOnly cookie per reservation, apart from the visitor's
 * session: nothing on a page can read the code, two tabs cannot overwrite
 * each other's, a login or a new session leaves them alone, and the browser
 * drops each at the end of its visit. (Storage a script writes is emptied by
 * Safari after a week, long before many a visit.) It holds the code, the
 * last known state and the time; no name, no number.
 *
 * Pages know a kept reservation by its id, which opens nothing without the
 * cookie. What the guest does to one is noted beside it, in a cookie of its
 * own that says nothing but the id: `shopbite-told-<id>` when the guest knows
 * its end (cancelled it here, or a page has shown it, `toldReservation`): no
 * bar or list has it then, but its page still opens until the visit ends;
 * `shopbite-gone-<id>` when the guest has forgotten it: then nothing opens it.
 *
 * Answers may arrive in any order, and each was written from the cookies its
 * request brought. One that is late can set a reservation's own cookie again,
 * but each note is a cookie apart, so no answer overwrites another's. Forgotten
 * wins over told, and told over whatever a late answer says. A note is taken
 * back only by a request that brought it: the same table is asked for again,
 * or the staff has restored it.
 */

/** Two tabs that ask at once may have more; the next request puts it right. */
const MAX_KEPT = 5;
/** The browser sends what it likes: no more than this is looked at. */
const MAX_LOOKED_AT = 2 * MAX_KEPT;
const ID_LENGTH = 16;
/**
 * As long as a browser keeps a cookie, and longer than a guest can ask ahead
 * (a year): a late answer may know of a later visit than the note.
 */
const FORGOTTEN_FOR_S = 400 * 86_400;
const ENDED = new Set<string>(["declined", "cancelled", "over"]);

/**
 * `until`: the end of the visit in seconds; `isTold`: it has ended, and the
 * guest knows (its note, not in the seal); `isCurrent`: sealed with the shop's
 * current password, not the one before.
 */
type Kept = KeptReservation &
  Readonly<{
    code: string;
    until: number;
    isTold: boolean;
    isCurrent: boolean;
  }>;
type Sealed = readonly [
  code: string,
  until: number,
  state: KeptReservation["state"],
  day: string,
  startsAt: string,
];

let sealer: Sealer | undefined;
const seals = (): Sealer =>
  (sealer ??= createSealer({
    passwords: sessionSettings().passwords,
    name: "shopbite-table",
  }));

const idOf = (code: string) =>
  createHash("sha256").update(code).digest("base64url").slice(0, ID_LENGTH);
/** `table`: the reservation itself; the others are the guest's notes. */
const cookieName = (kind: "table" | "told" | "gone", id = "") =>
  sessionCookieName().replace("shopbite-session", `shopbite-${kind}-${id}`);
const cookieOptions = () => ({
  httpOnly: true,
  secure: cookieName("table").startsWith("__Host-"),
  sameSite: "lax" as const,
  path: "/",
});
const secondsTo = (until: number) => until - Math.floor(Date.now() / 1_000);
const shown = ({ id, state, day, startsAt }: Kept): KeptReservation => ({
  id,
  state,
  day,
  startsAt,
});

function unsealed(id: string, value: string): Omit<Kept, "isTold"> | null {
  const kept = seals().unseal(value) as Sealed | null;
  if (!Array.isArray(kept)) return null;
  const [code, until, state, day, startsAt] = kept as Sealed;
  if (idOf(code) !== id || until * 1_000 <= Date.now()) return null;
  const isCurrent = seals().isCurrent(value);
  return { id, code, until, state, day, startsAt, isCurrent };
}

/** Id and value of each of the cookies of this kind. */
const cookiesOf = (event: H3Event, kind: "table" | "gone") => {
  const prefix = cookieName(kind);
  return Object.entries(parseCookies(event))
    .filter(([name]) => name.startsWith(prefix))
    .map(([name, value]) => [name.slice(prefix.length), value] as const);
};
const hasNote = (event: H3Event, kind: "told" | "gone", id: string) =>
  parseCookies(event)[cookieName(kind, id)] !== undefined;

function erase(event: H3Event, kind: "table" | "told" | "gone", id: string) {
  const { path, secure } = cookieOptions();
  deleteCookie(event, cookieName(kind, id), { path, secure });
}

/** What this device keeps, the next visit first; also those told. */
const readKept = (event: H3Event): Kept[] =>
  cookiesOf(event, "table")
    .filter(([id]) => !hasNote(event, "gone", id))
    .slice(0, MAX_LOOKED_AT)
    .flatMap(([id, value]) => {
      const kept = unsealed(id, value);
      return kept ? { ...kept, isTold: hasNote(event, "told", id) } : [];
    })
    .sort((one, other) => one.until - other.until);
/** What the bar and the lists have. */
const readShown = (event: H3Event) =>
  readKept(event)
    .filter(({ isTold }) => !isTold)
    .slice(0, MAX_KEPT);

function write(event: H3Event, kept: Omit<Kept, "isCurrent" | "isTold">): void {
  const { id, code, until, state, day, startsAt } = kept;
  const value: Sealed = [code, until, state, day, startsAt];
  setCookie(event, cookieName("table", id), seals().seal(value), {
    ...cookieOptions(),
    maxAge: secondsTo(until),
  });
}

/** Without a note: an answer on its way may bring it back for a while. */
function drop(event: H3Event, id: string): void {
  erase(event, "table", id);
  erase(event, "told", id);
}

/** For good. The oldest notes give way: no answer is on its way so long. */
function forget(event: H3Event, ids: readonly string[]): void {
  const older = cookiesOf(event, "gone")
    .filter(([id]) => !ids.includes(id))
    .sort(([, one], [, other]) => Number(other) - Number(one));
  for (const [id] of older.slice(Math.max(0, MAX_LOOKED_AT - ids.length))) {
    erase(event, "gone", id);
  }
  for (const id of ids) {
    drop(event, id);
    setCookie(event, cookieName("gone", id), String(Date.now()), {
      ...cookieOptions(),
      maxAge: FORGOTTEN_FOR_S,
    });
  }
}

/** The guest knows how it ended. */
const noteTold = (event: H3Event, { id, until }: Kept) =>
  setCookie(event, cookieName("told", id), "1", {
    ...cookieOptions(),
    maxAge: secondsTo(until),
  });

/** A page has shown the guest how it ended. */
export function toldReservation(event: H3Event, id: string): void {
  const kept = readKept(event).find((one) => one.id === id);
  if (kept && ENDED.has(kept.state)) noteTold(event, kept);
}

/** The guest takes it off this device. */
export function forgetReservation(event: H3Event, id: string): void {
  if (readKept(event).some((one) => one.id === id)) forget(event, [id]);
  else drop(event, id);
}

/** The guest leaves this device (logout, account deleted). */
export function forgetReservations(event: H3Event): void {
  for (const [id] of cookiesOf(event, "table")) drop(event, id);
  forget(
    event,
    readKept(event).map(({ id }) => id),
  );
}

const isPast = ({ endsAt }: Reservation) => Date.parse(endsAt) <= Date.now();

/**
 * As the backend says now; whether the bar and the lists have it. `isGuests`:
 * the guest did this, and needs not be told that it has ended.
 */
function update(
  event: H3Event,
  before: Kept,
  now: Reservation,
  isGuests = false,
): boolean {
  if (isPast(now)) {
    drop(event, before.id);
    return false;
  }
  const { state, day, startsAt } = now;
  const until = Math.ceil(Date.parse(now.endsAt) / 1_000);
  const kept = { ...before, state, day, startsAt, until };
  const isEnded = ENDED.has(state);
  if (isGuests && isEnded) noteTold(event, kept);
  // the staff has restored it: this request brought the note
  if (before.isTold && !isEnded) erase(event, "told", before.id);
  // written only when it changed. The answer may arrive after another tab
  // has forgotten the reservation: `readKept` passes over it then
  if (
    !before.isCurrent ||
    state !== before.state ||
    startsAt !== before.startsAt ||
    until !== before.until
  ) {
    write(event, kept);
  }
  return !isEnded || !(isGuests || before.isTold);
}

/** What a refusal tells about a kept reservation. */
function learn(event: H3Event, kept: Kept, error: unknown): void {
  if (!(error instanceof DomainError)) return;
  const { reservation } = error.details as { reservation?: Reservation };
  if (error.code === "not_found") drop(event, kept.id);
  // the restaurant may switch it on again before the visit
  else if (error.code === "reservations_off" && kept.state !== "off") {
    write(event, { ...kept, state: "off" });
  } else if (reservation) update(event, kept, reservation);
}

/** The guest has asked for a table: this device keeps it. */
export function keepReservation(
  event: H3Event,
  { code, ...reservation }: RequestedReservation,
): FollowedReservation {
  const id = idOf(code);
  const all = readKept(event);
  const others = all.filter((kept) => kept.id !== id);
  const before = all.find((kept) => kept.id === id);
  if (isPast(reservation) || ENDED.has(reservation.state)) {
    // the page that asked shows how it ended
    if (before) update(event, before, reservation, true);
    return { ...reservation, code };
  }
  // the newest is always kept: one whose end was told gives way, then one that
  // has ended, one nobody confirmed, else the latest visit
  const need = ({ state, isTold }: Kept) =>
    isTold ? 3 : ENDED.has(state) ? 2 : state === "expired" ? 1 : 0;
  others.sort(
    (one, other) => need(one) - need(other) || one.until - other.until,
  );
  for (const { id: least } of others.slice(MAX_KEPT - 1)) {
    drop(event, least);
  }
  // forgotten before, and sent again; or restored by the staff
  for (const kind of ["gone", "told"] as const) {
    if (hasNote(event, kind, id)) erase(event, kind, id);
  }
  const { state, day, startsAt, endsAt } = reservation;
  const until = Math.ceil(Date.parse(endsAt) / 1_000);
  write(event, { id, code, state, day, startsAt, until });
  return { ...reservation, code, kept: id };
}

/** The code of a kept reservation; `not_found` when it is not kept. */
export function keptCode(event: H3Event, id: unknown): string {
  const kept = readKept(event).find((one) => one.id === id);
  if (!kept) {
    throw new DomainError(
      "not_found",
      "This device keeps no such reservation.",
    );
  }
  return kept.code;
}

/**
 * Asks about one reservation; a kept one is kept as it stands then, also
 * when it has ended. The answer has its id (`kept`) unless the guest knows
 * that end already. `isGuests`: the guest cancels it.
 */
export async function followReservation(
  event: H3Event,
  code: string,
  ask: () => Promise<Reservation>,
  isGuests = false,
): Promise<FollowedReservation> {
  const kept = readKept(event).find((one) => one.code === code);
  if (!kept) return ask();
  try {
    const reservation = await ask();
    return update(event, kept, reservation, isGuests)
      ? { ...reservation, kept: kept.id }
      : reservation;
  } catch (error) {
    learn(event, kept, error);
    throw error;
  }
}

/**
 * All kept ones as they stand now, also those that have ended meanwhile; one
 * the backend does not answer about stays as it was known.
 */
export function refreshKeptReservations(
  event: H3Event,
  ask: (code: string) => Promise<Reservation>,
): Promise<KeptReservation[]> {
  return Promise.all(
    readShown(event).map(async (kept): Promise<KeptReservation[]> => {
      try {
        const { state, day, startsAt } = await followReservation(
          event,
          kept.code,
          () => ask(kept.code),
        );
        return [{ id: kept.id, state, day, startsAt }];
      } catch (error) {
        const { code } = error as Partial<DomainError>;
        if (code === "not_found") return [];
        if (code === "reservations_off") {
          return [{ ...shown(kept), state: "off" }];
        }
        console.error("[reservation] kept", code ?? "no answer");
        return [shown(kept)];
      }
    }),
  ).then((answers) => answers.flat());
}

/** For the page being rendered, from the cookies alone. */
export const keptReservations = (event: H3Event): KeptReservation[] =>
  readShown(event).map(shown);
