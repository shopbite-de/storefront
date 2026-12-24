import type {
  CheckoutSelection,
  Id,
  PaymentMethod,
  ShippingMethod,
} from "../../shared/domain";

let pendingSelection: Promise<CheckoutSelection> | undefined;
let pendingPaymentMethods:
  { change: number; answer: Promise<readonly PaymentMethod[]> } | undefined;
// one selection in the browser; the server never writes it
const order = answerOrder();
let picks = 0;
// the newest pick of each method, answered or not
let newestPicks: Picked = {};
// the unanswered writes (`unansweredWrites`) a read has waited for
let settled = 0;

type MethodField = keyof CheckoutSelection;
/** Methods picked, each with its pick's number. */
type Picked = Partial<Record<MethodField, { id: Id; pick: number }>>;

/** A payment method the checkout took instead of a blocked one. */
export type PaymentReplacement = {
  /** The blocked method's name; null when the backend does not say it. */
  before: string | null;
  after: Id;
  pick: number;
};

/**
 * The shipping and payment method of the visitor's next order (ADR 0001,
 * step 5): `/api/checkout/selection` (`CheckoutSelection`, also before
 * anything is in the cart) and the payment methods the visitor can use
 * now (`/api/checkout/payment-methods`). Shared app-wide; loaded in the
 * browser by the components that show them (menu order mode, checkout).
 * `selection` is what the backend saved, `shown` what a choice shows: the
 * guest's newest pick until its answer, then the saved method.
 */
