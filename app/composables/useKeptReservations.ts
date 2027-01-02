import type { KeptReservation, Reservation } from "../../shared/domain";

const KEY = "shopbite-tables-asked";
/** The backend answers a device 60 times a minute, for all it asks. */
const REFRESH_AFTER_MS = 60_000;
/** The requests of the server run side by side, each at 10 s. */
const REFRESH_LIMIT_MS = 15_000;
const FORGET_LIMIT_MS = 15_000;
const ENDED: readonly string[] = ["declined", "cancelled", "over"];

/** Browser only: when this page asked last. */
let askedAt = -Infinity;
/** Browser only: those whose end the guest has seen on this page. */
const told = new Set<string>();
let telling = Promise.resolve();

/** How long ago this tab asked, also before a reload. */
function askedAgo(): number {
  let last = askedAt;
  try {
    last = Number(sessionStorage.getItem(KEY));
  } catch {
    // no storage: known to this page only
  }
  const ago = Date.now() - last;
  return ago >= 0 ? ago : Infinity;
}

const byVisit = (one: KeptReservation, other: KeptReservation) =>
  Date.parse(one.startsAt) - Date.parse(other.startsAt);

/**
 * The reservations this device keeps (#714): known with the page, from the
 * server (`server/utils/keptReservations.ts`), asked for once a minute at the
 * most, and only while there is one. One that has ended stays until the guest
 * has seen it (`useTelling`), and then for this page. The states and events
 * are the table in `test/nuxt/useKeptReservations.test.ts`; change it there
 * first.
 */
export function useKeptReservations() {
  const all = useState<readonly KeptReservation[] | undefined>(
    "kept-reservations",
  );

  /** How they stand now; without an answer they stay as they were known. */
  async function refresh(): Promise<void> {
    if (!all.value?.length || askedAgo() < REFRESH_AFTER_MS) return;
    askedAt = Date.now();
    try {
      sessionStorage.setItem(KEY, String(askedAt));
    } catch {
      // no storage
    }
    const since = keptMoment();
    try {
      const { reservations } = await postReservation<{
        reservations: KeptReservation[];
      }>("/kept", {}, REFRESH_LIMIT_MS);
      if (!Array.isArray(reservations) || areAllForgotten(since)) return;
      // one the guest changed meanwhile is known better here
      const isNewer = ({ id }: KeptReservation) => hasKeptChanged(id, since);
      all.value = [
        ...reservations.filter((one) => !isNewer(one) && !told.has(one.id)),
        ...(all.value ?? []).filter((one) => isNewer(one) || told.has(one.id)),
      ].sort(byVisit);
    } catch (error) {
      console.error(
        "[reservation] kept",
        domainErrorCode(error) ?? "no answer",
      );
    }
  }

  /**
   * What another answer said about one; null: it is not kept any more.
   * `since`: when that was asked for (`keptMoment`). False when the guest has
   * forgotten it meanwhile.
   */
  function note(id: string, now: Reservation | null, since?: number): boolean {
    if (since !== undefined && hasKeptChanged(id, since)) return false;
    noteKeptChange(id);
    const others = (all.value ?? []).filter((kept) => kept.id !== id);
    if (now) {
      const { state, day, startsAt } = now;
      // restored by the staff
      if (!ENDED.includes(state)) told.delete(id);
      others.push({ id, state, day, startsAt });
      others.sort(byVisit);
    }
    if (all.value || others.length) all.value = others;
    return true;
  }

  /** Takes it off this device; the reservation itself stays. */
  async function forget(id: string): Promise<void> {
    await postReservation("/forget", { kept: id }, FORGET_LIMIT_MS);
    endMessagesOf(id);
    note(id, null);
  }

  /**
   * The guest has seen how these ended. Without an answer the next page shows
   * them again. One after the other, because each answer sets the same cookie.
   */
  function tell(ids: readonly string[]): Promise<void> {
    telling = telling.then(async () => {
      try {
        for (const id of ids) {
          if (told.has(id)) continue;
          const body = { kept: id, isTold: true };
          await postReservation("/forget", body, FORGET_LIMIT_MS);
          told.add(id);
          noteKeptChange(id);
        }
      } catch (error) {
        console.error(
          "[reservation] told",
          domainErrorCode(error) ?? "no answer",
        );
      }
    });
    return telling;
  }

  /** The next page no longer shows what the guest was told. */
  function dropTold(): void {
    if (!all.value?.some(({ id }) => told.has(id))) return;
    all.value = all.value.filter(({ id }) => !told.has(id));
  }

  return {
    /** The next visit first; none while the restaurant takes no tables. */
    kept: computed(() =>
      (all.value ?? []).filter((one) => one.state !== "off"),
    ),
    /** Also those that cannot be shown now. */
    all: computed(() => all.value ?? []),
    isEnded: ({ state }: KeptReservation) => ENDED.includes(state),
    refresh,
    note,
    forget,
    tell,
    dropTold,
  };
}
