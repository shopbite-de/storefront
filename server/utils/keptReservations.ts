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
 * cookie. One that has ended stays until a page has shown it to the guest
 * and says so (`forgetReservation`).
 *
 * What the guest forgets is noted in one more cookie until its visit ends:
 * an answer that was already on its way can set the reservation's own cookie
 * again, and nobody looks at that one then.
 */

/** Two tabs that ask at once may have more; the next request puts it right. */
const MAX_KEPT = 5;
/** The browser sends what it likes: no more than this is looked at. */
const MAX_LOOKED_AT = 2 * MAX_KEPT;
const ID_LENGTH = 16;
const ENDED = new Set<string>(["declined", "cancelled", "over"]);

/**
 * `until`: the end of the visit in seconds; `isCurrent`: sealed with the
 * shop's current password, not the one before.
 */
type Kept = KeptReservation &
  Readonly<{ code: string; until: number; isCurrent: boolean }>;
type Sealed = readonly [
  code: string,
  until: number,
  state: KeptReservation["state"],
  day: string,
  startsAt: string,
];

/** Forgotten by the guest, the newest first: id and end of the visit. */
type Gone = readonly (readonly [id: string, until: number])[];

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
  const [code, until, state, day, startsAt] = kept as Sealed;
  if (idOf(code) !== id || until * 1_000 <= Date.now()) return null;
  const isCurrent = seals().isCurrent(value);
  return { id, code, until, state, day, startsAt, isCurrent };
}

function readGone(event: H3Event): Gone {
  // this request's own change counts too
  const changed = event.context.shopbiteTablesGone as Gone | undefined;
  if (changed) return changed;
  const value = parseCookies(event)[goneCookie()];
  const gone = value ? (seals(GONE).unseal(value) as Gone | null) : null;
  return Array.isArray(gone)
    ? gone.filter(([, until]) => secondsTo(until) > 0)
    : [];
}

function writeGone(event: H3Event, gone: Gone): void {
  event.context.shopbiteTablesGone = gone;
  setCookie(event, goneCookie(), seals(GONE).seal(gone), {
    ...cookieOptions(),
    maxAge: Math.max(0, ...gone.map(([, until]) => secondsTo(until))),
  });
}

/** What this device keeps, the next visit first. */
function readKept(event: H3Event): Kept[] {
  const prefix = cookiePrefix();
  const gone = new Set(readGone(event).map(([id]) => prefix + id));
  return Object.entries(parseCookies(event))
    .filter(([name]) => name.startsWith(prefix) && !gone.has(name))
    .slice(0, MAX_LOOKED_AT)
    .flatMap(
      ([name, value]) => unsealed(name.slice(prefix.length), value) ?? [],
    )
    .sort((one, other) => one.until - other.until);
}

function write(event: H3Event, kept: Omit<Kept, "isCurrent">): void {
  const { id, code, until, state, day, startsAt } = kept;
  const value: Sealed = [code, until, state, day, startsAt];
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

/** For good, whatever is still on its way. */
function forget(event: H3Event, those: readonly Kept[]): void {
  if (!those.length) return;
  for (const { id } of those) drop(event, id);
  const ids = new Set(those.map(({ id }) => id));
  writeGone(
    event,
    [
      ...those.map(({ id, until }) => [id, until] as const),
      ...readGone(event).filter(([id]) => !ids.has(id)),
    ].slice(0, MAX_LOOKED_AT),
  );
}

/** The guest takes it off this device, or has seen how it ended. */
export function forgetReservation(event: H3Event, id: string): void {
  const kept = readKept(event).filter((one) => one.id === id);
  if (kept.length) forget(event, kept);
  else drop(event, id);
}

/** The guest leaves this device (logout, account deleted). */
export function forgetReservations(event: H3Event): void {
  const prefix = cookiePrefix();
  for (const name of Object.keys(parseCookies(event))) {
    if (name.startsWith(prefix)) drop(event, name.slice(prefix.length));
  }
  forget(event, readKept(event));
}

const isPast = ({ endsAt }: Reservation) => Date.parse(endsAt) <= Date.now();

/**
 * As the backend says now; whether it is still kept. `isGuests`: the guest
 * did this, and needs not be told that it has ended.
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
  if (isGuests && ENDED.has(state)) {
    forget(event, [before]);
    return false;
  }
  const until = Math.ceil(Date.parse(now.endsAt) / 1_000);
  // written only when it changed. The answer may arrive after another tab
  // has forgotten the reservation: `readKept` passes over it then
  if (
    !before.isCurrent ||
    state !== before.state ||
    startsAt !== before.startsAt ||
    until !== before.until
  ) {
    write(event, { ...before, state, day, startsAt, until });
  }
  return true;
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
    if (before) forget(event, [before]);
    return { ...reservation, code };
  }
  // the newest is always kept: one that has ended gives way, then one nobody
  // confirmed, else the latest visit
  const need = ({ state }: Kept) =>
    ENDED.has(state) ? 2 : state === "expired" ? 1 : 0;
  others.sort(
    (one, other) => need(one) - need(other) || one.until - other.until,
  );
  for (const { id: least } of others.slice(MAX_KEPT - 1)) {
    drop(event, least);
  }
  // forgotten before, and sent again
  const gone = readGone(event);
  const stillGone = gone.filter(([one]) => one !== id);
  if (stillGone.length < gone.length) writeGone(event, stillGone);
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
 * when it has ended. `isGuests`: the guest cancels it.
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
    readKept(event)
      .slice(0, MAX_KEPT)
      .map(async (kept): Promise<KeptReservation[]> => {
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
  readKept(event).slice(0, MAX_KEPT).map(shown);
