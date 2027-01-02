import type { Reservation } from "../../shared/domain";

/**
 * What a page and the service worker say to each other about messages to this
 * device (#748): a page asks with a `MessagePort`, and the worker answers each
 * once. A worker from before #748 answers nothing. Types and plain values
 * only: both bundles have this file.
 */
export const TOPIC = "shopbite-table-messages";

/**
 * A table as its page knows it. `code` only for a link this device does not
 * keep: it is never stored, and the table is kept from then on.
 */
export type TableRef =
  | Readonly<{ kept: string }>
  | Readonly<{ code: string }>
  | Readonly<{ account: string; customer: string }>;

export type WorkerRequest =
  /** Is there a worker that knows of messages? */
  | Readonly<{ do: "greet" }>
  | Readonly<{ do: "look" | "start" | "stop"; table: TableRef; key: string }>
  /** Somebody leaves the device, and its messages end. */
  | Readonly<{ do: "leave" }>
  /** This customer has logged in: those of any other end. */
  | Readonly<{ do: "arrive"; customer: string }>
  /** The device keeps this table no more. */
  | Readonly<{ do: "forget"; kept: string }>
  /** A visit may be over: the worker knows which, and until when it has more. */
  | Readonly<{ do: "past" }>;

/**
 * - `isOn`: the device gets messages about the table.
 * - `problem`: what was asked for is not so; a code of the BFF, `blocked`
 *   (the browser does not allow it), `unusable` (it has no push service, or
 *   one the shop cannot send to) or `failed` (no answer).
 * - `reservation`: how it stands, when the shop has answered.
 */
export type WorkerAnswer = Readonly<{
  isOn: boolean;
  problem?: string;
  reservation?: Reservation;
  /** Until when this device has tables with messages; 0: none. */
  until: number;
}>;

/**
 * After a tap the worker asks an open page whether it shows this table, which
 * can be opened in one way or both. One that does asks the shop once more.
 */
export type PageQuestion = Readonly<{
  topic: typeof TOPIC;
  shows: Readonly<{ kept?: string; account?: string }>;
}>;
