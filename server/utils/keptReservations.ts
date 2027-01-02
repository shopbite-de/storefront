import { createHash } from "node:crypto";
import type { H3Event } from "h3";
import {
  DomainError,
  type AccountReservation,
  type FollowedReservation,
  type Id,
  type KeptReservation,
  type RequestedReservation,
  type Reservation,
} from "../../shared/domain";
import { createSealer, type Sealer } from "../session/seal";
import { isCalendarEntryCookie } from "./calendarEntry";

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
 *
 * A request can bring hundreds of invented cookies: they are parsed once, and
 * no more than `MAX_LOOKED_AT` or `MAX_ERASED` of a kind are used, whatever is
 * done with them. So a logout names its moment in one more note,
 * `shopbite-gone-all`: whatever this device was given before is forgotten, also
 * what the logout has not looked at, or whose own note had to give way. It is
 * there after every logout, because the device's first table may be on its way:
 * what counts is when the request for it has arrived (`noteArrival`), not when
 * the shop has answered. A moment is the server's. Of several servers a clock
 * that is behind forgets no less after a logout the device knows of; only a
 * first table asked for within the clocks' difference before a logout stays.
 */

/** Two tabs that ask at once may have more; the next request puts it right. */
const MAX_KEPT = 5;
/** The browser sends what it likes: no more than this is looked at. */
const MAX_LOOKED_AT = 2 * MAX_KEPT;
/**
 * Of a kind in one answer. A device can have five, five told, and one of ten
 * forgotten each that a late answer has brought back.
 */
const MAX_ERASED = 4 * MAX_KEPT;
/** Marks of calendar entries; fewer, when an answer erases much besides. */
const MAX_ENTRIES = MAX_LOOKED_AT;
const MAX_ENTRIES_BESIDES = 4;
const ID_LENGTH = 16;
/**
 * As long as a browser keeps a cookie, and longer than a guest can ask ahead
 * (a year): a late answer may know of a later visit than the note.
 */
const FORGOTTEN_FOR_S = 400 * 86_400;
const ENDED = new Set<string>(["declined", "cancelled", "over"]);

/**
 * `until`: the end of the visit in seconds; `since`: when this device was
 * given it, in milliseconds; `isTold`: it has ended, and the
 * guest knows (its note, not in the seal); `isCurrent`: sealed with the shop's
 * current password, not the one before.
 */
type Kept = KeptReservation &
  Readonly<{
    code: string;
    until: number;
    since: number;
    isTold: boolean;
    isCurrent: boolean;
  }>;
