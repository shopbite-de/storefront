import type { H3Event } from "h3";
import {
  DomainError,
  money,
  wishedTime,
  type Address,
  type AddressInput,
  type CountryCode,
  type GuestDetails,
  type Money,
  type Salutation,
  type ShownLine,
  type ShownOrder,
  type WishedTime,
} from "../../shared/domain";
import { MAX_SHOWN_LINES } from "../../app/utils/shownLines";
import type { Backend, BackendSession } from "../ports";
import { receiveBody } from "./requestBody";
import { shopPath } from "./shopPaths";

/**
 * The checkout behind the BFF (ADR 0001, step 5): routes under
 * `/api/checkout/**` and `/api/orders/**` answer domain types, privately.
 * Reads never create a session; writes come from the storefront's own
 * pages only (CSRF), run one after the other per visitor and answer 409
 * `stale_session` when the cookie is older than a state a parallel request
 * sealed (the browser sends them again).
 */
export async function answerVisitor<T>(
  event: H3Event,
  access: "read" | "write",
  run: (backend: Backend, session: BackendSession) => Promise<T>,
  options: {
    /**
     * A write's answer known already, given even to a request with an
     * outdated session (the order of a double click's first request).
     */
    known?: (backend: Backend, session: BackendSession) => T | undefined;
    /**
     * A read that may change the backend (the wishlist's read moves
     * Shopware's own wishlist) or that must see the writes still running
     * (the selection after a write the browser gave up): it runs after
     * the visitor's writes, without a staleness check and without creating
     * a session.
     */
    exclusiveRead?: boolean;
    /**
     * A read that never extends the session (`ScopeOptions.extend`): a
     * page repeats it for hours, next to the visitor's other tabs.
     */
    repeatedRead?: boolean;
  } = {},
): Promise<T> {
  if (access === "write") assertSameOriginWrite(event);
  answerPrivately(event);
  const backend = useBackend(event);
  return answerDomain(async () => {
    if (access === "write") await receiveBody(event);
    const session = await backendSession(event, backend.name, {
      create: access === "write",
      extend: !options.repeatedRead,
    });
    const visitor = useVisitorSession(event);
    if (access === "read") {
      const answer = await (options.exclusiveRead
        ? visitor.exclusive(() => run(backend, session))
        : run(backend, session));
      noteVisit(event, backend, session);
      return answer;
    }
    const answer = await visitor.exclusive(async () => {
      const answered = options.known?.(backend, session);
      if (answered !== undefined) return answered;
      if (await visitor.isStale()) throw staleSession();
      return run(backend, session);
    });
    noteVisit(event, backend, session);
    return answer;
  });
}

/**
 * Tells the backend of the visitor's first request in more than a day,
 * while the answer is on its way. In the visitor's turn, so that it never
 * runs beside a change of theirs.
 */
export function noteVisit(
  event: H3Event,
  backend: Backend,
  session: BackendSession,
): void {
  const visitor = useVisitorSession(event);
  if (!visitor.isExtended()) return;
  const noted = visitor
    .exclusive(() => backend.customer.noteVisit(session))
    .catch((error) => {
      // the next day's visit tells it again
      console.warn("[session] visit not noted", statusOf(error));
    });
  event.waitUntil?.(noted);
}

const statusOf = (error: unknown) =>
  (error as { statusCode?: number } | null)?.statusCode ??
  (error as Error | null)?.name;

export const staleSession = () =>
  new DomainError("stale_session", "The request carried an outdated session.");

const invalid = (field: string): never => {
  throw new DomainError("invalid_value", `Invalid ${field}.`, { field });
};

/** Refuses a field of a request body (400 `invalid_value`). */
export const invalidField = (field: string): never => invalid(field);

/** The backends' opaque ids; case is kept. */
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
/** Control characters other than line breaks and tabs. */
const hasControl = (text: string) =>
  [...text].some((character) => {
    const code = character.charCodeAt(0);
    return (
      (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) ||
      code === 0x7f
    );
  });
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const COUNTRY = /^[A-Z]{2}$/;
const SALUTATIONS: readonly Salutation[] = ["mr", "mrs", "not_specified"];

/** Longest text of a field (Shopware keeps names and streets to 255). */
const MAX_TEXT = 255;
const MAX_POSTAL_CODE = 50;
const MAX_PHONE = 40;
/** The checkout's phone rule: at least 7 characters. */
const MIN_PHONE = 7;
export const MAX_NOTE = 500;

export function opaqueId(value: unknown, field: string): string {
  if (typeof value !== "string" || !ID.test(value)) invalid(field);
  return value as string;
}

