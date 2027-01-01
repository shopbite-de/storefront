import type {
  AccountReservation,
  AccountReservationPage,
} from "../../shared/domain";

/** One request of the server at 10 s, more when a login has ended. */
const LIST_LIMIT_MS = 30_000;

// one list in the browser; the server never loads it
const order = answerOrder();
/** What was heard about single ones, for lists that were asked for before. */
const heard = new Map<string, { at: number; now: AccountReservation }>();
let clock = 0;

/** `page` with what another answer said about one of them. */
function withNews(
  page: AccountReservationPage,
  now: AccountReservation,
): AccountReservationPage {
  const before = page.reservations.find(({ id }) => id === now.id);
  if (!before) return page;
  return {
    ...page,
    upcoming:
      page.upcoming - Number(before.isUpcoming) + Number(now.isUpcoming),
    reservations: page.reservations.map((one) =>
      one.id === now.id ? now : one,
    ),
  };
}

/**
 * The customer's table reservations (#746), a page at a time, and whether
 * the account shows them at all: while guests can ask for a table, or one is
 * to come. Not with the feature off (`hasReservations`), nor with a backend
 * that has none in accounts. The states and events are the table in
 * `test/nuxt/accountReservations.test.ts`; change it there first.
 */
export function useAccountReservations() {
  const known = useState<AccountReservationPage | "off" | undefined>(
    "account-reservations",
  );
  const { hasReservations, refresh: refreshCustomer } = useCustomer();
  const { config } = useShopConfig();

  /** A read of the configuration that fails empties it: the last one counts. */
  const isOffered = computed<boolean>((last) =>
    config.value ? !!config.value.reservations : (last ?? false),
  );
  const page = computed(() =>
    known.value === "off" ? null : (known.value ?? null),
  );
  const isOff = computed(() => known.value === "off");

  /**
   * Without an answer it fails, and what was known stays. A login that has
   * ended meanwhile is found out (the account's pages then lead to the login).
   */
  async function load(number = 1): Promise<void> {
    const isNewest = order.ask();
    const since = clock;
    try {
      const answer = await guardedAccountRead(() =>
        answeredWithin(
          LIST_LIMIT_MS,
          (signal) =>
            $fetch("/api/account/reservations", {
              query: { page: number },
              retry: 0,
              signal,
            }) as Promise<AccountReservationPage>,
        ),
      );
      if (!answer) return;
      // a hotspot's login page answers 200 too
      if (!Array.isArray(answer.reservations)) throw new Error("no answer");
      if (!isNewest()) return;
      known.value = [...heard.values()]
        .filter(({ at }) => at > since)
        .reduce((list, { now }) => withNews(list, now), answer);
    } catch (error) {
      const code = domainErrorCode(error);
      if (code === "reservations_off") {
        if (isNewest()) known.value = "off";
        return;
      }
      if (code === "unauthenticated") await refreshCustomer().catch(() => {});
      throw error;
    }
  }

  /**
   * What another answer said about one of them, for the list that is there and
   * for one still on its way, which may be older.
   */
  function note(now: AccountReservation): void {
    heard.set(now.id, { at: ++clock, now });
    if (page.value) known.value = withNews(page.value, now);
  }

  return {
    page,
    isOff,
    isOffered,
    isShown: computed(
      () =>
        hasReservations.value &&
        !isOff.value &&
        (isOffered.value || !!page.value?.upcoming),
    ),
    load,
    note,
  };
}
