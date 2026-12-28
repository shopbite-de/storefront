import { createHash } from "node:crypto";
import {
  DomainError,
  isDomainError,
  type Cart,
  type CartLine,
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
/** No dish more is taken back after this; what is left is named. */
export const TAKE_BACK_MS = 20_000;
/**
 * How long an attempt is known. The browser forgets its id sooner
 * (`ATTEMPT_AGE_MS` in `app/composables/useOrderAgain.ts`).
 */
export const ATTEMPT_TTL_MS = 30 * 60_000;

/**
 * So many writes without an answer are told apart. Beyond, the oldest is
 * forgotten and the answers keep warning; when it lands, its dishes still
 * count as come, so they are not added again and too many are named.
 */
export const MAX_OPEN_WRITES = 8;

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

/** How many of each dish, by `keyOf`. */
type Amounts = ReadonlyMap<string, number>;

/**
 * What is known of a press and its repetitions with the same id. A write
 * says "add", so nobody can ask the backend later whether it landed; the
 * cart is read directly before and after each one instead.
 */
type Attempt = {
  at: number;
  /**
   * For each dish the least the cart has held since the first press: that
   * much is the guest's. Whatever is there beyond counts as the order's.
   * `last` is what the cart held when the attempt last looked.
   */
  dishes: Map<string, { base: number; last: number }>;
  /** Writes without an answer that nobody has seen landing, the last few. */
  open: Amounts[];
  /** There were more of them: some may land that nobody knows of any more. */
  hasForgotten: boolean;
};

/** A dish of the order with what today's menu says to it. */
type Wanted = Readonly<{
  line: OrderLine;
  /** `null`: beyond `MAX_REORDER_LINES`. */
  offer: ReorderOffer | null;
  configuration: DishConfiguration;
  /** `null`: nobody knows how exactly it was ordered. */
  key: string | null;
}>;

/**
 * One key per dish as it is made. Removed ingredients go by their names: a
 * line's configuration leaves out those it found no id for. Hashed, since
 * attempts are kept.
 */
const keyOf = (
  { dishId, variantId, extraIds }: DishConfiguration,
  removedIngredients: readonly string[],
) =>
  createHash("sha256")
    .update(
      JSON.stringify([
        dishId,
        variantId,
        [...extraIds].sort(),
        [...removedIngredients].sort(),
      ]),
    )
    .digest("base64url")
    .slice(0, 22);

const lineKey = (line: CartLine) =>
  keyOf(line.configuration, line.removedIngredients);

function add(amounts: Map<string, number>, key: string, quantity: number) {
  amounts.set(key, (amounts.get(key) ?? 0) + quantity);
}

function amountsOf(cart: Pick<Cart, "lines">): Map<string, number> {
  const amounts = new Map<string, number>();
  for (const line of cart.lines) add(amounts, lineKey(line), line.quantity);
  return amounts;
}

/** The dishes of the order in the cart, in every form they lie there. */
function orderedIn(order: Order, cart: Cart): Amounts {
  const dishIds = new Set(
    order.lines.map(({ configuration }) => configuration.dishId),
  );
  return amountsOf({
    lines: cart.lines.filter((line) => dishIds.has(line.configuration.dishId)),
  });
}

/** The dish of `wanted`, but without at least one of its extras. */
function isReduced(line: CartLine, { line: ordered, configuration }: Wanted) {
  const { dishId, variantId, extraIds } = line.configuration;
  return (
    dishId === configuration.dishId &&
    variantId === configuration.variantId &&
    extraIds.length < configuration.extraIds.length &&
    extraIds.every((id) => configuration.extraIds.includes(id)) &&
    [...line.removedIngredients].sort().join("\n") ===
      [...ordered.removedIngredients].sort().join("\n")
  );
}

/**
 * How much of each dish has come (`grown`), also where it came without an
 * extra: a write is known by all it brought. A form of the dish that was
 * ordered too, or that two of them may have become, counts as itself.
 */
function broughtOf(
  wanted: readonly Wanted[],
  cart: Cart,
  grown: (key: string) => number,
): (key: string) => number {
  const ordered = new Set(wanted.map(({ key }) => key));
  const reduced = new Map<string, number>();
  for (const [other, line] of new Map(
    cart.lines.map((entry) => [lineKey(entry), entry]),
  )) {
    if (ordered.has(other) || grown(other) <= 0) continue;
    const dishes = new Set(
      wanted.flatMap((dish) =>
        dish.key && isReduced(line, dish) ? [dish.key] : [],
      ),
    );
    if (dishes.size === 1) add(reduced, [...dishes][0]!, grown(other));
  }
  return (key) => grown(key) + (reduced.get(key) ?? 0);
}

/**
 * The writes whose dishes are together exactly what has come (`grown`), or
 * `null`. Equal writes are tried once, so the search stays short.
 */
function landedOf(
  open: readonly Amounts[],
  grown: (key: string) => number,
): readonly Amounts[] | null {
  const keys = [...new Set(open.flatMap((write) => [...write.keys()]))];
  function search(from: number, left: readonly number[]): Amounts[] | null {
    if (left.some((amount) => amount < 0)) return null;
    if (left.every((amount) => amount === 0)) return [];
    const tried = new Set<string>();
    for (let index = from; index < open.length; index++) {
      const write = open[index]!;
      const amounts = keys.map((key) => write.get(key) ?? 0);
      if (tried.has(amounts.join())) continue;
      tried.add(amounts.join());
      const rest = search(
        index + 1,
        left.map((amount, at) => amount - amounts[at]!),
      );
      if (rest) return [write, ...rest];
    }
    return null;
  }
  const landed = search(0, keys.map(grown));
  return landed?.length ? landed : null;
}

/**
 * The writes of `open` that have landed in `cart`, or `null` when that is
 * not certain. A dish of theirs must have come as it was sent: other dishes,
 * and a form without an extra alone, may be the guest's own late request.
 */
function landedIn(
  cart: Cart,
  wanted: readonly Wanted[],
  open: readonly Amounts[],
  grown: (key: string) => number,
): readonly Amounts[] | null {
  const isSeen = open.some((write) =>
    [...write.keys()].some((key) => grown(key) > 0),
  );
  if (!isSeen) return null;
  return (
    landedOf(open, grown) ?? landedOf(open, broughtOf(wanted, cart, grown))
  );
}

/**
 * Rejects like a backend without an answer after `ms`, and tells the work
 * to stop.
 */
async function within<T>(
  ms: number,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new DomainError(
        "backend_unavailable",
        "The menu takes too long.",
      );
      reject(error);
      controller.abort(error);
    }, ms);
  });
  try {
    return await Promise.race([work(controller.signal), limit]);
  } finally {
    clearTimeout(timer);
  }
}