export function textOf(
  value: unknown,
  field: string,
  { required = false, max = MAX_TEXT, multiline = false } = {},
): string | null {
  if (value === undefined || value === null || value === "") {
    if (required) invalid(field);
    return null;
  }
  if (typeof value !== "string" || value.length > max) invalid(field);
  const text = value as string;
  // single-line fields: no line break of any kind (CR, LF, tab, NEL, the
  // Unicode line and paragraph separators)
  if (
    hasControl(text) ||
    (!multiline && /[\r\n\t\u0085\u2028\u2029]/.test(text))
  ) {
    invalid(field);
  }
  if (required && !text.trim()) invalid(field);
  return text;
}

const required = (value: unknown, field: string, max = MAX_TEXT) =>
  textOf(value, field, { required: true, max })!;

function phoneOf(value: unknown, field: string): string | null {
  const phone = textOf(value, field, { max: MAX_PHONE });
  if (phone !== null && phone.trim().length < MIN_PHONE) invalid(field);
  return phone;
}

export function salutationOf(value: unknown, field: string): Salutation | null {
  if (value === undefined || value === null) return null;
  if (!SALUTATIONS.includes(value as Salutation)) invalid(field);
  return value as Salutation;
}

/** A country code, or null for the shop's own country. */
function countryOf(value: unknown, field: string): CountryCode | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !COUNTRY.test(value)) invalid(field);
  return value as string;
}

/** An address as the checkout sends it (without id). */
export function addressInput(
  body: unknown,
  field: string,
  options: { names: boolean },
): AddressInput {
  if (!body || typeof body !== "object") invalid(field);
  const input = body as Record<string, unknown>;
  const name = (key: string) =>
    options.names
      ? required(input[key], `${field}.${key}`)
      : (textOf(input[key], `${field}.${key}`) ?? "");
  return {
    salutation: salutationOf(input.salutation, `${field}.salutation`),
    firstName: name("firstName"),
    lastName: name("lastName"),
    company: textOf(input.company, `${field}.company`),
    department: textOf(input.department, `${field}.department`),
    street: required(input.street, `${field}.street`),
    additionalLine: textOf(input.additionalLine, `${field}.additionalLine`),
    postalCode:
      textOf(input.postalCode, `${field}.postalCode`, {
        max: MAX_POSTAL_CODE,
      }) ?? "",
    city: required(input.city, `${field}.city`),
    country: countryOf(input.country, `${field}.country`),
    phone: phoneOf(input.phone, `${field}.phone`),
  };
}

/** An e-mail address as the checkout and the account take it. */
export function emailOf(value: unknown, field = "email"): string {
  const email = required(value, field, 254);
  if (!EMAIL.test(email)) invalid(field);
  return email;
}

/** `POST /api/checkout/guest`: the guest's details (`GuestDetails`). */
export function guestBody(body: unknown): GuestDetails {
  if (!body || typeof body !== "object") invalid("body");
  const input = body as Record<string, unknown>;
  const email = emailOf(input.email);
  if (input.business !== undefined && typeof input.business !== "boolean") {
    invalid("business");
  }
  const business = input.business === true;
  const firstName = required(input.firstName, "firstName");
  const lastName = required(input.lastName, "lastName");
  const given = addressInput(input.billingAddress, "billingAddress", {
    names: false,
  });
  // the billing address carries the guest's names unless it has its own
  const billingAddress = {
    ...given,
    firstName: given.firstName || firstName,
    lastName: given.lastName || lastName,
  };
  // the checkout's rules: a phone number to call back, a business's company
  if (billingAddress.phone === null) invalid("billingAddress.phone");
  if (business && !billingAddress.company?.trim()) {
    invalid("billingAddress.company");
  }
  const deliveryAddress =
    input.deliveryAddress === undefined || input.deliveryAddress === null
      ? null
      : addressInput(input.deliveryAddress, "deliveryAddress", {
          names: true,
        });
  return {
    email,
    salutation: salutationOf(input.salutation, "salutation"),
    firstName,
    lastName,
    business,
    billingAddress,
    deliveryAddress,
  };
}

/** `PATCH /api/checkout/orderer/addresses/[addressId]`. */
export function addressBody(id: string, body: unknown): Address {
  const address = addressInput(body, "address", { names: true });
  // an empty country keeps the address's (the adapter knows it)
  return { id, ...address, country: address.country ?? "" };
}

/** `POST /api/checkout/selection`: one of the two methods. */
export function selectionBody(
  body: unknown,
): { shippingMethodId: string } | { paymentMethodId: string } {
  const input = (body ?? {}) as Record<string, unknown>;
  const shipping = input.shippingMethodId;
  const payment = input.paymentMethodId;
  if ((shipping === undefined) === (payment === undefined)) invalid("body");
  return shipping !== undefined
    ? { shippingMethodId: opaqueId(shipping, "shippingMethodId") }
    : { paymentMethodId: opaqueId(payment, "paymentMethodId") };
}

/** One placement attempt of the browser (sent again on a retry). */
const ATTEMPT = /^[A-Za-z0-9_-]{8,64}$/;

