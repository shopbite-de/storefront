import type { CalendarDate, Id, TimeZone } from "../kernel";

/**
 * That guests can ask for a table online, and for what: missing in
 * `ShopConfig` while they cannot (the telephone is the only way then).
 */
export type ReservationOffer = Readonly<{
  /** The most people a guest can ask for online. */
  largestGroup: number;
  /** For how many days after today. */
  daysAhead: number;
}>;

/** What a guest would like, on the restaurant's clock. */
export type TableWish = Readonly<{
  people: number;
  /**
   * The day whose opening is meant: 00:30 of a Friday that is open until two
   * is in the night that follows.
   */
  day: CalendarDate;
  /** "HH:MM" */
  time: string;
}>;

/** What the wished time is; the options are other times unless `free`. */
export const WISH_ANSWERS = [
  "free",
  "taken",
  "too_soon",
  "too_far",
  "holiday",
  "closed",
  "between",
] as const;
export type WishAnswer = (typeof WISH_ANSWERS)[number];

/** Why there is no option at all: the guest is asked to call. */
export const NO_TABLE_REASONS = [
  "group_too_large",
  "nothing_free",
  "too_many_requests",
] as const;
export type NoTableReason = (typeof NO_TABLE_REASONS)[number];

/** A time at which a table is free. It is held for nobody yet. */
export type TableOption = Readonly<{
  day: CalendarDate;
  /** ISO 8601 with the restaurant's offset. */
  startsAt: string;
  endsAt: string;
  room: Readonly<{ id: Id; name: string }>;
  /** Free now; the request may get another one of the room. */
  table: Readonly<{ name: string }>;
}>;

export type TableOptions = Readonly<{
  timeZone: TimeZone;
  people: number;
  /** Null when no time was looked at. */
  wished: WishAnswer | null;
  /** The best first, four at most. */
  options: readonly TableOption[];
  /** Set exactly when there is no option. */
  reason: NoTableReason | null;
}>;

/** What the guest sends for one of the options. */
export type TableRequest = Readonly<{
  /** Random, once per form: sent again it is the same request. */
  attemptId: string;
  people: number;
  startsAt: string;
  roomId: Id | null;
  name: string;
  phone: string;
  note: string | null;
}>;

/**
 * Where a reservation stands. Only `confirmed` is a reserved table; an
 * `expired` one (nobody answered in time) can still be confirmed.
 */
export const RESERVATION_STATES = [
  "requested",
  "confirmed",
  "declined",
  "expired",
  "cancelled",
  "over",
] as const;
export type ReservationState = (typeof RESERVATION_STATES)[number];

/** A reservation as whoever has its link sees it: no name, no number. */
export type Reservation = Readonly<{
  state: ReservationState;
  timeZone: TimeZone;
  day: CalendarDate;
  startsAt: string;
  endsAt: string;
  people: number;
  /** Maybe others than the option named; none when it is of no use any more. */
  tables: readonly Readonly<{ name: string; room: string }>[];
  /** Until when the restaurant answers a request, else null. */
  answerBy: string | null;
  canCancel: boolean;
}>;

/** The answer to a request: the reservation and the secret of its link. */
export type RequestedReservation = Reservation & Readonly<{ code: string }>;

/**
 * A reservation in the account of the customer who was logged in when asking
 * (#746). Without the code of its link.
 */
export type AccountReservation = Reservation &
  Readonly<{
    /** Opens nothing without the login of its customer. */
    id: Id;
    /** It can still be cancelled, or the visit goes on. */
    isUpcoming: boolean;
  }>;

/** What is to come first, the next visit at the top; then the latest. */
export type AccountReservationPage = Readonly<{
  reservations: readonly AccountReservation[];
  /** Both count all pages. */
  total: number;
  upcoming: number;
  page: number;
  limit: number;
}>;

/**
 * A reservation this device keeps, as last known, for the way back to its
 * page. `off`: the restaurant has switched reservations off.
 */
export type KeptReservation = Readonly<{
  /** Names it on this device; it opens nothing elsewhere. */
  id: string;
  state: ReservationState | "off";
  day: CalendarDate;
  startsAt: string;
}>;

/** A confirmed table for the guest's calendar (#747). */
export type CalendarEntry = Readonly<{
  /**
   * Where its calendar file is; null when it has none (any more), or not yet:
   * the page then keeps the room for what it may have to say.
   */
  file: string | null;
  /** The file this device has got before: of the visit as it is, or was. */
  taken: "same" | "other" | null;
}>;

/**
 * That the restaurant sends messages to a guest's device about one table
 * (Web Push, #748): `key` is its public key, which a browser needs for them.
 */
export type TableMessageOffer = Readonly<{ key: string }>;

/**
 * A browser that wants messages, as its `PushSubscription` has it. The
 * endpoint is the guest's secret: whoever has it can send to the device.
 */
export type MessageDevice = Readonly<{
  /** An address at the push service of the browser. */
  endpoint: string;
  p256dh: string;
  auth: string;
  /** The restaurant's key the browser has subscribed with. */
  key: string;
  language: "de" | "en";
}>;

/** Whether a device gets messages about a table, and how the table stands. */
export type TableMessages<R extends Reservation = Reservation> = Readonly<{
  isOn: boolean;
  /** Names the table in its messages; it opens nothing. */
  reference: string;
  reservation: R;
}>;

/**
 * `kept`: the id, when this device keeps it; `code` when asked by the id;
 * `calendar`: missing when there is nothing to say about the calendar;
 * `messages`: missing while there can be none about this table.
 */
export type FollowedReservation = Reservation &
  Readonly<{
    kept?: string;
    code?: string;
    calendar?: CalendarEntry;
    /** `calendar`: there is an entry too, once the table is confirmed. */
    messages?: TableMessageOffer & Readonly<{ calendar: boolean }>;
  }>;
