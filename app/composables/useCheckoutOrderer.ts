import type {
  Address,
  Customer,
  GuestDetails,
  Orderer,
} from "../../shared/domain";

// one orderer in the browser; the server never loads it
const order = answerOrder();

/**
 * Who orders in this session (ADR 0001, step 5): the guest after "Angaben
 * speichern", or the logged-in customer, with the billing and delivery
 * address the order uses (`/api/checkout/orderer`). `undefined` until it
 * is loaded, `null` for a visitor without details. A guest registers and
 * edits an address through the BFF; after a login or an account
 * registration (`useCustomer`, step 6) the checkout loads the orderer
 * again. A load that answers after a newer load or write is dropped. The
 * backend's rules look at the address: each saved one makes the checkout
 * load the cart and the payment methods again (`noteAddressChange`).
 */
export function useCheckoutOrderer() {
  const orderer = useState<Orderer | null | undefined>(
    "checkout-orderer",
    () => undefined,
  );

  // the session's customer (`useCustomer`, header "Mein Konto"): the
  // guest; taken here, after an await there is no app context
  const customer = useState<Customer | null | undefined>("customer");

  const { noteAddressChange } = useCheckoutMethods();

  /** What a write answered: newer than every load still running. */
  function adopt(next: Orderer) {
    order.outdate();
    orderer.value = next;
    noteAddressChange();
  }

  /**
   * Saves details; without an answer, the BFF's or the backend's, they may
   * have been saved as well.
   */
  async function save(request: () => Promise<Orderer>): Promise<Orderer> {
    try {
      const next = await queuedWrite(() => withStaleRetry(request));
      adopt(next);
      return next;
    } catch (error) {
      const code = domainErrorCode(error);
      if (!code || code === "backend_unavailable") noteAddressChange();
      throw error;
    }
  }

  async function refresh(): Promise<Orderer | null> {
    const counts = order.ask();
    const before = customer.value?.id;
    const answer = await $fetch<{ orderer: Orderer | null }>(
      "/api/checkout/orderer",
    );
    const now = customer.value?.id;
    // a login or logout meanwhile: only the new customer counts
    const isOthers = now !== before && answer.orderer?.customer.id !== now;
    if (!counts() || isOthers) return orderer.value ?? null;
    // a login on this page; on a page just opened the backend knew it
    const isNew = orderer.value === null && !!answer.orderer;
    orderer.value = answer.orderer;
    if (isNew) noteAddressChange();
    return answer.orderer;
  }

  async function registerGuest(details: GuestDetails): Promise<Orderer> {
    const next = await save(() =>
      limitedFetch<Orderer>("/api/checkout/guest", {
        method: "POST",
        body: details,
      }),
    );
    customer.value = next.customer;
    return next;
  }

  function updateAddress(address: Address): Promise<Orderer> {
    const { id, ...fields } = address;
    return save(() =>
      limitedFetch<Orderer>(
        `/api/checkout/orderer/addresses/${encodeURIComponent(id ?? "")}`,
        { method: "PATCH", body: fields },
      ),
    );
  }

  return {
    orderer: computed(() => orderer.value),
    refresh,
    registerGuest,
    updateAddress,
  };
}
