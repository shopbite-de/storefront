import type {
  RequestedReservation,
  Reservation,
  TableOptions,
  TableRequest,
  TableWish,
} from "../../shared/domain";
import type { ContactSender } from "./ContactPort";

/** Who asks, for the backend's limits per visitor address. */
export type ReservationSender = ContactSender;

/**
 * Reservations (#714): a guest asks for a table and follows the restaurant's
 * answer. Shop-wide: it needs no session, whoever has the code of a
 * reservation may read and cancel it. The backend alone decides what is
 * free; whether guests can ask at all is `ShopConfig.reservations`.
 *
 * Every method may answer `rate_limited` (`details.retryAfterSeconds`),
 * `reservations_off` and `backend_unavailable`: after the last one nothing
 * is certain, and the same request may be sent again.
 *
 * Shopware: the ShopBite plugin's `/shopbite/reservation*`.
 */
export interface ReservationPort {
  /** The wished time when it is free, else others near it. */
  findTables(wish: TableWish, sender: ReservationSender): Promise<TableOptions>;
  /**
   * Asks for a table. With an `attemptId` the backend knows already it
   * answers that reservation as it is now. `reservation_not_available`
   * when the table is gone (`details.options`: new `TableOptions`),
   * `validation_failed` with `details.fields`.
   */
  request(
    request: TableRequest,
    sender: ReservationSender,
  ): Promise<RequestedReservation>;
  /** `not_found` for a code of no reservation. */
  getReservation(code: string, sender: ReservationSender): Promise<Reservation>;
  /**
   * The reservation afterwards; one cancelled before stays so.
   * `reservation_not_cancellable` once it is too late
   * (`details.reservation`: how it stands), `not_found` as above.
   */
  cancel(code: string, sender: ReservationSender): Promise<Reservation>;
}