export type PlaceOrderInput = Readonly<{
  attemptId: string;
  wishedTime: WishedTime;
  note: string | null;
  /** What the page showed; null when the request does not say. */
  shown: ShownOrder | null;
}>;

const isMissing = (value: unknown): value is undefined | null =>
  value === undefined || value === null;

/** Far above any cart; a page leaves the lines of a longer one out. */
const MAX_EXTRAS = 100;

/** Only compared, so of any form: the backend chooses the ids. */
function shownId(value: unknown, field: string): string {
  if (typeof value !== "string" || !value || value.length > MAX_TEXT) {
    invalid(field);
  }
  return value as string;
}

function shownLinesOf(value: unknown): readonly ShownLine[] | null {
  if (isMissing(value)) return null;
  if (!Array.isArray(value) || value.length > MAX_SHOWN_LINES) {
    invalid("shown.lines");
  }
  return (value as unknown[]).map((entry) => {
    const { id, quantity, extraIds } = Object(entry);
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      invalid("shown.lines.quantity");
    }
    if (!Array.isArray(extraIds) || extraIds.length > MAX_EXTRAS) {
      invalid("shown.lines.extraIds");
    }
    return {
      id: shownId(id, "shown.lines.id"),
      quantity,
      extraIds: (extraIds as unknown[]).map((extra) =>
        shownId(extra, "shown.lines.extraIds"),
      ),
    };
  });
}

/** What the page showed; a value that is missing is not compared. */
function shownOf(value: unknown): ShownOrder | null {
  if (isMissing(value)) return null;
  if (typeof value !== "object") invalid("shown");
  const input = value as Record<string, unknown>;
  const idOf = (key: "shippingMethodId" | "paymentMethodId") =>
    isMissing(input[key]) ? null : opaqueId(input[key], `shown.${key}`);
  let total: Money | null = null;
  if (!isMissing(input.total)) {
    const { amountMinor, currency } = Object(input.total);
    try {
      total = money(amountMinor, currency);
    } catch {
      invalid("shown.total");
    }
  }
  return {
    total,
    lines: shownLinesOf(input.lines),
    shippingMethodId: idOf("shippingMethodId"),
    paymentMethodId: idOf("paymentMethodId"),
  };
}

/**
 * `POST /api/checkout/orders`: `{ attemptId, wishedTime: { date, time },
 * note?, shown?: { total?, lines?: { id, quantity, extraIds }[],
 * shippingMethodId?, paymentMethodId? } }`.
 */
export function placeOrderBody(body: unknown): PlaceOrderInput {
  if (!body || typeof body !== "object") invalid("body");
  const input = body as Record<string, unknown>;
  if (typeof input.attemptId !== "string" || !ATTEMPT.test(input.attemptId)) {
    invalid("attemptId");
  }
  const wished = input.wishedTime as Record<string, unknown> | undefined;
  if (
    !wished ||
    typeof wished.date !== "string" ||
    (typeof wished.time !== "string" && typeof wished.time !== "object")
  ) {
    invalid("wishedTime");
  }
  let value: WishedTime;
  try {
    value = wishedTime(
      wished!.date as string,
      wished!.time as string | { minutes: number },
    );
  } catch {
    return invalid("wishedTime");
  }
  return {
    attemptId: input.attemptId as string,
    wishedTime: value,
    note:
      textOf(input.note, "note", { max: MAX_NOTE, multiline: true })?.trim() ||
      null,
    shown: shownOf(input.shown),
  };
}

/** `POST /api/orders/[orderId]/payment`: `{ paymentMethodId? }`. */
export function paymentBody(body: unknown): { paymentMethodId: string | null } {
  const input = (body ?? {}) as Record<string, unknown>;
  return {
    paymentMethodId:
      input.paymentMethodId === undefined || input.paymentMethodId === null
        ? null
        : opaqueId(input.paymentMethodId, "paymentMethodId"),
  };
}

/**
 * Where the guest orders, for the backend's e-mail links: the origin the
 * browser sent (checked by `assertSameOriginWrite`), else
 * `public.storeUrl`. The Shopware adapter matches it against the sales
 * channel's domains (the layer's `devStorefrontUrl` is gone since 3.0).
 */
export function storefrontUrl(event: H3Event): string {
  return (
    getRequestHeader(event, "origin") ||
    useRuntimeConfig().public.storeUrl ||
    ""
  );
}

/** The storefront's own URLs of an order's payment result. */
export function paymentUrls(orderId: string): {
  success: string;
  failure: string;
} {
  const base = (useRuntimeConfig().public.storeUrl ?? "").replace(/\/+$/, "");
  return {
    success: `${base}${shopPath("bestellung-id-erfolg", { id: orderId })}`,
    failure: `${base}${shopPath("bestellung-id-fehler", { id: orderId })}`,
  };
}
