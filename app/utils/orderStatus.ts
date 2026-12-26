import type { Order, OrderStatus, PaymentStatus } from "../../shared/domain";
import {
  DEFAULT_LEAD_MINUTES,
  formatClock,
  MINUTES_PER_DAY,
  restaurantNow,
} from "./restaurantTime";

/**
 * The messages that name an order's status on the order pages
 * (`order.orderStatus.*`; in German Shopware's names).
 */
export const ORDER_STATUS_MESSAGE: Readonly<Record<OrderStatus, string>> = {
  open: "order.orderStatus.open",
  in_progress: "order.orderStatus.inProgress",
  completed: "order.orderStatus.completed",
  cancelled: "order.orderStatus.cancelled",
};

/** The messages that name an order's payment status (`order.paymentStatus.*`). */
export const PAYMENT_STATUS_MESSAGE: Readonly<Record<PaymentStatus, string>> = {
  open: "order.paymentStatus.open",
  paid: "order.paymentStatus.paid",
  failed: "order.paymentStatus.failed",
  cancelled: "order.paymentStatus.cancelled",
  refunded: "order.paymentStatus.refunded",
};

/**
 * `GET /api/orders/[orderId]`: the order, marked while its pages follow its
 * state (#647, in preview: `isFeatureOn("orderStatus")` on the server).
 * Without the mark they show it as they did before and ask once.
 */
export type OrderAnswer = Order & Readonly<{ followsStatus?: true }>;

/** The state `plugins/order-status.server.ts` sets while they do. */
export const ORDER_ROOM_KEY = "order-pages-hold-room";

/** Order states after which nothing more happens. */
export const isFinalStatus = (status: OrderStatus): boolean =>
  status === "completed" || status === "cancelled";

/** The pause between two questions for the state of an order. */
export const STATUS_PAUSE_MS = 15_000;
/** The longest pause while the state cannot be read. */
const STATUS_LONGEST_PAUSE_MS = 60_000;

/** The pause after an answer: 15 s, after failures in a row 30, then 60 s. */
export const statusPause = (failures: number): number =>
  Math.min(STATUS_LONGEST_PAUSE_MS, STATUS_PAUSE_MS * 2 ** failures);

/**
 * How long after the time an order is due its pages still ask. An evening
 * in a kitchen lasts four to five hours, and an order for later in it
 * carries its wished time: one that is three hours late is no longer being
 * cooked, its state was only never set (a shop without a receipt printer
 * leaves every order open).
 */
const COOKING_ENDS_AFTER_MINUTES = 180;

type Timed = Pick<Order, "placedAt" | "wishedTime">;

/** Date and minutes on the restaurant's clock at which the order is due. */
function dueAt(order: Timed, leadMinutes: number, timeZone: string) {
  const { wishedTime } = order;
  return wishedTime
    ? { date: wishedTime.date, minutes: wishedTime.time.minutes }
    : restaurantNow(
        new Date(new Date(order.placedAt).getTime() + leadMinutes * 60_000),
        timeZone,
      );
}

/**
 * When the guest can expect the order: the wished time, else about the
 * method's lead time after the order; null when neither is known.
 */
export function expectedTime(
  order: Timed,
  leadMinutes: number | null,
  timeZone: string,
): { time: string; isApproximate: boolean } | null {
  if (!order.wishedTime && leadMinutes === null) return null;
  return {
    time: formatClock(dueAt(order, leadMinutes ?? 0, timeZone).minutes),
    isApproximate: !order.wishedTime,
  };
}

/** Whether no kitchen is still cooking this order. */
export function isPastCooking(
  order: Timed,
  leadMinutes: number | null,
  timeZone: string,
  now: Date,
): boolean {
  const due = dueAt(order, leadMinutes ?? DEFAULT_LEAD_MINUTES, timeZone);
  const here = restaurantNow(now, timeZone);
  const days = (Date.parse(here.date) - Date.parse(due.date)) / 86_400_000;
  const late = days * MINUTES_PER_DAY + here.minutes - due.minutes;
  return late >= COOKING_ENDS_AFTER_MINUTES;
}