type Sealed = readonly [
  code: string,
  until: number,
  state: KeptReservation["state"],
  day: string,
  startsAt: string,
  since: number,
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
type Kind = "table" | "told" | "gone";
const cookieName = (kind: Kind, id = "") =>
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

/** The reservations' and the notes' cookies one request has brought. */
type Brought = Readonly<{
  get: (kind: Kind, id: string) => string | undefined;
  /** Ids without a note that they are forgotten. */
  open: readonly string[];
  /** Forgotten, and brought back by a late answer. */
  hidden: readonly string[];
  /** Notes of forgotten ones. */
  gone: readonly string[];
  /** Cookies of what was taken into a calendar (`calendarEntry.ts`). */
  entries: readonly string[];
}>;
/** Id of `gone`: everything the device was given before is forgotten. */
const ALL = "all";
const ID = new RegExp(`^[\\w-]{${ID_LENGTH}}$`);

/** When requests that may give the device a table have arrived (ms). */
const arrivals = new WeakMap<H3Event, number>();
/** Before anything is waited for: a logout may come before the answer. */
export const noteArrival = (event: H3Event): void =>
  void arrivals.set(event, Date.now());

/** By the event itself: a page Nitro caches shares its `context`. */
const brought = new WeakMap<H3Event, Brought>();
function cookiesOf(event: H3Event): Brought {
  const known = brought.get(event);
  if (known) return known;
  const cookies = parseCookies(event);
  const [table, note] = [cookieName("table"), cookieName("gone")];
  const get = (kind: Kind, id: string) => cookies[cookieName(kind, id)];
  const [open, hidden, gone, entries]: string[][] = [[], [], [], []];
  const idIn = (name: string, prefix: string) => {
    const id = name.startsWith(prefix) ? name.slice(prefix.length) : "";
    return ID.test(id) ? id : undefined;
  };
  for (const name in cookies) {
    if (entries!.length < MAX_ENTRIES && isCalendarEntryCookie(name)) {
      entries!.push(name);
    }
    const forgotten = idIn(name, note);
    if (forgotten && gone!.length < MAX_ERASED) gone!.push(forgotten);
    const id = idIn(name, table);
    if (!id) continue;
    if (cookies[note + id] !== undefined) {
      if (hidden!.length < MAX_ERASED) hidden!.push(id);
    } else if (open!.length < MAX_LOOKED_AT) open!.push(id);
  }
  const all = {
    get,
    open: open!,
    hidden: hidden!,
    gone: gone!,
    entries: entries!,
  };
  brought.set(event, all);
  return all;
}

/** One that this device keeps, also when its end was told. */
function keptOne(event: H3Event, id: unknown): Kept | undefined {
  if (typeof id !== "string" || !ID.test(id)) return;
  const { get } = cookiesOf(event);
  const value = get("table", id);
  if (value === undefined || get("gone", id) !== undefined) return;
  const kept = seals().unseal(value) as Sealed | null;
  if (!Array.isArray(kept)) return;
  const [code, until, state, day, startsAt, since] = kept as Sealed;
  if (idOf(code) !== id || until * 1_000 <= Date.now()) return;
  if (!(since > Number(get("gone", ALL) ?? 0))) return;
  const isTold = get("told", id) !== undefined;
  const isCurrent = seals().isCurrent(value);
  return { id, code, until, state, day, startsAt, since, isTold, isCurrent };
}

/** Only what the request has brought: nothing else is there to erase. */
function erase(event: H3Event, kind: Kind, id: string) {
  if (cookiesOf(event).get(kind, id) === undefined) return;
  const { path, secure } = cookieOptions();
  deleteCookie(event, cookieName(kind, id), { path, secure });
}

/** What this device keeps, the next visit first; also those told. */
const readKept = (event: H3Event): Kept[] =>
  cookiesOf(event)
    .open.flatMap((id) => keptOne(event, id) ?? [])
    .sort((one, other) => one.until - other.until);
/** What the bar and the lists have. */
const readShown = (event: H3Event) =>
  readKept(event)
    .filter(({ isTold }) => !isTold)
    .slice(0, MAX_KEPT);

function write(event: H3Event, kept: Omit<Kept, "isCurrent" | "isTold">): void {
  const { id, code, until, state, day, startsAt, since } = kept;
  const value: Sealed = [code, until, state, day, startsAt, since];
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

/**
 * For good. Of more than ten notes the oldest give way, each with what a late
 * answer has brought back of its reservation.
 */
function forget(event: H3Event, ids: readonly string[]): void {
  const { get, gone } = cookiesOf(event);
  const at = (id: string) => Number(get("gone", id));
  const older = gone
    .filter((id) => !ids.includes(id))
    .sort((one, other) => at(other) - at(one));
  for (const id of older.slice(Math.max(0, MAX_LOOKED_AT - ids.length))) {
    drop(event, id);
    erase(event, "gone", id);
  }
  for (const id of ids) {
    drop(event, id);
    noteGone(event, id);
  }
}
const noteGone = (event: H3Event, id: string, at = Date.now()) =>
  setCookie(event, cookieName("gone", id), String(at), {
    ...cookieOptions(),
    maxAge: FORGOTTEN_FOR_S,
  });

/** The logout this request knows of; 0: none. */
const leftBefore = (event: H3Event) =>
  Number(cookiesOf(event).get("gone", ALL)) || 0;

/** The guest knows how it ended. */
const noteTold = (event: H3Event, { id, until }: Kept) =>
  setCookie(event, cookieName("told", id), "1", {
    ...cookieOptions(),
    maxAge: secondsTo(until),
  });

/** A page has shown the guest how it ended. */
export function toldReservation(event: H3Event, id: string): void {
  const kept = keptOne(event, id);
  if (kept && ENDED.has(kept.state)) noteTold(event, kept);
}

/** The guest takes it off this device. */
export function forgetReservation(event: H3Event, id: string): void {
  if (cookiesOf(event).get("table", id) !== undefined) forget(event, [id]);
}

/** The guest leaves this device (logout, account deleted). */
export function forgetReservations(event: H3Event): void {
  const { open, hidden, entries } = cookiesOf(event);
  const { path, secure } = cookieOptions();
  const isMuch = open.length + hidden.length > MAX_LOOKED_AT;
  for (const name of entries.slice(
    0,
    isMuch ? MAX_ENTRIES_BESIDES : MAX_ENTRIES,
  )) {
    deleteCookie(event, name, { path, secure });
  }
  const kept = readKept(event).map(({ id }) => id);
  forget(event, kept);
  // expired ones, and what late answers have brought back
  for (const id of [...open, ...hidden].slice(0, MAX_ERASED)) {
    if (!kept.includes(id)) drop(event, id);
  }
  noteGone(event, ALL, Math.max(Date.now(), leftBefore(event) + 1));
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
  const others = readKept(event).filter((kept) => kept.id !== id);
  const before = keptOne(event, id);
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
  erase(event, "gone", id);
  erase(event, "told", id);
  const { state, day, startsAt, endsAt } = reservation;
  const until = Math.ceil(Date.parse(endsAt) / 1_000);
  // after the logout this request knows of, whatever another server's clock says
  const arrived = arrivals.get(event) ?? Date.now();
  const since = before?.since ?? Math.max(arrived, leftBefore(event) + 1);
  write(event, { id, code, state, day, startsAt, until, since });
  return { ...reservation, code, kept: id };
}

/** The code of a kept reservation; `not_found` when it is not kept. */
export function keptCode(event: H3Event, id: unknown): string {
  const kept = keptOne(event, id);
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
  const kept = keptOne(event, idOf(code));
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

/**
 * The customer has cancelled `cancelled` in the account (#746), which tells
 * no code: whether this device keeps it, its own codes tell. Where the
 * backend reads the id in one (`idOf`), that one it is, and nobody is asked.
 * Else each that is open is asked for, and the first that is cancelled now,
 * for the same visit, is taken for it: one at the most, since a second would
 * be a table whose end the guest does not know. Answers its id. One without
 * an answer stays, and the bar tells its end once. A device without a kept
 * one asks nothing.
 */
export async function endKeptReservations(
  event: H3Event,
  cancelled: AccountReservation,
  ask: (code: string) => Promise<Reservation>,
  idOf: (code: string) => Id | null = () => null,
): Promise<string[]> {
  const open = readShown(event).filter(({ state }) => !ENDED.has(state));
  const itself = open.find(({ code }) => idOf(code) === cancelled.id);
  if (itself) {
    update(event, itself, cancelled, true);
    return [itself.id];
  }
  const isSame = ({ state, startsAt, endsAt, people }: Reservation) =>
    state === "cancelled" &&
    people === cancelled.people &&
    Date.parse(startsAt) === Date.parse(cancelled.startsAt) &&
    Date.parse(endsAt) === Date.parse(cancelled.endsAt);
  const answers = await Promise.all(
    open.map((kept) =>
      ask(kept.code).catch((error) => {
        learn(event, kept, error);
        return null;
      }),
    ),
  );
  const found = answers.findIndex((now) => now && isSame(now));
  answers.forEach((now, index) => {
    if (now) update(event, open[index]!, now, index === found);
  });
  return open[found] ? [open[found].id] : [];
}

/** For the page being rendered, from the cookies alone. */
export const keptReservations = (event: H3Event): KeptReservation[] =>
  readShown(event).map(shown);
