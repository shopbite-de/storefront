import type {
  AccountReservation,
  AccountReservationPage,
  Id,
  RequestedReservation,
  Reservation,
  TableOptions,
  TableRequest,
  TableWish,
} from "../../shared/domain";
import type { ContactSender } from "./ContactPort";
import type { BackendSession } from "./session";

/** Who asks, for the backend's limits per visitor address. */
export type ReservationSender = ContactSender;

/**
 * Reservations (#714): a guest asks for a table and follows the restaurant's
 * answer. Shop-wide: it needs no session, whoever has the code of a
 * reservation may read and cancel it. The backend alone decides what is
 * free; whether guests can ask at all is `ShopConfig.reservations`.
 *
 * A customer finds what was asked for while logged in also in the account
 * (#746), by the session alone. Nothing is matched by name or number.
 *
 * Every method may answer `rate_limited` (`details.retryAfterSeconds`),
 * `reservations_off` and `backend_unavailable`: after the last one nothing
 * is certain, and the same request may be sent again.
 *
 * Shopware: the ShopBite plugin's `/shopbite/reservation*` and
 * `/shopbite/account/reservations*` (1.21.0 and newer).
 */
export interface ReservationPort {
  /** The wished time when it is free, else others near it. */
  findTables(wish: TableWish, sender: ReservationSender): Promise<TableOptions>;
  /**
   * Asks for a table. With an `attemptId` the backend knows already it
   * answers that reservation as it is now. `reservation_not_available`
   * when the table is gone (`details.options`: new `TableOptions`),
   * `validation_failed` with `details.fields`.
   *
   * With the session of a logged-in customer it is theirs; the answer does
   * not tell. A session without a login, or one that has ended, is no reason
   * to refuse, and the session stays as it is.
   */
  request(
    request: TableRequest,
    sender: ReservationSender,
    session?: BackendSession,
  ): Promise<RequestedReservation>;
  /** `not_found` for a code of no reservation. */
  getReservation(code: string, sender: ReservationSender): Promise<Reservation>;
  /**
   * The reservation afterwards; one cancelled before stays so.
   * `reservation_not_cancellable` once it is too late
   * (`details.reservation`: how it stands), `not_found` as above.
   */
  cancel(code: string, sender: ReservationSender): Promise<Reservation>;
  /**
   * The id a reservation has in its customer's account, as far as its code
   * tells without asking; else null. To compare, never to open one.
   */
  accountIdOf(code: string): Id | null;
  /**
   * The customer's. `unauthenticated` without the login of an account;
   * `reservations_off` also for a backend that keeps none in accounts.
   */
  listReservations(
    session: BackendSession,
    page: number,
    limit: number,
  ): Promise<AccountReservationPage>;
  /** `not_found`, the same for one of somebody else and an unknown one. */
  getAccountReservation(
    session: BackendSession,
    id: Id,
  ): Promise<AccountReservation>;
  /** As `cancel`, refused as the one before. */
  cancelAccountReservation(
    session: BackendSession,
    id: Id,
  ): Promise<AccountReservation>;
}
