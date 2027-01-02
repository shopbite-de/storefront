import { createHash } from "node:crypto";
import type { H3Event } from "h3";
import { shopLocale } from "#shopbite-locale";
import { longDay } from "../../app/utils/longDay";
import { clockOf } from "../../app/utils/reservationTimes";
import { restaurantNow } from "../../app/utils/restaurantTime";
import { shopContact } from "../../app/utils/shopContact";
import {
  DomainError,
  type CalendarEntry,
  type Reservation,
} from "../../shared/domain";
import { createSealer, type Sealer } from "../session/seal";
import {
  calendarAddress,
  isCalendarName,
  type CalendarName,
} from "./calendarAddress";
import { calendarFile, type CalendarVisit } from "./calendarFile";
import { isFeatureOn } from "./previewFeature";
import { shopTranslate } from "./shopTranslate";

/*
 * A confirmed table for the guest's calendar (#747). In preview
 * (`calendarEntry`): with the switch off no answer says anything of it, and
 * the file is a 404. The cases are the table in
 * `test/unit/calendarEntry.spec.ts`.
 *
 * The file is an answer of the server and not made on the page: Chrome on an
 * iPhone hands a calendar file to the system only from an address it can ask
 * for again, never one a page has made. That address must not have the code
 * of the reservation, which gives the right to cancel. It has the visit
 * itself, sealed (`server/session/seal.ts`): it opens nothing, nobody can
 * write one, so no file says what the restaurant did not confirm, and the
 * backend is not asked. Name, address and telephone are the shop's of now.
 *
 * With `?in=` the same address leads on to a calendar on the web that opens
 * with the visit filled in (`calendarAddress.ts`): Chrome only downloads the
 * file. The way leads through here and not straight there, so that the page
 * stays as small as it is and knows of both alike. That calendar gets what
 * the file has: never the guest, the code or an address of ours, also not as
 * the referrer.
 *
 * Whoever gets one of them gets a cookie with it, so that the page can say
 * what has become wrong in the calendar. It holds no time and nothing that
 * leads to the reservation.
 */

type Visit = readonly [uid: string, start: number, end: number, people: number];

/** A table can be moved to a later day, after its first one too. */
const REMEMBERED_AFTER_S = 30 * 86_400;

let sealer: Sealer | undefined;
const seals = (): Sealer =>
  (sealer ??= createSealer({
    passwords: sessionSettings().passwords,
    name: "shopbite-calendar",
  }));

const isOn = (event: H3Event) =>
  isFeatureOn("calendarEntry", useRuntimeConfig(event));
const hash = (value: string) =>
  createHash("sha256").update(`shopbite-calendar ${value}`).digest("hex");
const cookieName = (uid: string) =>
  sessionCookieName().replace("shopbite-session", `shopbite-entry-${uid}`);
/** Tells whether the visit is still the same, and no more. */
const markOf = ([uid, ...visit]: Visit) =>
  hash(`${uid} ${visit.join(" ")}`).slice(0, 16);

/**
 * The reservation with what the page can say about the guest's calendar.
 * `of`: its id in an account, else its code. Both pages of a table come to
 * the same id in the calendar that way, and nothing leads back from there.
 */
export function withCalendarEntry<R extends Reservation>(
  event: H3Event,
  reservation: R,
  of: string,
): R & { calendar?: CalendarEntry } {
  if (!isOn(event)) return reservation;
  const { state, startsAt, endsAt, people } = reservation;
  const uid = hash(of).slice(0, 32);
  const [start, end] = [Date.parse(startsAt), Date.parse(endsAt)];
  const isOffered = state === "confirmed" && start > Date.now();
  if ((state === "requested" || state === "expired") && start > Date.now()) {
    return { ...reservation, calendar: { file: null, taken: null } };
  }
  if (!isOffered && state !== "cancelled") return reservation;
  const mark = getCookie(event, cookieName(uid));
  const visit: Visit = [uid, start, end, people];
  const taken = !mark ? null : mark === markOf(visit) ? "same" : "other";
  if (!isOffered && !taken) return reservation;
  return {
    ...reservation,
    calendar: {
      file: isOffered
        ? `/api/reservations/calendar/${seals().seal(visit)}`
        : null,
      taken,
    },
  };
}

