import {
  deepFreeze,
  DomainError,
  NO_TABLE_REASONS,
  RESERVATION_STATES,
  WISH_ANSWERS,
  type Reservation,
  type ReservationState,
  type TableOption,
  type TableOptions,
} from "../../../shared/domain";
import type { ReservationPort } from "../../ports";
import { deadline, REQUEST_TIMEOUT_MS } from "./cart";
import type { ContactTransport } from "./contact";
import { causeOf } from "./ordering";
import { errorCodes, statusOf } from "./request";

/*
 * Reservations over the ShopBite plugin's guest routes (`POST
 * /shopbite/reservation*`, its README "Table requests by guests", #714).
 * The requests go to the server's endpoint with the visitor's address
 * chain, like contact messages, so the plugin's limits see the visitor.
 * Codes and guest data never reach an error or a log (`causeOf`).
 */

type SwOptions = {
  timeZone?: string;
  people?: number;
  wished?: string | null;
  options?: {
    day: string;
    startsAt: string;
    endsAt: string;
    room: { id: string; name: string };
    table: { name: string };
  }[];
  reason?: string | null;
};

type SwReservation = {
  state?: string;
  timeZone: string;
  day: string;
  startsAt: string;
  endsAt: string;
  people: number;
  tables?: { name: string; roomName: string }[];
  holdUntil?: string | null;
  canCancel?: boolean;
  code?: string;
};

type Meta = {
  retryAfter?: unknown;
  field?: unknown;
  reservation?: SwReservation;
} & SwOptions;

/** `groupTooLarge` → `group_too_large` */
const domainWord = (word: unknown) =>
  typeof word === "string"
    ? word.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)
    : "";

const oneOf = <T extends string>(words: readonly T[], word: unknown) =>
  words.find((known) => known === domainWord(word)) ?? null;

/** Not the plugin's answer (a proxy's page): as if there were none. */
function unreadable(): never {
  throw new DomainError(
    "backend_unavailable",
    "Shopware's answer about reservations is not readable.",
    {},
    { cause: Object.assign(new Error("unreadable"), { statusCode: 200 }) },
  );
}

function toOptions(answer: SwOptions | null | undefined): TableOptions {
  if (!Array.isArray(answer?.options) || !answer.timeZone) unreadable();
  const { timeZone, people, wished, reason } = answer;
  const options = answer.options.map(
    ({ day, startsAt, endsAt, room, table }): TableOption => ({
      day,
      startsAt,
      endsAt,
      room: { id: room.id, name: room.name },
      table: { name: table.name },
    }),
  );
  return deepFreeze({
    timeZone,
    people: people ?? 0,
    wished: oneOf(WISH_ANSWERS, wished),
    options,
    // a reason of a later plugin: nothing to offer either
    reason: options.length
      ? null
      : (oneOf(NO_TABLE_REASONS, reason) ?? "nothing_free"),
  });
}

function toReservation(answer: SwReservation | null | undefined): Reservation {
  const state = RESERVATION_STATES.find((known) => known === answer?.state);
  if (!answer || !state) unreadable();
  return deepFreeze({
    state: state as ReservationState,
    timeZone: answer.timeZone,
    day: answer.day,
    startsAt: answer.startsAt,
    endsAt: answer.endsAt,
    people: answer.people,
    tables: (answer.tables ?? []).map(({ name, roomName }) => ({
      name,
      room: roomName,
    })),
    answerBy: (state === "requested" && answer.holdUntil) || null,
    canCancel: answer.canCancel === true,
  });
}

const PLUGIN = "SHOPBITE__RESERVATION";

/**
 * A 404 that is not the plugin's: one older than these routes, or Shopware
 * during a deploy.
 */
const hasNoRoute = (error: unknown) =>
  statusOf(error) === 404 &&
  !errorCodes(error).some((code) => code.startsWith("SHOPBITE__"));

/** The plugin's refusal as a domain error; the codes are its README's. */
function refusal(error: unknown): DomainError {
  if (error instanceof DomainError) return error;
  const status = statusOf(error);
  const codes = errorCodes(error);
  const meta =
    (error as { data?: { errors?: { meta?: Meta }[] } } | null)?.data
      ?.errors?.[0]?.meta ?? {};
  const refused = (
    code: DomainError["code"],
    message: string,
    details: Record<string, unknown> = {},
  ) => new DomainError(code, message, details, { cause: causeOf(error) });

  if (codes.includes(`${PLUGIN}S_OFF`)) {
    return refused("reservations_off", "Guests cannot ask for a table.");
  }
  if (codes.includes(`${PLUGIN}_NOT_AVAILABLE`)) {
    return refused("reservation_not_available", "The table is not free.", {
      options: toOptions(meta),
    });
  }
  if (codes.includes(`${PLUGIN}_STEP_NOT_POSSIBLE`)) {
    return refused("reservation_not_cancellable", "It is too late to cancel.", {
      reservation: toReservation(meta.reservation),
    });
  }
  if (codes.includes(`${PLUGIN}_NOT_FOUND`)) {
    return refused("not_found", "There is no such reservation.");
  }
  if (status === 429) {
    const seconds = Math.ceil(Number(meta.retryAfter));
    return refused(
      "rate_limited",
      "Too many requests from this address.",
      seconds > 0 ? { retryAfterSeconds: seconds } : {},
    );
  }
  if (codes.includes(`${PLUGIN}_INVALID`)) {
    return refused("validation_failed", "The plugin refused a field.", {
      fields: typeof meta.field === "string" ? [meta.field] : [],
    });
  }
  // also a busy reservation book: nothing was stored, the same request may
  // come again
  const silent = "Shopware did not answer about reservations.";
  return hasNoRoute(error)
    ? // no news: as text it is one line in the log (`toHttpError`)
      new DomainError(
        "backend_unavailable",
        silent,
        {},
        {
          cause: causeOf(error).message,
        },
      )
    : refused("backend_unavailable", silent);
}

export function createShopwareReservations(
  send: ContactTransport,
  options: { requestTimeoutMs?: number } = {},
): ReservationPort {
  const timeoutMs = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
  async function ask<Answer, T>(
    path: string,
    body: Record<string, unknown>,
    forwardedFor: string | undefined,
    read: (answer: Answer) => T,
  ): Promise<T> {
    try {
      return read(
        await deadline(
          send<Answer>(`/shopbite/reservation${path}`, body, forwardedFor),
          timeoutMs,
        ),
      );
    } catch (error) {
      // Only for a question, which changes nothing: a request may have
      // arrived all the same, and a kept table must not be forgotten.
      if (path === "/options" && hasNoRoute(error)) {
        throw new DomainError(
          "reservations_off",
          "Shopware has no such route.",
        );
      }
      throw refusal(error);
    }
  }
  return {
    findTables: ({ people, day, time }, sender) =>
      ask(
        "/options",
        { people, day, time },
        sender.forwardedFor,
        (answer: SwOptions) => toOptions(answer),
      ),
    request: ({ roomId, note, ...request }, sender) =>
      ask(
        "",
        { ...request, ...(roomId && { roomId }), ...(note && { note }) },
        sender.forwardedFor,
        (answer: SwReservation) => {
          const reservation = toReservation(answer);
          if (!answer.code) unreadable();
          return deepFreeze({ ...reservation, code: answer.code });
        },
      ),
    getReservation: (code, sender) =>
      ask("/status", { code }, sender.forwardedFor, toReservation),
    cancel: (code, sender) =>
      ask("/cancel", { code }, sender.forwardedFor, toReservation),
  };
}
