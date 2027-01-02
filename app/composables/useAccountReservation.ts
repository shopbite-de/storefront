import type {
  AccountReservation,
  FollowedReservation,
} from "../../shared/domain";

type Answer = AccountReservation & Pick<FollowedReservation, "calendar">;

/** As `useReservation` reads one; a login that has ended takes longer. */
const READ_LIMIT_MS = 30_000;
/** The server cancels, and then asks about what this device keeps. */
const CANCEL_LIMIT_MS = 45_000;

/**
 * One of the customer's reservations by its id in the account (#746), on the
 * rules of `useReservation`. A cancel here also ends what this device keeps
 * of the same table, so that no bar goes on announcing it.
 */
export function useAccountReservation(id: Readonly<Ref<string>>) {
  const { note: noteKept } = useKeptReservations();
  const { note } = useAccountReservations();
  const { refresh: refreshCustomer } = useCustomer();

  async function read(what: "status" | "cancel", of: string) {
    const path = `/api/account/reservations/${encodeURIComponent(of)}`;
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

  return useReservation(id, { shape: /^[\w-]{1,64}$/, read });
}
