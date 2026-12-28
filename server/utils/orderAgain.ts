import {
  DomainError,
  isDomainError,
  isSameDishConfiguration,
  type Cart,
  type DishConfiguration,
  type Id,
  type Order,
  type OrderLine,
  type Reorder,
  type ReorderedLine,
  type ReorderOffer,
} from "../../shared/domain";
import { isSameMoney } from "../../app/utils/money";
import type { Backend, BackendSession } from "../ports";
import { opaqueId } from "./checkoutRoutes";

/** So many different dishes one press repeats; the others are named. */
export const MAX_REORDER_LINES = 100;
/** Asking today's menu about them ends after this: nothing was added yet. */
export const REORDER_CHECK_MS = 20_000;

const ATTEMPT = /^[A-Za-z0-9_-]{8,64}$/;

/** `POST /api/account/orders/[orderId]/again`: `{ attemptId }`. */
export function orderAgainBody(body: unknown): string {
  const attemptId = (body as { attemptId?: unknown } | null)?.attemptId;
  if (typeof attemptId !== "string" || !ATTEMPT.test(attemptId)) {
    throw new DomainError("invalid_value", "Invalid attemptId.", {
      field: "attemptId",
    });
  }
  return attemptId;
}

export const orderAgainId = (value: unknown) => opaqueId(value, "orderId");

type OrderAgainArgs = Readonly<{
  backend: Backend;
  session: BackendSession;
  /** The visitor's session id: attempts of two visitors never mix. */
  visitorKey: string;
  orderId: Id;
  /** One per press; the same again when the browser repeats the request. */
  attemptId: string;
}>;

/** The cart's lines before an attempt wrote to it. */
type Before = readonly Readonly<{
  id: Id;
  configuration: DishConfiguration;
  quantity: number;
}>[];

type Attempt = {
  at: number;
  before: Before;
  /** What it answered; without, its write got no answer (yet). */
  answered?: Omit<Reorder, "cart">;
  /** What it put into the cart. */
  additions: Additions;
};

type Planned = Readonly<{
  line: OrderLine;
  /** `null`: beyond `MAX_REORDER_LINES`. */
  offer: ReorderOffer | null;
  quantity: number;
}>;

const quantityOf = (lines: Before, configuration: DishConfiguration) =>
  lines
    .filter((line) =>
      isSameDishConfiguration(line.configuration, configuration),
    )
    .reduce((sum, line) => sum + line.quantity, 0);

