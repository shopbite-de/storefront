import type { H3Event } from "h3";
import { shopLocale } from "#shopbite-locale";
import {
  DomainError,
  type FollowedReservation,
  type Id,
  type MessageDevice,
  type Reservation,
  type TableMessageOffer,
  type TableMessages,
} from "../../shared/domain";
import type { ReservationKey, ReservationPort } from "../ports";
import { answerAccountReservations } from "./accountReservations";
import { withCalendarEntry } from "./calendarEntry";
import {
  followReservation,
  keepReservation,
  keptCode,
} from "./keptReservations";
import { isFeatureOn } from "./previewFeature";
import { answerReservations, reservationCode } from "./reservationRoutes";
import { readSmallBody } from "./requestBody";

/*
 * Messages to the guest's device about one table (Web Push, #748). In preview
 * (`tableMessages`), only while the restaurant has switched them on, and only
 * where the shop's service worker can show them (not in `nuxt dev`, nor in a
 * shop without the worker of this layer): else no answer says anything of them, and the routes answer `messages_off`. The
 * cases are the table in `test/unit/tableMessages.spec.ts`.
 *
 * The backend sends them; here a browser only says that it wants them for a
 * table (`worker/tableMessages/` asks, since the subscription is its own).
 * The endpoint in the body is an address at the browser's push service: whoever
 * has it can send to the device, so it stands in no answer, error or log. A
 * device that wants messages behind a link keeps the table from then on, like
 * the one that asked for it: a tap on a message opens it by its id then, and
 * the code is in nothing a script can read.
 */

const isOn = (event: H3Event) => {
  const config = useRuntimeConfig(event);
  return (
    isFeatureOn("tableMessages", config) && !!config.shopBite.hasMessagesWorker
  );
};

/** The restaurant's key; null while there are no messages, or none is known. */
export async function tableMessageOffer(
  event: H3Event,
): Promise<TableMessageOffer | null> {
  if (!isOn(event)) return null;
  const config = await shopConfigData.cached().catch(() => null);
  return config?.tableMessages ?? null;
}

/** The reservation with what its page needs to offer messages. */
export async function withMessages<R extends Reservation>(
  event: H3Event,
  reservation: R,
): Promise<R & Pick<FollowedReservation, "messages">> {
  if (!reservation.canCancel) return reservation;
  const offer = await tableMessageOffer(event);
  if (!offer) return reservation;
  const calendar = isFeatureOn("calendarEntry", useRuntimeConfig(event));
  return { ...reservation, messages: { ...offer, calendar } };
}

/** What a browser asks: how it stands, to have them, or to have them no more. */
export type MessageWish = Readonly<{
  wants: boolean | null;
  device: Omit<MessageDevice, "language">;
}>;

const invalid = (field: string): never => {
  throw new DomainError("invalid_value", `Invalid ${field}.`, { field });
};

/**
 * An address as push services have them; which services there are is the
 * backend's to know, because it sends there.
 */
const ENDPOINT =
  /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+(:443)?\/[\w.~:/?@!$&'()*+,;=%[\]-]+$/;
const MAX_ENDPOINT = 2_048;
/** base64url of 65, 16 and 65 bytes. */
const SHAPES = { p256dh: 87, auth: 22, key: 87 } as const;

export function messageWish(body: unknown): MessageWish {
  const {
    wants = null,
    endpoint,
    ...fields
  } = Object(body) as Record<string, unknown>;
  if (wants !== null && typeof wants !== "boolean") invalid("wants");
  if (
    typeof endpoint !== "string" ||
    endpoint.length > MAX_ENDPOINT ||
    !ENDPOINT.test(endpoint)
  ) {
    return invalid("endpoint");
  }
  const of = (name: keyof typeof SHAPES): string => {
    if (wants !== true) return "";
    const value = fields[name];
    return typeof value === "string" &&
      value.length === SHAPES[name] &&
      /^[\w-]+$/.test(value)
      ? value
      : invalid(name);
  };
  return {
    wants: wants as boolean | null,
    device: {
      endpoint,
      p256dh: of("p256dh"),
      auth: of("auth"),
      key: of("key"),
    },
  };
}

function ask(
  port: ReservationPort,
  table: ReservationKey,
  { wants, device }: MessageWish,
): Promise<TableMessages> {
  if (wants === null) return port.findMessages(table, device.endpoint);
  return wants
    ? port.startMessages(table, {
        ...device,
        // the backend keeps one of these; the words are the worker's, in the
        // shop's language
        language: shopLocale.code === "de" ? "de" : "en",
      })
    : port.stopMessages(table, device.endpoint);
}

export type TableMessagesAnswer = Omit<TableMessages, "reservation"> &
  Readonly<{ reservation: FollowedReservation }>;

const assertOn = (event: H3Event) => {
  if (!isOn(event)) {
    throw new DomainError("messages_off", "The shop offers no messages.");
  }
};

/** `{ code }` or `{ kept }` opens the table, as for its state. */
export const answerLinkMessages = (
  event: H3Event,
): Promise<TableMessagesAnswer> =>
  answerReservations(
    event,
    (body) => {
      assertOn(event);
      const wish = messageWish(body);
      const { kept } = body as { kept?: unknown };
      const code =
        kept === undefined ? reservationCode(body) : keptCode(event, kept);
      return { code, wish };
    },
    async (port, { code, wish }, sender) => {
      let answer!: TableMessages;
      let followed: FollowedReservation = await followReservation(
        event,
        code,
        async () => {
          answer = await ask(port, { code, sender }, wish);
          return answer.reservation;
        },
      );
      if (wish.wants && !followed.kept) {
        const { code: _, ...kept } = keepReservation(event, {
          ...answer.reservation,
          code,
        });
        followed = kept;
      }
      const reservation = withCalendarEntry(
        event,
        followed,
        port.accountIdOf(code) ?? code,
      );
      return { ...answer, reservation: await withMessages(event, reservation) };
    },
  );

/** Of one in the account of who is logged in. */
export async function answerAccountMessages(
  event: H3Event,
  id: () => Id,
): Promise<TableMessagesAnswer> {
  assertSameOriginWrite(event);
  const body = await readSmallBody(event, MAX_BODY_BYTES);
  const { wants } = Object(body) as { wants?: unknown };
  return answerAccountReservations(
    event,
    typeof wants === "boolean" ? "write" : "read",
    async ({ reservations }, session) => {
      assertOn(event);
      const answer = await ask(
        reservations,
        { id: id(), session },
        messageWish(body),
      );
      const reservation = withCalendarEntry(event, answer.reservation, id());
      return { ...answer, reservation: await withMessages(event, reservation) };
    },
  );
}
/** As the other routes of reservations. */
const MAX_BODY_BYTES = 4_096;
