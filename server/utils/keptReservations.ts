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
 * cookie.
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

let sealer: Sealer | undefined;
const seals = () =>
  (sealer ??= createSealer({
    passwords: sessionSettings().passwords,
    name: "shopbite-table",
  }));

const idOf = (code: string) =>
  createHash("sha256").update(code).digest("base64url").slice(0, ID_LENGTH);
const cookiePrefix = () =>
  sessionCookieName().replace("shopbite-session", "shopbite-table-");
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

/** What this device keeps, the next visit first. */
function readKept(event: H3Event): Kept[] {
  const prefix = cookiePrefix();
  return Object.entries(parseCookies(event))
    .filter(([name]) => name.startsWith(prefix))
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
    httpOnly: true,
    secure: cookiePrefix().startsWith("__Host-"),
    sameSite: "lax",
    path: "/",
    maxAge: until - Math.floor(Date.now() / 1_000),
  });
}

/** Also of a reservation this device does not keep. */
export function forgetReservation(event: H3Event, id: string): void {
  deleteCookie(event, cookiePrefix() + id, {
    path: "/",
    secure: cookiePrefix().startsWith("__Host-"),
  });
}

/** The guest leaves this device (logout, account deleted). */
export function forgetReservations(event: H3Event): void {
  const prefix = cookiePrefix();
  for (const name of Object.keys(parseCookies(event))) {
    if (name.startsWith(prefix)) {
      forgetReservation(event, name.slice(prefix.length));
    }
  }
}

const isEnded = ({ state, endsAt }: Reservation) =>
  ENDED.has(state) || Date.parse(endsAt) <= Date.now();

/** As the backend says now; whether it is still kept. */
function update(event: H3Event, before: Kept, now: Reservation): boolean {
  if (isEnded(now)) {
    forgetReservation(event, before.id);
    return false;
  }
  const { state, day, startsAt } = now;
  const until = Math.ceil(Date.parse(now.endsAt) / 1_000);
  // written only when it changed: a late answer of one tab brings back
  // nothing that another one has just taken away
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
  if (error.code === "not_found") forgetReservation(event, kept.id);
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
  if (isEnded(reservation)) {
    if (before) forgetReservation(event, id);
    return { ...reservation, code };
  }
  // the newest is always kept: one nobody confirmed gives way, else the
  // latest visit
  const need = ({ state }: Kept) => (state === "expired" ? 1 : 0);
  others.sort(
    (one, other) => need(one) - need(other) || one.until - other.until,
  );
  for (const { id: least } of others.slice(MAX_KEPT - 1)) {
    forgetReservation(event, least);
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

/** Asks about one reservation; a kept one is kept as it stands then. */
export async function followReservation(
  event: H3Event,
  code: string,
  ask: () => Promise<Reservation>,
): Promise<FollowedReservation> {
  const kept = readKept(event).find((one) => one.code === code);
  if (!kept) return ask();
  try {
    const reservation = await ask();
    return update(event, kept, reservation)
      ? { ...reservation, kept: kept.id }
      : reservation;
  } catch (error) {
    learn(event, kept, error);
    throw error;
  }
}

/**
 * All kept ones as they stand now. One that has ended meanwhile is told this
 * once; one the backend does not answer about stays as it was known.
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
