import type {
  AccountReservationPage,
  Customer,
  GuestDetails,
  Orderer,
} from "../../shared/domain";

export type RegistrationAnswer = {
  customer: Customer;
  /** Double opt-in: the e-mail is to be confirmed before the login. */
  confirmationRequired: boolean;
};

/** A write of the account through the browser's one write queue. */
const write = <T>(
  path: string,
  method: "POST" | "PATCH" | "DELETE",
  body?: unknown,
) =>
  queuedWrite(() =>
    withStaleRetry(() =>
      limitedFetch<T>(path, {
        method,
        ...(body === undefined
          ? {}
          : { body: body as Record<string, unknown> }),
      }),
    ),
  );

/**
 * The session's customer (ADR 0001, step 6): the logged-in customer, the
 * guest of the session or null, from `GET /api/account` (the server
 * renders it, so the header knows the login on the first paint). Login,
 * logout, registration and its confirmation go through the BFF, which
 * reseals the session; the app reloads the cart, the checkout's methods
 * and the wishlist when `isLoggedIn` changes (app.vue). Passwords only
 * travel in the request bodies of these writes.
 */
export function useCustomer() {
  const customer = useState<Customer | null | undefined>(
    "customer",
    () => undefined,
  );
  // the account's addresses and orders of the customer before (another
  // login, a logout, a deletion in the same tab) are never shown again
  const addresses = useState<unknown>("account-addresses", () => null);
  const orders = useState<unknown>("account-orders", () => null);
  // nor who orders (`useCheckoutOrderer`)
  const orderer = useState<Orderer | null | undefined>("checkout-orderer");
  const kept = useState<unknown>("kept-reservations");
  const reservations = useState<AccountReservationPage | "off" | undefined>(
    "account-reservations",
  );
  // the server marks a customer's answers while the shop has them (#746);
  // other answers say nothing about it
  const withReservations = useState<true | undefined>(
    "account-has-reservations",
  );
  const forgetReservations = () => {
    if (reservations.value) reservations.value = undefined;
  };
  /** Somebody leaves this device: nothing of their tables stays on it. */
  const forgetKept = () => {
    leaveTables();
    // also what is still on its way
    noteAllForgotten();
    if (kept.value) kept.value = undefined;
  };
  /** `left`: the mark of `tablesLeft.ts` when `next` was asked for. */
  const switchTo = (next: Customer | null, left = tablesLeft()) => {
    seeTablesLeft(left);
    if (orderer.value && orderer.value.customer.id !== next?.id) {
      orderer.value = undefined;
    }
    if (next?.id !== customer.value?.id) {
      switchAccount();
      addresses.value = null;
      orders.value = null;
      forgetReservations();
      // a request without an answer is not the next one's (#746)
      if (import.meta.client && next && !next.guest && hasTableAttempt()) {
        void import("~/utils/tableRequestAttempt").then(
          ({ keptTableAttempt }) => keptTableAttempt(next.id),
          () => {}, // the form looks for itself
        );
      }
    }
    if ((next as { hasReservations?: true } | null)?.hasReservations) {
      withReservations.value = true;
    }
    customer.value = next;
  };
  async function refresh(): Promise<Customer | null> {
    const left = tablesLeft();
    // during server-side rendering the request's cookie goes along, and a
    // session the read sealed anew comes back with the page
    const answer = await guardedAccountRead((signal) =>
      fetchPassingCookies<{ customer: Customer | null }>("/api/account", {
        signal,
      }),
    );
    // a login or logout while it ran: that answer is the newer one
    if (!answer) return customer.value ?? null;
    switchTo(answer.customer, left);
    return answer.customer;
  }

  async function login(email: string, password: string): Promise<Customer> {
    const next = await write<Customer>("/api/account/login", "POST", {
      email,
      password,
    });
    switchTo(next);
    return next;
  }

  /**
   * `keepsReservations`: the guest only takes an order off this device; a
   * real logout takes the reservations it keeps along (#714).
   */
  async function logout(keepsReservations = false): Promise<void> {
    await write(
      "/api/account/logout",
      "POST",
      keepsReservations ? { keepsReservations } : undefined,
    );
    if (!keepsReservations) forgetKept();
    switchTo(null);
    // also when the customer was never loaded in this tab
    switchAccount();
    addresses.value = null;
    orders.value = null;
    forgetReservations();
  }

  async function register(
    details: GuestDetails & { password: string },
  ): Promise<RegistrationAnswer> {
    const answer = await write<RegistrationAnswer>(
      "/api/account/register",
      "POST",
      details,
    );
    if (!answer.confirmationRequired) switchTo(answer.customer);
    return answer;
  }

  async function confirmRegistration(
    parameters: Record<string, string>,
  ): Promise<Customer> {
    const next = await write<Customer>(
      "/api/account/register/confirm",
      "POST",
      parameters,
    );
    switchTo(next);
    return next;
  }

  async function updateProfile(change: {
    firstName: string;
    lastName: string;
  }): Promise<Customer> {
    const next = await write<Customer>("/api/account/profile", "PATCH", change);
    switchTo(next);
    return next;
  }

  async function changeEmail(email: string, password: string) {
    const next = await write<Customer>("/api/account/email", "POST", {
      email,
      password,
    });
    switchTo(next);
    return next;
  }

  /** `loggedIn: false`: changed, the customer logs in again with it. */
  async function changePassword(currentPassword: string, newPassword: string) {
    const answer = await write<{ loggedIn: boolean }>(
      "/api/account/password",
      "POST",
      { currentPassword, newPassword },
    );
    // the backend logged the session out: the tab shows it so
    if (answer?.loggedIn === false) switchTo(null);
    return answer;
  }

  const requestPasswordReset = (email: string) =>
    write<null>("/api/account/password-reset", "POST", { email });

  const resetPassword = (token: string, newPassword: string) =>
    write<null>("/api/account/password-reset/confirm", "POST", {
      token,
      newPassword,
    });

  async function deleteAccount(): Promise<void> {
    await write("/api/account", "DELETE");
    forgetKept();
    switchTo(null);
  }

  return {
    customer: computed(() => customer.value ?? null),
    /** Loaded: null is a visitor, undefined not asked yet. */
    loaded: computed(() => customer.value !== undefined),
    isLoggedIn: computed(() => !!customer.value && !customer.value.guest),
    isGuest: computed(() => customer.value?.guest === true),
    /** Logged in, and the shop shows table reservations in accounts. */
    hasReservations: computed(
      () =>
        !!customer.value && !customer.value.guest && !!withReservations.value,
    ),
    refresh,
    login,
    logout,
    register,
    confirmRegistration,
    updateProfile,
    changeEmail,
    changePassword,
    requestPasswordReset,
    resetPassword,
    deleteAccount,
  };
}
