import type { KeptReservation, Reservation } from "../../shared/domain";

const KEY = "shopbite-tables-asked";
/** The backend answers a device 60 times a minute, for all it asks. */
const REFRESH_AFTER_MS = 60_000;
/** The requests of the server run side by side, each at 10 s. */
const REFRESH_LIMIT_MS = 15_000;
const FORGET_LIMIT_MS = 15_000;
const ENDED: readonly string[] = ["declined", "cancelled", "over"];

/** Browser only: counts what the guest did, which beats a running refresh. */
let changes = 0;

/** When this tab asked last, also before a reload. */
function askedAgo(): number {
  try {
    const ago = Date.now() - Number(sessionStorage.getItem(KEY));
    return ago >= 0 ? ago : Infinity;
  } catch {
    return Infinity;
  }
}

/**
 * The reservations this device keeps (#714): known with the page, from the
 * server (`server/utils/keptReservations.ts`), asked for once a minute at the
 * most, and only while there is one. The states and events are the table in
 * `test/nuxt/useKeptReservations.test.ts`; change it there first.
 */
export function useKeptReservations() {
  const all = useState<readonly KeptReservation[] | undefined>(
    "kept-reservations",
  );

  /** How they stand now; without an answer they stay as they were known. */
  async function refresh(): Promise<void> {
    if (!all.value?.length || askedAgo() < REFRESH_AFTER_MS) return;
    try {
      sessionStorage.setItem(KEY, String(Date.now()));
    } catch {
      // no storage: each page asks once
    }
    const before = changes;
    try {
      const { reservations } = await postReservation<{
        reservations: KeptReservation[];
      }>("/kept", {}, REFRESH_LIMIT_MS);
      if (before !== changes || !Array.isArray(reservations)) return;
      all.value = reservations;
    } catch (error) {
      console.error(
        "[reservation] kept",
        domainErrorCode(error) ?? "no answer",
      );
    }
  }

  /** What another answer said about one; null: it is not kept any more. */
  function note(id: string, now: Reservation | null): void {
    changes++;
    const others = (all.value ?? []).filter((kept) => kept.id !== id);
    if (now && !ENDED.includes(now.state)) {
      const { state, day, startsAt } = now;
      others.push({ id, state, day, startsAt });
      others.sort(
        (one, other) => Date.parse(one.startsAt) - Date.parse(other.startsAt),
      );
    }
    if (all.value || others.length) all.value = others;
  }

  /** Takes it off this device; the reservation itself stays. */
  async function forget(id: string): Promise<void> {
    await postReservation("/forget", { kept: id }, FORGET_LIMIT_MS);
    note(id, null);
  }

  /** Those that ended were told: the next page no longer shows them. */
  function dropEnded(): void {
    all.value = all.value?.filter(({ state }) => !ENDED.includes(state));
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
    dropEnded,
  };
}
