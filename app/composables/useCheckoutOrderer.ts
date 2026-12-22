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
 * again. A load that answers after a newer load or write is dropped. With
 * delivery areas in effect a new address is checked (`useDeliveryAreas`);
 * it shows at once and does not wait for the check.
 */
export function useCheckoutOrderer() {
  const orderer = useState<Orderer | null | undefined>(
    "checkout-orderer",
    () => undefined,
  );

  // the session's customer (`useCustomer`, header "Mein Konto"): the
  // guest; taken here, after an await there is no app context
  const customer = useState<Customer | null | undefined>("customer");

  const { checkAddress } = useDeliveryAreas();
  /** What a write answered: newer than every load still running. */
  function adopt(next: Orderer) {
    order.outdate();
    orderer.value = next;
    void checkAddress({ changed: true });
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
    orderer.value = answer.orderer;
    if (answer.orderer) void checkAddress();
    return answer.orderer;
  }

  async function registerGuest(details: GuestDetails): Promise<Orderer> {
    const next = await queuedWrite(() =>
      withStaleRetry(() =>
        $fetch<Orderer>("/api/checkout/guest", {
          method: "POST",
          body: details,
        }),
      ),
    );
    adopt(next);
    customer.value = next.customer;
    return next;
  }

  async function updateAddress(address: Address): Promise<Orderer> {
    const { id, ...fields } = address;
    const next = await queuedWrite(() =>
      withStaleRetry(() =>
        $fetch<Orderer>(
          `/api/checkout/orderer/addresses/${encodeURIComponent(id ?? "")}`,
          { method: "PATCH", body: fields },
        ),
      ),
    );
    adopt(next);
    return next;
  }

  return {
    orderer: computed(() => orderer.value),
    refresh,
    registerGuest,
    updateAddress,
  };
}
