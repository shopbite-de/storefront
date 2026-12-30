import type { BackendSession } from "../../ports";
import {
  bypassOutageBreaker,
  isOutageBreakerOpen,
} from "../../utils/outageBreaker";
import type { VisitorStoreApi } from "./storeApi";

type Request = Parameters<VisitorStoreApi["send"]>[0];

/** Requests that end or replace the login of a token. */
const CHANGES_LOGIN: ReadonlySet<string> = new Set([
  "POST /account/login",
  "POST /account/logout",
  "POST /account/register",
  "POST /account/register-confirm",
  "POST /account/change-password",
  "DELETE /account/customer",
]);

/**
 * Requests whose new token is taken as it is: Shopware answers another one
 * on purpose, or (the order) must never be sent twice.
 */
const mayAnswerAnother = (request: string) =>
  CHANGES_LOGIN.has(request) ||
  request === "PATCH /context" ||
  request === "POST /checkout/order";

type SwVisit = {
  customer?: object | null;
  shippingMethod?: { id?: string } | null;
  paymentMethod?: { id?: string } | null;
  salesChannel?: {
    shippingMethodId?: string | null;
    paymentMethodId?: string | null;
  } | null;
};

/** By token, while they run: at most one of each. */
const ending = new Map<string, Promise<void>>();
const noting = new Map<string, Promise<void>>();
const changing = new Map<string, number>();

/** Runs `task` unless one for this token runs already: then that one's. */
function once(
  running: Map<string, Promise<void>>,
  token: string,
  task: () => Promise<void>,
): Promise<void> {
  const known = running.get(token);
  if (known) return known;
  const run = task().finally(() => running.delete(token));
  running.set(token, run);
  return run;
}

/**
 * Shopware writes a context it has read back to the same token: a visit
 * noted beside a logout would bring the login back. So a change of the
 * login waits for a note that has begun, and none begins during a change.
 */
async function changeLogin<T>(token: string, run: () => Promise<T>) {
  changing.set(token, (changing.get(token) ?? 0) + 1);
  try {
    await noting.get(token)?.catch(() => {});
    return await run();
  } finally {
    const left = changing.get(token)! - 1;
    if (left) changing.set(token, left);
    else changing.delete(token);
  }
}

/**
 * Resolves when the visits being noted now have been. For a password reset:
 * it ends the logins of a customer whose tokens it does not know.
 */
export async function visitsNoted(): Promise<void> {
  await Promise.allSettled(noting.values());
}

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
 * still there: ended once for all requests of a page, since another `PATCH`
 * would store a context for it, with which the cart ends. A visitor without
 * a customer gets the new token. What the first request wrote for the
 * customer stays written, a dish went to a token that is dropped.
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
  const isNew = ({ contextToken }: { contextToken: string | null }) =>
    !!contextToken && contextToken !== token;
  const name = `${request.method} ${request.path}`;
  let answer =
    token && CHANGES_LOGIN.has(name)
      ? await changeLogin(token, () => send<T>(request))
      : await send<T>(request);
  if (token && isNew(answer) && !mayAnswerAnother(name)) {
    await once(ending, token, async () => {
      const context = await send<SwVisit>({ method: "GET", path: "/context" });
      if (isNew(context) && context.data.customer) {
        await send({ method: "PATCH", path: "/context", body: {} });
      }
    });
    answer = await send<T>(request);
  }
  if (isNew(answer)) await session.write(answer.contextToken!);
  return answer.data;
}

/**
 * Shopware counts a context's lifetime from its last change, and a look at
 * the shop is none: `PATCH /context` without a change makes it one. Only for
 * a context Shopware has stored (a customer, or a method other than the
 * shop's default): a cart without one does not end with the lifetime, and
 * would from then on. With Shopware's day that is the visit after next.
 * Accepted: a guest who went back to the default method has a stored context
 * that looks like none, so their cart ends that long after the change.
 *
 * Nobody waits for it, so its failure says nothing to the outage breaker,
 * and it is not sent again: the visit of another day tells it.
 */
export async function noteVisit(
  api: VisitorStoreApi,
  session: BackendSession,
): Promise<void> {
  const token = await session.read();
  if (!token || changing.has(token) || isOutageBreakerOpen()) return;
  const ask = {
    path: "/context",
    contextToken: token,
    ...(session.forwardedFor ? { forwardedFor: session.forwardedFor } : {}),
  };
  await once(noting, token, () =>
    bypassOutageBreaker(async () => {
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
      // a change of the login may have begun meanwhile and waits for this
      if (isStored && !changing.has(token)) {
        await api.send({ ...ask, method: "PATCH", body: {} });
      }
    }),
  );
}
