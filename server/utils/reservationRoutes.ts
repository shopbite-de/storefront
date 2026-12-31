import type { H3Event } from "h3";
import {
  calendarDate,
  DomainError,
  type Id,
  type TableRequest,
  type TableWish,
} from "../../shared/domain";
import type { ReservationPort, ReservationSender } from "../ports";
import { textOf } from "./checkoutRoutes";
import { contactSender } from "./contactRoutes";
import { answerDomain } from "./domainHttp";
import { isFeatureOn } from "./previewFeature";
import { readSmallBody } from "./requestBody";

/*
 * Table requests behind the BFF (#714): `/api/reservations/*`. All are POST
 * with a JSON body, reads too: the code of a reservation is a secret and
 * must stand in no address, and the options depend on the moment. Private,
 * same-origin, no session is read or created: what this device keeps has
 * cookies of its own (`keptReservations.ts`). The backend's limits see the
 * visitor through the address chain. Off (`reservations_off`) while the
 * feature is in preview and this shop has not switched it on.
 */

/** A name, a number and a short note: nothing here is longer. */
const MAX_BODY_BYTES = 4_096;
const MAX_PEOPLE = 500;
const MAX_NAME = 100;
const MAX_PHONE = 40;
const MAX_NOTE = 200;

const invalid = (field: string): never => {
  throw new DomainError("invalid_value", `Invalid ${field}.`, { field });
};

function fieldsOf(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) invalid("body");
  return body as Record<string, unknown>;
}

function matching(value: unknown, field: string, shape: RegExp): string {
  if (typeof value !== "string" || !shape.test(value)) invalid(field);
  return value as string;
}

function peopleOf(value: unknown): number {
  if (
    !Number.isInteger(value) ||
    (value as number) < 1 ||
    (value as number) > MAX_PEOPLE
  ) {
    invalid("people");
  }
  return value as number;
}

export function tableWish(body: unknown): TableWish {
  const { people, day, time } = fieldsOf(body);
  const date = matching(day, "day", /^\d{4}-\d{2}-\d{2}$/);
  try {
    calendarDate(date);
  } catch {
    invalid("day");
  }
  return {
    people: peopleOf(people),
    day: date,
    time: matching(time, "time", /^([01]\d|2[0-3]):[0-5]\d$/),
  };
}

export function tableRequest(body: unknown): TableRequest {
  const { attemptId, people, startsAt, roomId, name, phone, note } =
    fieldsOf(body);
  const moment = matching(
    startsAt,
    "startsAt",
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?([+-]\d{2}:\d{2}|Z)$/,
  );
  if (Number.isNaN(Date.parse(moment))) invalid("startsAt");
  const number = matching(phone, "phone", /^\+?[0-9 ()/.-]+$/).trim();
  if (number.length > MAX_PHONE || number.replace(/\D/g, "").length < 7) {
    invalid("phone");
  }
  const guest = textOf(name, "name", { required: true, max: MAX_NAME })!.trim();
  if (!VISIBLE.test(guest)) invalid("name");
  return {
    attemptId: matching(attemptId, "attemptId", /^[\w-]{20,64}$/),
    people: peopleOf(people),
    startsAt: moment,
    roomId:
      roomId === undefined || roomId === null
        ? null
        : (matching(roomId, "roomId", /^[\w-]{1,64}$/) as Id),
    name: guest,
    phone: number,
    note:
      textOf(note, "note", { max: MAX_NOTE, multiline: true })?.trim() || null,
  };
}

/** As the ShopBite plugin: what looks empty is no name. */
const VISIBLE = /[^\p{C}\p{Z}\p{M}\u{115F}\u{1160}\u{3164}\u{FFA0}\u{2800}]/u;

/** The code of a link; one of another shape belongs to no reservation. */
export function reservationCode(body: unknown): string {
  const { code } = fieldsOf(body);
  if (typeof code !== "string" || !/^[\w-]{20,100}$/.test(code)) {
    throw new DomainError("not_found", "There is no such reservation.");
  }
  return code;
}

/** The id of a kept reservation; it becomes the name of a cookie. */
export function keptReservationId(body: unknown): string {
  return matching(fieldsOf(body).kept, "kept", /^[\w-]{16}$/);
}

/** One of the routes: its body checked by `read`, answered by `ask`. */
export function answerReservations<Body, Answer>(
  event: H3Event,
  read: (body: unknown) => Body,
  ask: (
    port: ReservationPort,
    body: Body,
    sender: ReservationSender,
  ) => Promise<Answer>,
): Promise<Answer> {
  // off in this shop: as if the route did not exist, like its pages. The
  // backend's own "off" is the 409 `reservations_off`
  if (!isFeatureOn("reservations", useRuntimeConfig(event))) {
    throw createError({ statusCode: 404, statusMessage: "Not Found" });
  }
  assertSameOriginWrite(event);
  answerPrivately(event);
  const { reservations } = useBackend(event);
  return answerDomain(async () => {
    const body = read(await readSmallBody(event, MAX_BODY_BYTES));
    return ask(reservations, body, contactSender(event));
  });
}