function wantedOf(
  lines: readonly OrderLine[],
  offers: readonly ReorderOffer[],
): Wanted[] {
  return lines.map((line, index) => {
    const offer = offers[index] ?? null;
    const configuration =
      offer?.problem === null ? offer.configuration : line.configuration;
    return {
      line,
      offer,
      configuration,
      key:
        line.orderedAs === undefined
          ? keyOf(configuration, line.removedIngredients)
          : null,
    };
  });
}

/**
 * What is still missing of the order: as many of each dish as were ordered,
 * less what has come since the first press (`come`), as far as the menu and
 * the cart leave room.
 */
function additionsOf(
  wanted: readonly Wanted[],
  come: (key: string) => number,
  inCart: Amounts,
) {
  const dishes = new Map<
    string,
    { configuration: DishConfiguration; quantity: number; room: number }
  >();
  for (const { line, offer, key } of wanted) {
    if (!key || !offer || offer.problem) continue;
    const dish = dishes.get(key);
    if (dish) dish.quantity += line.quantity;
    else {
      dishes.set(key, {
        configuration: offer.configuration,
        quantity: line.quantity,
        room: offer.maxQuantity - (inCart.get(key) ?? 0),
      });
    }
  }
  return [...dishes].flatMap(([key, { configuration, quantity, room }]) => {
    const missing = Math.min(quantity - come(key), room);
    return missing > 0 ? [{ key, configuration, quantity: missing }] : [];
  });
}