/**
 * The file behind such an address, or the way to a calendar on the web; 404
 * once the visit is over.
 */
export async function answerCalendarEntry(
  event: H3Event,
  sealed: unknown,
  calendar?: unknown,
): Promise<string | undefined> {
  const visit =
    isOn(event) && typeof sealed === "string"
      ? (seals().unseal(sealed) as Visit | null)
      : null;
  if (
    !Array.isArray(visit) ||
    visit[2] <= Date.now() ||
    (calendar !== undefined && !isCalendarName(calendar))
  ) {
    throw new DomainError("not_found", "There is no such calendar entry.");
  }
  const [uid, , end] = visit as Visit;
  const entry = await entryOf(event, visit as Visit);
  setCookie(event, cookieName(uid), markOf(visit as Visit), {
    httpOnly: true,
    secure: cookieName(uid).startsWith("__Host-"),
    sameSite: "lax",
    path: "/",
    maxAge: Math.ceil((end - Date.now()) / 1_000) + REMEMBERED_AFTER_S,
  });
  if (calendar) {
    // eslint-disable-next-line shopbite/no-literal-text -- a header
    setResponseHeader(event, "Referrer-Policy", "no-referrer");
    await sendRedirect(
      event,
      calendarAddress(calendar as CalendarName, entry),
      302,
    );
    return undefined;
  }
  setResponseHeader(event, "Content-Type", "text/calendar; charset=utf-8");
  // no "attachment": what to do with a calendar is the system's to decide
  /* eslint-disable shopbite/no-literal-text -- a header */
  setResponseHeader(
    event,
    "Content-Disposition",
    `inline; filename="${fileName(shopTranslate()("server.calendar.file"))}.ics"`,
  );
  /* eslint-enable shopbite/no-literal-text */
  return calendarFile(entry, Date.now());
}

/** What every calendar gets of a visit, in the shop's words of now. */
async function entryOf(
  event: H3Event,
  [uid, start, end, people]: Visit,
): Promise<CalendarVisit> {
  const t = shopTranslate();
  const config = await shopConfigData.cached().catch(() => null);
  const runtime = useRuntimeConfig(event);
  const { site } = runtime.public;
  const { address, telephone } = shopContact(site, config);
  const timeZone = config?.timeZone ?? runtime.shopBite.timeZone;
  const name = String(site.name ?? "").trim();
  const town = [address.postalCode, address.city].filter(Boolean).join(" ");
  const moment = new Date(start);
  return {
    uid,
    start,
    end,
    summary: name
      ? t("server.calendar.title", { name })
      : t("server.calendar.titleWithoutName"),
    location:
      address.street && town
        ? [name, address.street, town].filter(Boolean).join(", ")
        : "",
    description: [
      t("server.calendar.people", people),
      t("server.calendar.start", {
        day: longDay(restaurantNow(moment, timeZone).date, shopLocale.language),
        time: clockOf(moment.toISOString(), timeZone),
      }),
      t("server.calendar.end"),
      ...(telephone ? [t("server.calendar.phone", { phone: telephone })] : []),
      t("server.calendar.changes"),
    ],
  };
}

/** Erased with the tables a device keeps (`forgetReservations`). */
export const isCalendarEntryCookie = (name: string): boolean => {
  const prefix = cookieName("");
  return (
    name.startsWith(prefix) && /^[0-9a-f]{32}$/.test(name.slice(prefix.length))
  );
};

/** A shop's own word may have letters a header cannot carry. */
const fileName = (word: string) =>
  word
    .normalize("NFKD")
    .replace(/[^\w-]+/g, "")
    .toLowerCase() || "event";