export function useCheckoutMethods() {
  const selection = useState<CheckoutSelection | null>(
    "checkout-selection",
    () => null,
  );
  const picked = useState<Picked>("checkout-picked-methods", () => ({}));
  // a save got no answer and the selection could not be read since
  const isUnsure = useState("checkout-selection-unsure", () => false);
  const paymentMethods = useState<readonly PaymentMethod[]>(
    "checkout-payment-methods",
    () => [],
  );
  // which payment methods there are can depend on the shipping method and
  // the address: how often a saved one changed, the change `paymentMethods`
  // belongs to and the one whose list could not be loaded
  const rulesChange = useState("checkout-rules-change", () => 0);
  const listedChange = useState("checkout-listed-change", () => 0);
  const unlistedChange = useState("checkout-unlisted-change", () => 0);
  // the newest replacement by the guard, until the guest picks a payment
  const replacement = useState<PaymentReplacement | null>(
    "checkout-payment-replacement",
    () => null,
  );
  const { shippingMethods } = useShippingMethods();

  const selectedShippingMethod = computed<ShippingMethod | null>(
    () =>
      shippingMethods.value?.find(
        (method) => method.id === selection.value?.shippingMethodId,
      ) ?? null,
  );
  const selectedPaymentMethod = computed<PaymentMethod | null>(
    () =>
      paymentMethods.value.find(
        (method) => method.id === selection.value?.paymentMethodId,
      ) ?? null,
  );

  const shown = computed<CheckoutSelection>(() => ({
    shippingMethodId:
      picked.value.shippingMethodId?.id ??
      selection.value?.shippingMethodId ??
      null,
    paymentMethodId:
      picked.value.paymentMethodId?.id ??
      selection.value?.paymentMethodId ??
      null,
  }));

  function adopt(next: CheckoutSelection): CheckoutSelection {
    // nothing was known before a pick: a list may be of either method
    const isNewShipping = selection.value
      ? selection.value.shippingMethodId !== next.shippingMethodId
      : !!newestPicks.shippingMethodId;
    if (isNewShipping) rulesChange.value++;
    selection.value = next;
    isUnsure.value = false;
    return next;
  }

  /** Whether a write that got no answer may still change what is saved. */
  const mayChange = () => isUnsure.value || unansweredWrites() !== settled;

  /**
   * Reads the saved selection; older than a save's answer it is dropped.
   * After a write without an answer the read waits on the server until that
   * write is through; when that takes too long, it rejects and the
   * selection stays unsure.
   */
  async function readSelection(): Promise<CheckoutSelection> {
    const counts = order.ask();
    const waitsFor = unansweredWrites();
    const query = mayChange() ? { settled: "1" } : undefined;
    const next = await answeredWithin(READ_LIMIT_MS, (signal) =>
      $fetch<CheckoutSelection>("/api/checkout/selection", { query, signal }),
    );
    if (query) settled = Math.max(settled, waitsFor);
    if (!counts() && selection.value) return selection.value;
    return adopt(next);
  }

  /** Loads the selection; components asking at once share one request. */
  function refreshSelection(): Promise<CheckoutSelection> {
    // no shared request on the server: it would span unrelated requests
    if (import.meta.server) return readSelection();
    pendingSelection ??= readSelection().finally(() => {
      pendingSelection = undefined;
    });
    return pendingSelection;
  }

  async function readPaymentMethods(
    change: number,
  ): Promise<readonly PaymentMethod[]> {
    // of another shipping method or address than saved since: not shown
    const isLate = () => change !== rulesChange.value;
    try {
      const next = await answeredWithin(PAYMENT_LIST_LIMIT_MS, (signal) =>
        $fetch<readonly PaymentMethod[]>("/api/checkout/payment-methods", {
          signal,
        }),
      );
      if (isLate()) return loadPaymentMethods();
      paymentMethods.value = next;
      listedChange.value = change;
      return next;
    } catch (error) {
      if (isLate()) return loadPaymentMethods();
      unlistedChange.value = change;
      throw error;
    }
  }

  /**
   * Loads the payment methods the backend offers with the saved shipping
   * method and address; components asking at once share one request. When it
   * fails, the list stays as it was.
   */
  function loadPaymentMethods(): Promise<readonly PaymentMethod[]> {
    const change = rulesChange.value;
    if (pendingPaymentMethods?.change === change) {
      return pendingPaymentMethods.answer;
    }
    const pending = {
      change,
      answer: readPaymentMethods(change).finally(() => {
        if (pendingPaymentMethods === pending) {
          pendingPaymentMethods = undefined;
        }
      }),
    };
    pendingPaymentMethods = pending;
    return pending.answer;
  }

  /** The payment methods, loaded if what they depend on changed since. */
  async function followRules(): Promise<readonly PaymentMethod[]> {
    return listedChange.value === rulesChange.value
      ? paymentMethods.value
      : loadPaymentMethods();
  }

  /**
   * Saves a method. A save that failed may have landed all the same (its
   * answer was lost), so the selection is read again, before the next
   * write: rejects unless it holds the method.
   */
  async function save(field: MethodField, id: Id): Promise<CheckoutSelection> {
    try {
      const next = await withStaleRetry(() =>
        limitedFetch<CheckoutSelection>(
          "/api/checkout/selection",
          { method: "POST", body: { [field]: id } },
          SELECTION_LIMIT_MS,
        ),
      );
      order.outdate();
      return adopt(next);
    } catch (error) {
      order.outdate();
      isUnsure.value = true;
      const saved = await readSelection().catch(() => null);
      if (saved?.[field] !== id) throw error;
      return saved;
    }
  }

  async function select(field: MethodField, id: Id) {
    const pick = ++picks;
    newestPicks = { ...newestPicks, [field]: { id, pick } };
    picked.value = { ...picked.value, [field]: { id, pick } };
    try {
      return await queuedWrite(() => save(field, id));
    } finally {
      // a newer pick stays shown until its own answer
      if (picked.value[field]?.pick === pick) {
        picked.value = { ...picked.value, [field]: undefined };
      }
    }
  }

  /** The guest's own pick: what the guard replaced before is settled. */
  function selectPaymentMethod(id: Id) {
    replacement.value = null;
    return select("paymentMethodId", id);
  }

  /** Selects a method instead of the blocked one named `before`. */
  async function replacePaymentMethod(id: Id, before: string | null) {
    const saved = select("paymentMethodId", id);
    const pick = picks;
    await saved;
    // the guest has picked another one meanwhile
    if (newestPicks.paymentMethodId?.pick !== pick) return;
    replacement.value = { before, after: id, pick };
  }

  /**
   * Remembers the methods shown now and answers them later with the picks
   * made since on this page (the guest's, or the guard's instead of a
   * blocked payment method). A method that only came with an answer of the
   * backend, e.g. another tab's, is not taken over.
   */
  function followShown(): () => CheckoutSelection {
    const before = shown.value;
    const since = picks;
    const now = (field: MethodField) => {
      const newest = newestPicks[field];
      return newest && newest.pick > since ? newest.id : before[field];
    };
    return () => ({
      shippingMethodId: now("shippingMethodId"),
      paymentMethodId: now("paymentMethodId"),
    });
  }

  /**
   * Whether the methods shown are the saved ones. Asks the backend only
   * after a write whose outcome is unknown (also one of the cart: the cart
   * loaded next then has it), or when `seen`, the methods of a cart just
   * loaded, has another one (null says nothing): a save from before a
   * reload landed late, or another tab changed it. Rejects when it cannot
   * tell.
   */
  async function confirmSelection(
    seen?: CheckoutSelection | null,
  ): Promise<boolean> {
    const differs = (field: MethodField) =>
      !!seen?.[field] && seen[field] !== selection.value?.[field];
    if (
      !mayChange() &&
      !differs("shippingMethodId") &&
      !differs("paymentMethodId")
    ) {
      return true;
    }
    const before = selection.value;
    const saved = await readSelection();
    return (
      !isUnsure.value &&
      saved.shippingMethodId === before?.shippingMethodId &&
      saved.paymentMethodId === before?.paymentMethodId
    );
  }

  return {
    selection: computed(() => selection.value),
    shown,
    /** Whether a pick of this method waits for its answer. */
    isSaving: (field: MethodField) => !!picked.value[field],
    paymentMethods: computed(() => paymentMethods.value),
    /**
     * Whether `paymentMethods` are those of the shipping method or address
     * before and the new ones are on their way; false once they could not be
     * loaded.
     */
    arePaymentMethodsOutdated: computed(
      () =>
        listedChange.value !== rulesChange.value &&
        unlistedChange.value !== rulesChange.value,
    ),
    /** Whether the ones for the newest change could not be loaded. */
    arePaymentMethodsMissing: computed(
      () =>
        listedChange.value !== rulesChange.value &&
        unlistedChange.value === rulesChange.value,
    ),
    /**
     * Counts what the backend's rules look at: each new saved shipping
     * method or address. The cart and the payment methods follow it.
     */
    rulesChange: computed(() => rulesChange.value),
    /** An address was saved: also the same one, or without an answer. */
    noteAddressChange: () => {
      rulesChange.value++;
    },
    followRules,
    selectedShippingMethod,
    selectedPaymentMethod,
    refreshSelection,
    followShown,
    confirmSelection,
    loadPaymentMethods,
    selectShippingMethod: (id: Id) => select("shippingMethodId", id),
    selectPaymentMethod,
    replacePaymentMethod,
    /** The replacement the page has to tell; null for another method. */
    paymentReplacement: computed(() =>
      replacement.value?.after === selection.value?.paymentMethodId
        ? replacement.value
        : null,
    ),
    /** It has been told and ordered by. */
    forgetPaymentReplacement: () => {
      replacement.value = null;
    },
  };
}