/** Rejects like a backend without an answer after `ms`. */
async function within<T>(ms: number, answer: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new DomainError("backend_unavailable", "The menu takes too long."),
        ),
      ms,
    );
  });
  try {
    return await Promise.race([answer, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/** As many of each line as the menu and the cart leave room for. */
function plan(
  lines: readonly OrderLine[],
  offers: readonly ReorderOffer[],
  before: Before,
): Planned[] {
  const taken: { configuration: DishConfiguration; quantity: number }[] = [];
  return lines.map((line, index) => {
    const offer = offers[index] ?? null;
    if (!offer || offer.problem) return { line, offer, quantity: 0 };
    const { configuration, maxQuantity } = offer;
    const inCart =
      quantityOf(before, configuration) +
      quantityOf(
        taken.map((entry) => ({ ...entry, id: "" })),
        configuration,
      );
    const quantity = Math.max(0, Math.min(line.quantity, maxQuantity - inCart));
    taken.push({ configuration, quantity });
    return { line, offer, quantity };
  });
}

/** The dishes of a plan that go into the cart, each configuration once. */
function additionsOf(planned: readonly Planned[]) {
  const additions: { configuration: DishConfiguration; quantity: number }[] =
    [];
  for (const { offer, quantity } of planned) {
    if (!offer || offer.problem || !quantity) continue;
    const { configuration } = offer;
    const same = additions.find((addition) =>
      isSameDishConfiguration(addition.configuration, configuration),
    );
    if (same) same.quantity += quantity;
    else additions.push({ configuration, quantity });
  }
  return additions;
}

type Additions = ReturnType<typeof additionsOf>;

const hasGrown = (additions: Additions, before: Before, cart: Cart) =>
  additions.some(
    ({ configuration }) =>
      quantityOf(cart.lines, configuration) > quantityOf(before, configuration),
  );

/** Some of the cart from before the attempt has gone since: ordered, removed. */
const hasShrunk = (before: Before, cart: Cart) =>
  before.some(
    ({ configuration }) =>
      quantityOf(cart.lines, configuration) < quantityOf(before, configuration),
  );

/** What became of each line, read from the cart itself. */
function report(
  planned: readonly Planned[],
  before: Before,
  cart: Cart,
): ReorderedLine[] {
  const told: { configuration: DishConfiguration; quantity: number }[] = [];
  return planned.map(({ line, offer, quantity }) => {
    const { id, name, variant, removedIngredients } = line;
    const extras = line.extras.map((extra) => ({ name: extra.name }));
    const result = {
      id,
      name,
      variant,
      extras,
      removedIngredients,
      quantity: line.quantity,
      added: 0,
      subject: null,
      dishNumber: null,
      price: null,
    };
    if (!offer) return { ...result, problem: "too_many_lines" };
    if (offer.problem) return { ...result, ...offer };
    const { configuration } = offer;
    const arrived =
      quantityOf(cart.lines, configuration) -
      quantityOf(before, configuration) -
      quantityOf(
        told.map((entry) => ({ ...entry, id: "" })),
        configuration,
      );
    const added = Math.max(0, Math.min(quantity, arrived));
    told.push({ configuration, quantity: added });
    const now = cart.lines.find((entry) =>
      isSameDishConfiguration(entry.configuration, configuration),
    )?.unitPrice;
    return {
      ...result,
      added,
      problem:
        added === line.quantity
          ? null
          : added || !quantity
            ? "quantity_limited"
            : "unavailable",
      price:
        added && now && !isSameMoney(line.unitPrice, now)
          ? { before: line.unitPrice, now }
          : null,
    };
  });
}

/**
 * "Order again" (#674): puts the dishes of the customer's earlier order
 * into the cart exactly as they were ordered, at today's prices, and says
 * what became of each. A dish that cannot be ordered as it was is left out
 * and named, never changed.
 *
 * It runs in the visitor's exclusive section, and all dishes go into the
 * cart in one write. What the answer says is read from the cart before and
 * after, not from what was asked for.
 *
 * One press is one attempt, repeated with the same id:
 * - an attempt that was answered answers the same again, with the cart as
 *   it is now; when nothing of it is left there (ordered since, removed), it
 *   counts as a new press
 * - an attempt whose write got no answer looks into the cart first: when
 *   one of its dishes has become more, it has landed and is not sent again.
 *   A write that lands even later is taken back to what was ordered.
 *
 * Attempts are kept in this process, like those of an order.
 */
export function createOrderAgain(
  options: { maxAttempts?: number; ttlMs?: number; checkMs?: number } = {},
) {
  const maxAttempts = options.maxAttempts ?? 10_000;
  const ttlMs = options.ttlMs ?? 30 * 60_000;
  const checkMs = options.checkMs ?? REORDER_CHECK_MS;
  const attempts = new Map<string, Attempt>();

  function keep(key: string, attempt: Attempt) {
    attempts.delete(key);
    attempts.set(key, attempt);
    while (attempts.size > maxAttempts) {
      attempts.delete(attempts.keys().next().value!);
    }
  }

  function known(key: string): Attempt | undefined {
    const attempt = attempts.get(key);
    if (attempt && Date.now() - attempt.at > ttlMs) {
      attempts.delete(key);
      return undefined;
    }
    return attempt;
  }

  async function ownOrder({
    backend,
    session,
    orderId,
  }: OrderAgainArgs): Promise<Order> {
    try {
      return await backend.orders.getOrder(session, orderId);
    } catch (error) {
      // a session that has ended finds no order either
      if (
        isDomainError(error, "not_found") &&
        !(await backend.customer.getCustomer(session))
      ) {
        throw new DomainError("unauthenticated", "Nobody is logged in.");
      }
      throw error;
    }
  }

  /**
   * Takes back what the write did beyond the plan: a dish that arrived
   * without an extra (sold out since the check), and one that arrived
   * twice because the attempt's first write landed late.
   */
  async function tidy(
    { backend, session }: OrderAgainArgs,
    additions: Additions,
    before: Before,
    written: Cart,
    mayBeTwice: boolean,
  ): Promise<Cart> {
    const isMissing = additions.some(
      ({ configuration, quantity }) =>
        quantityOf(written.lines, configuration) <
        quantityOf(before, configuration) + quantity,
    );
    let cart = written;
    for (const line of written.lines) {
      const { configuration } = line;
      const wanted = additions.find((addition) =>
        isSameDishConfiguration(addition.configuration, configuration),
      );
      const isChanged =
        !wanted &&
        isMissing &&
        additions.some(
          (addition) => addition.configuration.dishId === configuration.dishId,
        );
      const most = wanted
        ? mayBeTwice
          ? quantityOf(before, configuration) + wanted.quantity
          : Infinity
        : isChanged
          ? (before.find(({ id }) => id === line.id)?.quantity ?? 0)
          : Infinity;
      if (line.quantity > most) {
        cart = await backend.cart.changeQuantity(session, line.id, most);
      }
    }
    return cart;
  }

  async function again(args: OrderAgainArgs): Promise<Reorder> {
    const { backend, session } = args;
    const key = [
      backend.name,
      args.visitorKey,
      args.orderId,
      args.attemptId,
    ].join("\u0000");
    let attempt = known(key);
    if (attempt?.answered) {
      const cart = await backend.cart.getCart(session);
      const { answered, additions } = attempt;
      if (!additions.length || hasGrown(additions, [], cart)) {
        return { ...answered, cart };
      }
      attempt = undefined;
    }

    const order = await ownOrder(args);
    if (!order.lines.length) {
      throw new DomainError("invalid_value", "The order has no dish.", {
        field: "orderId",
      });
    }
    const offers = await within(
      checkMs,
      backend.cart.checkReorder(order.lines.slice(0, MAX_REORDER_LINES)),
    );
    const current = await backend.cart.getCart(session);
    if (attempt && hasShrunk(attempt.before, current)) attempt = undefined;
    const before: Before =
      attempt?.before ??
      current.lines.map(({ id, configuration, quantity }) => ({
        id,
        configuration,
        quantity,
      }));
    const planned = plan(order.lines, offers, before);
    const additions = additionsOf(planned);

    let cart = current;
    if (additions.length) {
      const hasLanded = !!attempt && hasGrown(additions, before, current);
      if (!hasLanded) {
        keep(key, { at: Date.now(), before, additions });
        try {
          cart = await backend.cart.addLines(session, additions);
        } catch (error) {
          if (!isDomainError(error, "backend_unavailable")) {
            attempts.delete(key);
            throw error;
          }
          // the write went out and got no answer: it may have landed
          cart = await backend.cart.getCart(session);
          if (!hasGrown(additions, before, cart)) throw error;
        }
      }
      cart = await tidy(args, additions, before, cart, !!attempt && !hasLanded);
    }
    const answered = {
      orderNumber: order.number,
      lines: report(planned, before, cart),
    };
    keep(key, { at: Date.now(), before, additions, answered });
    return { ...answered, cart };
  }

  return { again };
}
