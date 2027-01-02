import type { H3Event } from "h3";
import { DomainError, type Customer, type Id } from "../../shared/domain";
import type { Backend, BackendSession } from "../ports";
import { answerVisitor } from "./checkoutRoutes";
import { answerDomain } from "./domainHttp";
import { isFeatureOn } from "./previewFeature";
import { backendSession } from "./visitorSession";

/*
 * The table reservations of a logged-in customer (#746):
 * `/api/account/reservations*`, and whose login a request for a table is
 * sent with. In preview (`accountReservations`): with the switch off the
 * routes know nothing, no request reads a session, and no answer has the
 * mark by which the app knows of it. The cases are the table in
 * `test/unit/accountReservations.spec.ts`.
 */

/** Reservations on one page of the account's list (at most 50). */
export const RESERVATIONS_PER_PAGE = 20;

/**
 * So long a guest's request waits to hear whether somebody is logged in: with
 * its own 10 s at the backend it stays within the browser's 20 s.
 */
const GUEST_READ_LIMIT_MS = 5_000;

const isOn = (event: H3Event) =>
  isFeatureOn("accountReservations", useRuntimeConfig(event));

/**
 * The customer with the mark `hasReservations`, by which the app shows the
 * overview and fills in the form: for an account only, so nobody else gets
 * anything of it.
 */
export function withReservations<C extends Customer | null>(
  event: H3Event,
  customer: C,
): C | (C & { hasReservations: true }) {
  return customer && !customer.guest && isOn(event)
    ? { ...customer, hasReservations: true }
    : customer;
}

/**
 * Whose details the page has sent with a request (`customer`): the id of a
 * customer, null for nobody's. Undefined when it does not say.
 */
export function shownCustomer(body: unknown): Id | null | undefined {
  const { customer } = body as { customer?: unknown };
  if (customer === undefined || customer === null) return customer;
  if (typeof customer === "string" && /^[\w-]{1,64}$/.test(customer)) {
    return customer;
  }
  throw new DomainError("invalid_value", "Invalid customer.");
}

/**
 * The session a request for a table is sent with, so that it is the
 * customer's who is logged in. The session alone says who that is; `shown`,
 * what the page says, can only prevent it: another customer, or one the page
 * knew nothing of, is `customer_changed`, and a page that does not say gets
 * no link. Without a login, or once it has ended, there is none either. While
 * the backend cannot tell, a page that shows nobody is believed: a guest with
 * a cart has a session too, and could not ask for a table otherwise.
 *
 * Only read: a guest gets no session by it, and no cookie is set that could
 * replace another tab's login.
 */
export async function requestLogin(
  event: H3Event,
  shown: Id | null | undefined,
): Promise<BackendSession | undefined> {
  if (shown === undefined || !isOn(event)) return undefined;
  const { name, customer } = useBackend(event);
  const login: BackendSession = {
    ...(await backendSession(event, name, { create: false, extend: false })),
    write: async () => {},
  };
  const reading = customer.getCustomer(login);
  const now = await (shown === null ? inTime(reading) : reading);
  if (!now || now.guest) return undefined;
  if (now.id !== shown) {
    throw new DomainError("customer_changed", "Somebody else is logged in.");
  }
  return login;
}

/** The answer, or null when it fails or takes too long for a guest. */
async function inTime<T>(answer: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), GUEST_READ_LIMIT_MS);
  });
  try {
    return await Promise.race([answer, late]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const notFound = () =>
  new DomainError("not_found", "There is no such reservation.");

/** The id of an address; one of another shape is answered as an unknown one. */
export function accountReservationId(value: unknown): Id {
  if (typeof value !== "string" || !/^[\w-]{1,64}$/.test(value)) {
    throw notFound();
  }
  return value;
}

/**
 * One of the routes. A page repeats its reads for as long as it is open,
 * next to other tabs, so they never extend the session.
 */
export function answerAccountReservations<T>(
  event: H3Event,
  access: "read" | "write",
  run: (backend: Backend, session: BackendSession) => Promise<T>,
): Promise<T> {
  if (!isOn(event)) return answerDomain(() => Promise.reject(notFound()));
  return answerVisitor(event, access, run, {
    repeatedRead: access === "read",
  });
}
