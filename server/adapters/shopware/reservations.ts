import {
  deepFreeze,
  DomainError,
  NO_TABLE_REASONS,
  RESERVATION_STATES,
  WISH_ANSWERS,
  type AccountReservation,
  type MessageDevice,
  type Reservation,
  type ReservationState,
  type TableMessages,
  type TableOption,
  type TableOptions,
} from "../../../shared/domain";
import type {
  BackendSession,
  ReservationKey,
  ReservationPort,
} from "../../ports";
import { deadline, REQUEST_TIMEOUT_MS } from "./cart";
import type { ContactTransport } from "./contact";
import { causeOf, type ShopwareVisitorTools } from "./ordering";
import { errorCodes, statusOf } from "./request";
import type { AdapterLog } from "./shop";
import type { VisitorStoreApi } from "./storeApi";

/*
 * Reservations over the ShopBite plugin's guest routes (`POST
 * /shopbite/reservation*`, its README "Table requests by guests", #714).
 * The requests go to the server's endpoint with the visitor's address
 * chain, like contact messages, so the plugin's limits see the visitor.
 * Codes and guest data never reach an error or a log (`causeOf`).
 *
 * A customer's (`/shopbite/account/reservations*`, its README "In the
 * account of a customer", #746) go with the visitor's context token, like the
 * orders. Messages to a device (`…/push*`, its README "Messages to guests",
 * #748) are asked for either way.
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

type SwAccountReservation = SwReservation & {
  id?: string;
  isUpcoming?: boolean;
};

type SwAccountPage = {
  total?: number;
  upcoming?: number;
  page?: number;
  limit?: number;
  reservations?: SwAccountReservation[];
};

type SwMessages = {
  subscribed?: boolean;
  reference?: string;
  reservation?: SwReservation;
};

type Meta = {
  publicKey?: unknown;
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

function toAccountReservation(
  answer: SwAccountReservation | null | undefined,
): AccountReservation {
  const reservation = toReservation(answer);
  if (typeof answer?.id !== "string" || !answer.id) unreadable();
  return deepFreeze({
    ...reservation,
    id: answer!.id!,
    isUpcoming: answer!.isUpcoming === true,
  });
}

const toMessages =
  <R extends Reservation>(
    read: (answer: SwReservation | null | undefined) => R,
  ) =>
  (answer: SwMessages | null | undefined): TableMessages<R> => {
    const { subscribed, reference, reservation } = answer ?? {};
    if (typeof reference !== "string" || !REFERENCE.test(reference)) {
      unreadable();
    }
    return deepFreeze({
      isOn: subscribed === true,
      reference: reference!,
      reservation: read(reservation),
    });
  };
/** It comes back in a message, as the tag of what the browser shows. */
const REFERENCE = /^[\w-]{1,100}$/;

const PLUGIN = "SHOPBITE__RESERVATION";
/** The plugin's ids; of another shape there is none. */
const ID = /^[0-9a-f]{32}$/;
const ID_BYTES = 16;

/** States of a later plugin that the log has, once each. */
const unknownStates = new Set<string>();
const MAX_UNKNOWN_STATES = 20;

/**
 * The entries whose state this storefront knows. One that a later plugin
 * adds has no words here: it is left out, and the others stay to be seen.
 */