/** What the cart holds of each dish of the order, and why not all of it. */
function report(
  wanted: readonly Wanted[],
  cart: Cart,
  come: (key: string) => number,
  sent: Amounts,
): ReorderedLine[] {
  const left = new Map<string, number>();
  for (const { key } of wanted) if (key) left.set(key, come(key));
  /** Other forms already told of: each once, however many lines it has. */
  const named = new Set<string>();
  const isLast = ({ key }: Wanted, index: number) =>
    !wanted.some((other, at) => at > index && other.key === key);
  return wanted.map((dish, index) => {
    const { line, offer, configuration, key } = dish;
    const { id, name, variant, removedIngredients, quantity } = line;
    const has = (key && left.get(key)) || 0;
    // the last line of a dish tells of all that is there
    const added = isLast(dish, index) ? has : Math.min(quantity, has);
    if (key) left.set(key, has - added);
    const now = cart.lines.find((entry) => lineKey(entry) === key)?.unitPrice;
    const result = {
      id,
      dishId: configuration.dishId,
      name,
      variant,
      extras: line.extras.map((extra) => ({ name: extra.name })),
      removedIngredients,
      ...(line.orderedAs !== undefined && { orderedAs: line.orderedAs }),
      quantity,
      added,
      subject: null,
      dishNumber: null,
      changed: cart.lines.flatMap((entry) => {
        const other = lineKey(entry);
        if (named.has(other)) return [];
        const { name, variant, extras, removedIngredients } = entry;
        if (!isReduced(entry, dish) || left.has(other) || !come(other)) {
          return [];
        }
        named.add(other);
        return [
          {
            name,
            variant,
            extras: extras.map((extra) => ({ name: extra.name })),
            removedIngredients,
            quantity: come(other),
          },
        ];
      }),
      price:
        added && now && !isSameMoney(line.unitPrice, now)
          ? { before: line.unitPrice, now }
          : null,
    };
    if (added === quantity) return { ...result, problem: null };
    if (added > quantity) return { ...result, problem: "more_in_cart" };
    if (!offer) return { ...result, problem: "too_many_lines" };
    if (added) return { ...result, problem: "quantity_limited" };
    if (offer.problem) return { ...result, ...offer };
    return {
      ...result,
      problem: key && sent.has(key) ? "unavailable" : "quantity_limited",
    };
  });
}

/**
 * "Order again" (#674): puts the dishes of the customer's earlier order
 * into the cart exactly as they were ordered, at today's prices, and says
 * what became of each. A dish that cannot be ordered as it was is left out
 * and named, never changed.
 *
 * It runs in the visitor's exclusive section. The one rule for a press and
 * for each of its repetitions (same attempt id, the browser got no answer):
 * afterwards the cart holds the order once, on top of what the guest had.
 * Each dish is filled up to that, whatever filled it: an earlier write that
 * landed after all, or the guest by hand. So nobody has to guess whether an
 * attempt landed, and nothing comes twice because of a repetition.
 *
 * Who put something into the cart is certain only between the look directly
 * before a write and the one after it, where the guest changes nothing.
 * Only that is ever taken back: a dish that arrived without an extra, and
 * the dishes of an earlier write that lands in the same moment. What came
 * between two presses stays, also when it is more than was ordered: it may
 * be the guest's. The answer then says what is there and what to check.
 *
 * The states are in `test/unit/orderAgainStates.spec.ts`. Attempts are kept
 * in this process, like those of an order: a few for each visitor.
 */
