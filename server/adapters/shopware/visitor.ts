import type { BackendSession } from "../../ports";
import type { VisitorStoreApi } from "./storeApi";

type Request = Parameters<VisitorStoreApi["send"]>[0];

/**
 * Requests that Shopware answers with another token on purpose, and the
 * order, which is never sent twice.
 */
const ISSUES_TOKEN: ReadonlySet<string> = new Set([
  "POST /account/login",
  "POST /account/logout",
  "POST /account/register",
  "POST /account/register-confirm",
  "POST /account/change-password",
  "DELETE /account/customer",
  "PATCH /context",
  "POST /checkout/order",
]);
const mayAnswerAnother = ({ method, path }: Pick<Request, "method" | "path">) =>
  ISSUES_TOKEN.has(`${method} ${path}`);

/**
 * A request with the visitor's token; a new one goes into the session.
 *
 * Shopware forgets a visitor `shopware.api.store.context_lifetime` after
 * the last change of their context (P1D by default, read in 6.7.17). It then
 * answers every request with a new token, but the context of the old one
 * stays in the database for up to `sales_channel_context.expire_days`, and
 * each request with the old token still acts as its customer: a copy of the
 * cookie would open the account after a logout, which reaches only the new
 * token. So the old token's login is ended first: `PATCH /context` moves the
 * customer's context to a token nobody is told. When that fails the request
 * fails, and the next one tries again.
 *
 * The answer was still the forgotten customer's, so the request is sent
 * again. The old token is then a visitor's without a login, whose cart is
 * still there; only one that never had a customer gets a new token. What the
 * first request wrote (a dish) went to a token that is dropped.
 */
export async function sendForVisitor<T>(
  api: VisitorStoreApi,
  session: BackendSession,
  request: Omit<Request, "contextToken" | "forwardedFor">,
): Promise<T> {
  const token = await session.read();
  const send = <R>(what: typeof request) =>
    api.send<R>({
      ...what,
      contextToken: token,
      ...(session.forwardedFor ? { forwardedFor: session.forwardedFor } : {}),
    });
  let answer = await send<T>(request);
  const isNew = () => !!answer.contextToken && answer.contextToken !== token;
  if (token && isNew() && !mayAnswerAnother(request)) {
    await send({ method: "PATCH", path: "/context", body: {} });
    answer = await send<T>(request);
  }
  if (isNew()) await session.write(answer.contextToken!);
  return answer.data;
}

type SwVisit = {
  customer?: object | null;
  shippingMethod?: { id?: string } | null;
  paymentMethod?: { id?: string } | null;
  salesChannel?: {
    shippingMethodId?: string | null;
    paymentMethodId?: string | null;
  } | null;
};

/** The visitor's page does not wait for it, but their next write may. */
const NOTE_TIMEOUT_MS = 3_000;

/**
 * Shopware counts a context's lifetime from its last change, and a look at
 * the shop is none: `PATCH /context` without a change makes it one. Only for
 * a context Shopware has stored (a customer, or a method other than the
 * shop's default): a cart without one does not end with the lifetime, and
 * would from then on.
 */
export async function noteVisit(
  api: VisitorStoreApi,
  session: BackendSession,
): Promise<void> {
  const token = await session.read();
  if (!token) return;
  const ask = {
    path: "/context",
    contextToken: token,
    timeoutMs: NOTE_TIMEOUT_MS,
    ...(session.forwardedFor ? { forwardedFor: session.forwardedFor } : {}),
  };
  const { data, contextToken } = await api.send<SwVisit>({
    ...ask,
    method: "GET",
  });
  // forgotten: the visitor's next request finds out (`sendForVisitor`)
  if (contextToken && contextToken !== token) return;
  const { customer, shippingMethod, paymentMethod, salesChannel } = data;
  const isStored =
    customer ||
    shippingMethod?.id !== salesChannel?.shippingMethodId ||
    paymentMethod?.id !== salesChannel?.paymentMethodId;
  if (isStored) await api.send({ ...ask, method: "PATCH", body: {} });
}
