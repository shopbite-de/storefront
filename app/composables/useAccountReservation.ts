import type {
  AccountReservation,
  FollowedReservation,
} from "../../shared/domain";

type Answer = AccountReservation &
  Pick<FollowedReservation, "calendar" | "messages">;

/**
 * The server's page waits no longer for the reservation, and comes without.
 */
const FIRST_LIMIT_MS = 2_000;
/** As `useReservation` reads one; a login that has ended takes longer. */
const READ_LIMIT_MS = 30_000;
/** The server cancels, and then asks about what this device keeps. */
const CANCEL_LIMIT_MS = 45_000;

const pathOf = (id: string) =>
  `/api/account/reservations/${encodeURIComponent(id)}`;

/**
 * The answer the server's page already shows (#747): what comes later is the
 * page's largest paint, whatever its words. Null when there is none in time,
 * for an unknown id, and in the browser after the first page: it asks itself
 * then, and says what is wrong.
 */
export async function useFirstAccountReservation(
  id: string,
): Promise<Answer | null> {
  const first = useState<Answer | null>("account-reservation", () => null);
  if (import.meta.server) {
    first.value = await answeredWithin(FIRST_LIMIT_MS, (signal) =>
      fetchPassingCookies<Answer>(pathOf(id), { signal }),
    ).catch(() => null);
    return first.value;
  }
  const answer = first.value;
  // not for the next page, nor for the next customer
  first.value = null;
  return answer?.id === id ? answer : null;
}

/**
 * One of the customer's reservations by its id in the account (#746), on the
 * rules of `useReservation`. A cancel here also ends what this device keeps
 * of the same table, so that no bar goes on announcing it.
 */
export function useAccountReservation(id: Readonly<Ref<string>>) {
  const { note: noteKept } = useKeptReservations();
  const { note } = useAccountReservations();
  const { refresh: refreshCustomer, customer } = useCustomer();

  async function read(what: "status" | "cancel", of: string) {
    const path = pathOf(of);
    try {
      if (what === "cancel") {
        const { told, ...answer } = await queuedWrite(() =>
          withStaleRetry(() =>
            limitedFetch<Answer & { told?: string[] }>(
              `${path}/cancel`,
              { method: "POST" },
              CANCEL_LIMIT_MS,
            ),
          ),
        );
        for (const kept of told ?? []) noteKept(kept, null);
        note(answer);
        return answer;
      }
      const answer = await guardedAccountRead(() =>
        answeredWithin(
          READ_LIMIT_MS,
          (signal) => $fetch(path, { retry: 0, signal }) as Promise<Answer>,
        ),
      );
      // somebody else has logged in: the page is on its way out
      if (!answer) throw new Error("no answer");
      note(answer);
      return answer;
    } catch (error) {
      if (domainErrorCode(error) === "unauthenticated") {
        // the layout leads to the login then
        await refreshCustomer().catch(() => {});
      }
      throw error;
    }
  }

  return useReservation(id, {
    shape: /^[\w-]{1,64}$/,
    read,
    tableRef: (account) =>
      customer.value && { account, customer: customer.value.id },
  });
}