export function createOrderAgain(
  options: {
    maxVisitors?: number;
    attemptsPerVisitor?: number;
    ttlMs?: number;
    checkMs?: number;
    takeBackMs?: number;
  } = {},
) {
  const maxVisitors = options.maxVisitors ?? 2000;
  const attemptsPerVisitor = options.attemptsPerVisitor ?? 3;
  const ttlMs = options.ttlMs ?? ATTEMPT_TTL_MS;
  const checkMs = options.checkMs ?? REORDER_CHECK_MS;
  const takeBackMs = options.takeBackMs ?? TAKE_BACK_MS;
  /** By visitor, then by order and attempt; the last used ones at the end. */
  const visitors = new Map<string, Map<string, Attempt>>();

  function trim(entries: Map<string, unknown>, most: number) {
    while (entries.size > most) entries.delete(entries.keys().next().value!);
  }

  const isOver = (attempts: Map<string, Attempt>) =>
    [...attempts.values()].every(({ at }) => Date.now() - at > ttlMs);

  /** The attempt of a press, a new one with the cart as it is now. */
  function attemptOf(args: OrderAgainArgs, order: Order, cart: Cart): Attempt {
    const visitor = [args.backend.name, args.visitorKey].join("\u0000");
    const id = [args.orderId, args.attemptId].join("\u0000");
    const attempts = visitors.get(visitor) ?? new Map<string, Attempt>();
    let attempt = attempts.get(id);
    if (!attempt || Date.now() - attempt.at > ttlMs) {
      attempt = { at: 0, dishes: new Map(), open: [], hasForgotten: false };
      for (const [key, base] of orderedIn(order, cart)) {
        attempt.dishes.set(key, { base, last: base });
      }
    }
    attempt.at = Date.now();
    attempts.delete(id);
    attempts.set(id, attempt);
    trim(attempts, attemptsPerVisitor);
    visitors.delete(visitor);
    visitors.set(visitor, attempts);
    trim(visitors, maxVisitors);
    // the ones used longest ago are first
    for (const [key, kept] of visitors) {
      if (!isOver(kept)) break;
      visitors.delete(key);
    }
    return attempt;
  }

  /** Remembers what the cart holds now. */
  function look(attempt: Attempt, order: Order, cart: Cart) {
    const amounts = orderedIn(order, cart);
    for (const [key, dish] of attempt.dishes) {
      dish.last = amounts.get(key) ?? 0;
      dish.base = Math.min(dish.base, dish.last);
      if (!dish.last) attempt.dishes.delete(key);
    }
    for (const [key, last] of amounts) {
      if (!attempt.dishes.has(key)) attempt.dishes.set(key, { base: 0, last });
    }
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
   * How much of each dish came beyond what the write was to bring and is
   * certainly not the guest's: what an earlier write in `late` brought, and
   * as many dishes without an extra as an answered write lacks.
   */
  function surplusOf(
    wanted: readonly Wanted[],
    cart: Cart,
    sent: Amounts,
    grown: (key: string) => number,
    late: readonly Amounts[],
    isAnswered: boolean,
  ): Map<string, number> {
    const surplus = new Map<string, number>();
    const asked = wanted.filter(({ key }) => key && sent.has(key));
    for (const line of cart.lines) {
      const key = lineKey(line);
      const beyond = grown(key) - (sent.get(key) ?? 0);
      if (beyond <= 0 || surplus.has(key)) continue;
      const lacking = new Set(
        isAnswered
          ? asked.flatMap((dish) => (isReduced(line, dish) ? [dish.key!] : []))
          : [],
      );
      const missing = [...lacking].reduce(
        (sum, other) =>
          sum + Math.max(0, sent.get(other)! - Math.max(0, grown(other))),
        0,
      );
      const isLate = late.some((write) => write.has(key));
      const most = isLate ? beyond : Math.min(beyond, missing);
      if (most > 0) surplus.set(key, most);
    }
    return surplus;
  }

  /** The cart without `surplus`, and whether all of it could be taken back. */
  async function takeBack(
    { backend, session }: OrderAgainArgs,
    written: Cart,
    surplus: Map<string, number>,
  ): Promise<{ cart: Cart; isDone: boolean }> {
    const until = Date.now() + takeBackMs;
    let cart = written;
    // of the same dish the line that came last
    for (const line of [...written.lines].reverse()) {
      const key = lineKey(line);
      const less = Math.min(line.quantity, surplus.get(key) ?? 0);
      if (!less) continue;
      if (Date.now() > until) return { cart, isDone: false };
      try {
        cart = await backend.cart.changeQuantity(
          session,
          line.id,
          line.quantity - less,
        );
      } catch (error) {
        // the order's dishes are there: say so, and what to check
        if (!isDomainError(error)) throw error;
        return { cart, isDone: false };
      }
      surplus.set(key, surplus.get(key)! - less);
    }
    return { cart, isDone: true };
  }

  async function again(args: OrderAgainArgs): Promise<Reorder> {
    const { backend, session } = args;
    // first: who asks may read this order
    const order = await ownOrder(args);
    if (!order.lines.length) {
      throw new DomainError("invalid_value", "The order has no dish.", {
        field: "orderId",
      });
    }
    const offers = await within(checkMs, (signal) =>
      backend.cart.checkReorder(
        order.lines.slice(0, MAX_REORDER_LINES),
        signal,
      ),
    );
    const wanted = wantedOf(order.lines, offers);

    let cart = await backend.cart.getCart(session);
    const attempt = attemptOf(args, order, cart);
    const before = amountsOf(cart);
    const landed = landedIn(
      cart,
      wanted,
      attempt.open,
      (key) => (before.get(key) ?? 0) - (attempt.dishes.get(key)?.last ?? 0),
    );
    if (landed) {
      attempt.open = attempt.open.filter((write) => !landed.includes(write));
    }
    look(attempt, order, cart);
    const comeIn = (amounts: Amounts) => (key: string) =>
      Math.max(
        0,
        (amounts.get(key) ?? 0) - (attempt.dishes.get(key)?.base ?? 0),
      );

    const additions = additionsOf(wanted, comeIn(before), before);
    const sent: Amounts = new Map(
      additions.map(({ key, quantity }) => [key, quantity]),
    );
    let isDone = true;
    if (additions.length) {
      const earlier = attempt.open;
      attempt.open = [...earlier, sent].slice(-MAX_OPEN_WRITES);
      if (attempt.open.length <= earlier.length) attempt.hasForgotten = true;
      let isAnswered = true;
      try {
        cart = await backend.cart.addLines(
          session,
          additions.map(({ configuration, quantity }) => ({
            configuration,
            quantity,
          })),
        );
      } catch (error) {
        if (!isDomainError(error, "backend_unavailable")) {
          attempt.open = earlier;
          throw error;
        }
        // the write went out and got no answer: it may have landed
        isAnswered = false;
        cart = await backend.cart.getCart(session);
      }
      const after = amountsOf(cart);
      const grown = (key: string) =>
        (after.get(key) ?? 0) - (before.get(key) ?? 0);
      const late = isAnswered
        ? landedIn(
            cart,
            wanted,
            earlier,
            (key) => grown(key) - (sent.get(key) ?? 0),
          )
        : landedIn(cart, wanted, attempt.open, grown);
      if (!isAnswered && !late) {
        // still open: the next press sees what has come by then
        look(attempt, order, cart);
        throw new DomainError(
          "backend_unavailable",
          "The cart did not answer.",
        );
      }
      const seen = [...(late ?? []), ...(isAnswered ? [sent] : [])];
      attempt.open = attempt.open.filter((write) => !seen.includes(write));
      ({ cart, isDone } = await takeBack(
        args,
        cart,
        surplusOf(wanted, cart, sent, grown, late ?? [], isAnswered),
      ));
    }
    const now = amountsOf(cart);
    look(attempt, order, cart);
    return {
      orderNumber: order.number,
      cart,
      lines: report(wanted, cart, comeIn(now), sent),
      isUnsettled: !isDone || attempt.hasForgotten || attempt.open.length > 0,
    };
  }

  return { again };
}