function readable(
  entries: readonly SwAccountReservation[],
  log: AdapterLog,
): SwAccountReservation[] {
  return entries.filter((entry) => {
    const { id, state } = entry ?? {};
    // not the plugin's at all: `toAccountReservation` refuses it
    if (typeof state !== "string" || !ID.test(id ?? "")) return true;
    if (RESERVATION_STATES.some((known) => known === state)) return true;
    if (!unknownStates.has(state) && unknownStates.size < MAX_UNKNOWN_STATES) {
      unknownStates.add(state);
      log("Shopware: left out a reservation in a state it cannot read.", {
        state: state.slice(0, 40),
      });
    }
    return false;
  });
}
const NOT_FOUND = "There is no such reservation.";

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
  if (codes.includes(`${PLUGIN}_PUSH_OFF`)) {
    return refused("messages_off", "The restaurant sends no messages.");
  }
  if (codes.includes(`${PLUGIN}_PUSH_KEY_CHANGED`)) {
    return typeof meta.publicKey === "string"
      ? refused("messages_key_changed", "The restaurant has another key.", {
          key: meta.publicKey,
        })
      : refused("backend_unavailable", "Shopware names no key for messages.");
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
    return refused("not_found", NOT_FOUND);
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
  options: {
    requestTimeoutMs?: number;
    /** Both are missing without a visitor transport: no accounts then. */
    visitorApi?: VisitorStoreApi;
    visitor?: ShopwareVisitorTools;
    log?: AdapterLog;
  } = {},
): ReservationPort {
  const timeoutMs = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
  const { visitorApi, visitor, log = () => {} } = options;

  /**
   * The request with the customer's context token, as it is and only here:
   * the token Shopware answers is not taken. A login it has forgotten ends
   * with the visitor's next request (`sendForVisitor`); a table must neither
   * wait for that nor be asked for twice. Refused because of the token, the
   * request goes out without it.
   */
  const withToken =
    (contextToken: string): ContactTransport =>
    async <T>(
      path: string,
      body: Record<string, unknown>,
      forwardedFor?: string,
    ) => {
      try {
        const { data } = await visitorApi!.send<T>({
          method: "POST",
          path,
          body,
          contextToken,
          ...(forwardedFor ? { forwardedFor } : {}),
        });
        return data;
      } catch (error) {
        if (![401, 403].includes(statusOf(error) ?? 0)) throw error;
        return send<T>(path, body, forwardedFor);
      }
    };

  /** A route of the customer's account, `/shopbite/account/reservations…`. */
  async function askAccount<Answer, T>(
    session: BackendSession,
    path: string,
    body: Record<string, unknown>,
    read: (answer: Answer) => T,
  ): Promise<T> {
    if (!visitor) {
      throw new DomainError("reservations_off", "There are no accounts here.");
    }
    try {
      return read(
        await visitor.send<Answer>(
          session,
          "POST",
          `/shopbite/account/reservations${path}`,
          body,
        ),
      );
    } catch (error) {
      if (!path && hasNoRoute(error)) {
        throw new DomainError(
          "reservations_off",
          "Shopware keeps no reservations in accounts.",
        );
      }
      if ([401, 403].includes(statusOf(error) ?? 0)) {
        throw new DomainError(
          "unauthenticated",
          "The reservations need a logged-in customer.",
        );
      }
      throw refusal(error);
    }
  }
  /** The path of one; of another shape it is none, as an unknown one. */
  function pathOf(id: string): string {
    if (!ID.test(id)) throw new DomainError("not_found", NOT_FOUND);
    return `/${id}`;
  }

  async function ask<Answer, T>(
    path: string,
    body: Record<string, unknown>,
    forwardedFor: string | undefined,
    read: (answer: Answer) => T,
    sendIt: ContactTransport = send,
  ): Promise<T> {
    try {
      return read(
        await deadline(
          sendIt<Answer>(`/shopbite/reservation${path}`, body, forwardedFor),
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
  /** One of the routes for messages (`…/push`), with the code or the login. */
  const askMessages = async (
    table: ReservationKey,
    path: string,
    body: Record<string, unknown>,
  ): Promise<TableMessages> =>
    "code" in table
      ? ask(
          `/push${path}`,
          { code: table.code, ...body },
          table.sender.forwardedFor,
          toMessages(toReservation),
        )
      : askAccount(
          table.session,
          `${pathOf(table.id)}/push${path}`,
          body,
          toMessages(toAccountReservation),
        );
  return {
    findTables: ({ people, day, time }, sender) =>
      ask(
        "/options",
        { people, day, time },
        sender.forwardedFor,
        (answer: SwOptions) => toOptions(answer),
      ),
    request: async ({ roomId, note, ...request }, sender, session) => {
      const token = visitorApi && (await session?.read());
      return ask(
        "",
        { ...request, ...(roomId && { roomId }), ...(note && { note }) },
        sender.forwardedFor,
        (answer: SwReservation) => {
          const reservation = toReservation(answer);
          if (!answer.code) unreadable();
          return deepFreeze({ ...reservation, code: answer.code });
        },
        token ? withToken(token) : send,
      );
    },
    getReservation: (code, sender) =>
      ask("/status", { code }, sender.forwardedFor, toReservation),
    cancel: (code, sender) =>
      ask("/cancel", { code }, sender.forwardedFor, toReservation),
    // the plugin begins its codes with the id; should that change, no id fits
    accountIdOf: (code) => {
      const bytes = Buffer.from(code, "base64url");
      return bytes.length > ID_BYTES
        ? bytes.subarray(0, ID_BYTES).toString("hex")
        : null;
    },
    listReservations: (session, page, limit) =>
      askAccount(session, "", { page, limit }, (answer: SwAccountPage) => {
        if (!Array.isArray(answer?.reservations)) unreadable();
        return deepFreeze({
          reservations: readable(answer.reservations!, log).map(
            toAccountReservation,
          ),
          total: answer.total ?? 0,
          upcoming: answer.upcoming ?? 0,
          page: answer.page ?? page,
          limit: answer.limit ?? limit,
        });
      }),
    getAccountReservation: async (session, id) =>
      askAccount(session, pathOf(id), {}, toAccountReservation),
    cancelAccountReservation: async (session, id) =>
      askAccount(session, `${pathOf(id)}/cancel`, {}, toAccountReservation),
    findMessages: (table, endpoint) => askMessages(table, "", { endpoint }),
    startMessages: (table, { key, ...device }: MessageDevice) =>
      askMessages(table, "/subscribe", { ...device, publicKey: key }),
    stopMessages: (table, endpoint) =>
      askMessages(table, "/unsubscribe", { endpoint }),
  };
}
