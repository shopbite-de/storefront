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
 * cookie. One that has ended is shown until the guest knows it: cancelled it
 * here, or a page has shown it and says so (`toldReservation`). Its cookie is
 * then marked: no bar or list has it, but its page still opens until the
 * visit ends.
 *
 * What the guest forgets or knows is noted in one more cookie: an answer that
 * was already on its way can set the reservation's own cookie again, without
 * the mark, and nobody looks at that one then.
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
const NOTED_FOR_S = 400 * 86_400;
const ENDED = new Set<string>(["declined", "cancelled", "over"]);

/**
 * `until`: the end of the visit in seconds; `isTold`: it has ended, and the
 * guest knows; `isCurrent`: sealed with the shop's current password, not the
 * one before.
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
  isTold: boolean,
];

const sealers = new Map<string, Sealer>();
function seals(name = "shopbite-table"): Sealer {
  let sealer = sealers.get(name);
  if (!sealer) {
    sealer = createSealer({ passwords: sessionSettings().passwords, name });
    sealers.set(name, sealer);
  }
  return sealer;
}
const GONE = "shopbite-tables-gone";

const idOf = (code: string) =>
  createHash("sha256").update(code).digest("base64url").slice(0, ID_LENGTH);
const cookiePrefix = () =>
  sessionCookieName().replace("shopbite-session", "shopbite-table-");
const goneCookie = () => sessionCookieName().replace("shopbite-session", GONE);
const cookieOptions = () => ({
  httpOnly: true,
  secure: cookiePrefix().startsWith("__Host-"),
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

function unsealed(id: string, value: string): Kept | null {
  const kept = seals().unseal(value) as Sealed | null;
  if (!Array.isArray(kept)) return null;
  const [code, until, state, day, startsAt, isTold] = kept as Sealed;
  if (idOf(code) !== id || until * 1_000 <= Date.now()) return null;
  const isCurrent = seals().isCurrent(value);
  return { id, code, until, state, day, startsAt, isTold, isCurrent };
}

/** Ids the guest has forgotten or knows the end of, the newest first. */
function readGone(event: H3Event): readonly string[] {
  const value = parseCookies(event)[goneCookie()];
  const gone = value ? seals(GONE).unseal(value) : null;
  return Array.isArray(gone) ? gone : [];
}

function writeGone(event: H3Event, gone: readonly string[]): void {
  setCookie(event, goneCookie(), seals(GONE).seal(gone), {
    ...cookieOptions(),
    maxAge: NOTED_FOR_S,
  });
}

/** Whatever is still on its way brings none of these back. */
const note = (event: H3Event, ids: readonly string[]) =>
  writeGone(
    event,
    [...new Set([...ids, ...readGone(event)])].slice(0, MAX_LOOKED_AT),
  );

/** What this device keeps, the next visit first; also those told. */
function readKept(event: H3Event): Kept[] {
  const prefix = cookiePrefix();
  const gone = readGone(event);
  return Object.entries(parseCookies(event))
    .filter(([name]) => name.startsWith(prefix))
    .slice(0, MAX_LOOKED_AT)
    .flatMap(
      ([name, value]) => unsealed(name.slice(prefix.length), value) ?? [],
    )
    .filter(({ id, isTold }) => isTold || !gone.includes(id))
    .sort((one, other) => one.until - other.until);
}
/** What the bar and the lists have. */
const readShown = (event: H3Event) =>
  readKept(event)
    .filter(({ isTold }) => !isTold)
    .slice(0, MAX_KEPT);

function write(event: H3Event, kept: Omit<Kept, "isCurrent">): void {
  const { id, code, until, state, day, startsAt, isTold } = kept;
  const value: Sealed = [code, until, state, day, startsAt, isTold];
  setCookie(event, cookiePrefix() + id, seals().seal(value), {
    ...cookieOptions(),
    maxAge: secondsTo(until),
  });
}

/** Without a note: an answer on its way may bring it back for a while. */
function drop(event: H3Event, id: string): void {
  const { path, secure } = cookieOptions();
  deleteCookie(event, cookiePrefix() + id, { path, secure });
}

/** The guest knows how it ended. */
function mark(event: H3Event, kept: Kept): void {
  write(event, { ...kept, isTold: true });
  note(event, [kept.id]);
}

/** A page has shown the guest how it ended. */
export function toldReservation(event: H3Event, id: string): void {
  const kept = readKept(event).find((one) => one.id === id);
  if (kept) mark(event, kept);
}

/** The guest takes it off this device. */
export function forgetReservation(event: H3Event, id: string): void {
  if (readKept(event).some((one) => one.id === id)) note(event, [id]);
  drop(event, id);
}

/** The guest leaves this device (logout, account deleted). */
export function forgetReservations(event: H3Event): void {
  const prefix = cookiePrefix();
  for (const name of Object.keys(parseCookies(event))) {
    if (name.startsWith(prefix)) drop(event, name.slice(prefix.length));
  }
  const ids = readKept(event).map(({ id }) => id);
  if (ids.length) note(event, ids);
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
  if (isGuests && ENDED.has(state)) {
    mark(event, kept);
    return false;
  }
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
  return !before.isTold;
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
  // forgotten before, and sent again
  const gone = readGone(event);
  if (gone.includes(id)) {
    writeGone(
      event,
      gone.filter((one) => one !== id),
    );
  }
  const { state, day, startsAt, endsAt } = reservation;
  const until = Math.ceil(Date.parse(endsAt) / 1_000);
  write(event, { id, code, state, day, startsAt, until, isTold: false });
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
