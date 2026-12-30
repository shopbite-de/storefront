import type {
  Order,
  OrderStatus,
  PaymentStatus,
  ServiceSchedule,
} from "../../shared/domain";
import {
  DEFAULT_LEAD_MINUTES,
  formatClock,
  MINUTES_PER_DAY,
  restaurantNow,
  servicePeriodsOn,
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

/**
 * The name of an order's status in a list or among its facts. Until the
 * kitchen has to start with an order for later (`minutesUntilKitchen`) it is
 * the one on the order's own page: "in progress" is only a printed receipt.
 */
export const orderStatusMessage = (
  status: OrderStatus,
  isForLater: boolean,
): string =>
  isForLater && !isFinalStatus(status)
    ? "order.progress.open.title"
    : ORDER_STATUS_MESSAGE[status];

/** The messages that name an order's payment status (`order.paymentStatus.*`). */
export const PAYMENT_STATUS_MESSAGE: Readonly<Record<PaymentStatus, string>> = {
  open: "order.paymentStatus.open",
  paid: "order.paymentStatus.paid",
  failed: "order.paymentStatus.failed",
  cancelled: "order.paymentStatus.cancelled",
  refunded: "order.paymentStatus.refunded",
};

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
 * The same for an order for a later day (#694) until an hour before the
 * kitchen starts: a page left open for days asks every 5 minutes. A guest who
 * comes back to it gets the state at once.
 */
export const STATUS_LONG_PAUSE_MS = 5 * 60_000;
export const STATUS_LONG_PAUSE_MINUTES = 60;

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

/** Minutes on the restaurant's clock until the order is due; negative after. */
function minutesUntilDue(
  order: Timed,
  leadMinutes: number | null,
  timeZone: string,
  now: Date,
): number {
  const due = dueAt(order, leadMinutes ?? DEFAULT_LEAD_MINUTES, timeZone);
  const here = restaurantNow(now, timeZone);
  const days = (Date.parse(due.date) - Date.parse(here.date)) / 86_400_000;
  return days * MINUTES_PER_DAY + due.minutes - here.minutes;
}

/**
 * How long before its last possible moment (the wished time minus the
 * method's lead time) a kitchen may start with an order. Within it the
 * words are those of an order for now; also more than the few minutes a
 * guest who wants to eat now chooses on top of the earliest time.
 */
const KITCHEN_MARGIN_MINUTES = 30;

/**
 * Minutes until the kitchen has to start with an order for later (#653);
 * 0 for one for now, for an order without a wished time, and from then on.
 * Until then an order "in progress" is only a printed receipt. No kitchen
 * starts before the opening the order is for (#707; `schedule`, null: not
 * known), also while an earlier one still runs: a start that stands still can
 * not be taken back once it has passed. Without an opening (a holiday entered
 * since, or one after midnight) only the wished time counts.
 */
export function minutesUntilKitchen(
  order: Timed,
  leadMinutes: number | null,
  timeZone: string,
  now: Date,
  schedule: ServiceSchedule | null = null,
): number {
  if (!order.wishedTime) return 0;
  const lead = leadMinutes ?? DEFAULT_LEAD_MINUTES;
  const untilDue = minutesUntilDue(order, leadMinutes, timeZone, now);
  const { date, time } = order.wishedTime;
  const opening =
    schedule &&
    servicePeriodsOn(schedule, date).find(
      ({ opens, closes }) => opens <= time.minutes && time.minutes <= closes,
    );
  return Math.max(
    0,
    untilDue - lead - KITCHEN_MARGIN_MINUTES,
    opening ? untilDue - (time.minutes - opening.opens) : 0,
  );
}

/** Whether no kitchen is still cooking this order. */
export function isPastCooking(
  order: Timed,
  leadMinutes: number | null,
  timeZone: string,
  now: Date,
): boolean {
  return (
    -minutesUntilDue(order, leadMinutes, timeZone, now) >=
    COOKING_ENDS_AFTER_MINUTES
  );
}
