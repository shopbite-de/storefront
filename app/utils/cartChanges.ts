import type {
  CartAnswer,
  CartLine,
  CartMessage,
  Id,
  Money,
} from "../../shared/domain";
import type { CartLineRequest } from "../composables/useCartMutations";
import { cartLineLabel } from "./dish";
import { isSameMoney } from "./money";

/**
 * What the shop changed in the cart (#660): a dish or an extra sold out, a
 * quantity it does not sell, another price. A backend says so only once and to any request
 * of the visitor, so the browser compares the cart it showed last with the
 * one now answered. The guest's own change is taken into account when this
 * tab made it; when another tab did, the answer follows another revision
 * (`server/utils/cartRevision.ts`) and nothing is compared.
 */
type SeenLine = Readonly<{
  id: Id;
  dishId: Id;
  label: string;
  quantity: number;
  extras: readonly Readonly<{ id: Id; name: string }>[];
  /** Null for a dish without variants. Older versions kept neither. */
  variantId?: Id | null;
  unitPrice?: Money;
}>;

/** `at`: for a dish that is gone, its place among the rows of the cart. */
export type CartChange = CartMessage & Readonly<{ at?: number }>;

/** The cart the guest saw last and what is still to be told about it. */
export type SeenCart = Readonly<{
  revision: string | null;
  lines: readonly SeenLine[];
  changes: readonly CartChange[];
  /** Until then nothing is compared: several processes answer (ms). */
  mixedUntil?: number;
}>;

/** What the guest did for this answer; "none": a load, a voucher. */
export type GuestChange =
  | "none"
  | Readonly<{ lineId: Id; quantity: number }>
  | Readonly<{
      added: CartLineRequest;
      /** The extras' names, for one the cart does not take. */
      extraNames?: Readonly<Record<Id, string>>;
    }>
  /**
   * The dishes of an earlier order, ordered again: that answer itself says
   * what became of them (`Order/AgainResult.vue`). `quantity`: how many came
   * into the cart, in whatever form.
   */
  | Readonly<{ reordered: readonly Id[]; quantity: number }>;

/** The codes these messages have, also when the backend itself says it. */
export const isCartChange = ({ code }: CartMessage) =>
  code === "dish_unavailable" ||
  code === "quantity_adjusted" ||
  code === "price_changed";

/** The same message about the same line, extra and quantity. */
export const isSameChange = (a: CartMessage, b: CartMessage) =>
  isSameSubject(a, b) &&
  a.quantity === b.quantity &&
  isSameMoney(a.price?.now ?? null, b.price?.now ?? null);

const isSameSubject = (a: CartMessage, b: CartMessage) =>
  a.code === b.code &&
  a.subjectId === b.subjectId &&
  a.extraName === b.extraName;

/** The dish itself is gone, not only an extra of it. */
export const isGoneDish = ({ code, extraName }: CartMessage) =>
  code === "dish_unavailable" && extraName === undefined;

/** The cart's lines, with what is told of a gone dish in that dish's place. */
export function cartRows<Line extends Readonly<{ id: Id }>>(
  lines: readonly Line[],
  changes: readonly CartChange[],
): Readonly<{ id: Id; line?: Line; gone?: CartChange }>[] {
  const rows: ReturnType<typeof cartRows<Line>> = lines.map((line) => ({
    id: line.id,
    line,
  }));
  const placeOf = ({ at = Infinity }: CartChange) => at;
  for (const gone of changes
    .filter(isGoneDish)
    .sort((a, b) => placeOf(a) - placeOf(b))) {
    rows.splice(placeOf(gone), 0, { id: gone.subjectId!, gone });
  }
  return rows;
}

/**
 * What is left to tell once the guest has read what is told of this line: a
 * gone dish gives up its row, so those below it move up with their rows.
 */
export function withoutLine(
  changes: readonly CartChange[],
  lineId: Id,
): CartChange[] {
  const isRead = ({ subjectId }: CartChange) => subjectId === lineId;
  const row = changes.find((change) => isRead(change) && isGoneDish(change));
  const from = row?.at ?? Infinity;
  return changes
    .filter((change) => !isRead(change))
    .map((change) =>
      change.at !== undefined && change.at > from
        ? { ...change, at: change.at - 1 }
        : change,
    );
}

/** Gives every gone dish the place it had in the rows shown before. */
function placed(
  changes: readonly CartChange[],
  before: readonly Readonly<{ id: Id }>[],
  lines: readonly CartLine[],
): CartChange[] {
  const stay = before.filter(
    ({ id }) =>
      lines.some((line) => line.id === id) ||
      changes.some((change) => isGoneDish(change) && change.subjectId === id),
  );
  return changes.map((change) => {
    const at = stay.findIndex(({ id }) => id === change.subjectId);
    return isGoneDish(change) && at >= 0 ? { ...change, at } : change;
  });
}

const seenLine = (line: CartLine): SeenLine => ({
  id: line.id,
  dishId: line.configuration.dishId,
  label: cartLineLabel(line),
  quantity: line.quantity,
  extras: line.extras.map(({ id, name }) => ({ id, name })),
  variantId: line.configuration.variantId,
  unitPrice: line.unitPrice,
});

const isSubset = (part: readonly Id[], whole: readonly Id[]) =>
  part.every((id) => whole.includes(id));

/** The line an added dish went into, maybe without a sold-out extra. */
function lineOfAdded(
  added: CartLineRequest,
  next: readonly CartLine[],
  seen: readonly SeenLine[],
): CartLine | undefined {
  const candidates = next.filter(
    ({ configuration }) =>
      // a variant may be ordered as the dish itself (the upsell)
      (configuration.variantId ?? configuration.dishId) ===
        (added.variantId ?? added.dishId) &&
      configuration.removedIngredientIds.length ===
        added.removedIngredientIds.length &&
      isSubset(added.removedIngredientIds, configuration.removedIngredientIds),
  );
  const hasGrown = ({ id, quantity }: CartLine) =>
    quantity > (seen.find((line) => line.id === id)?.quantity ?? 0);
  // two lines may read alike: one of them has lost its extra
  const same = candidates.filter(
    ({ configuration: { extraIds } }) =>
      extraIds.length === added.extraIds.length &&
      isSubset(added.extraIds, extraIds),
  );
  return (
    same.find(hasGrown) ??
    same[0] ??
    candidates.find(
      (line) =>
        isSubset(line.configuration.extraIds, added.extraIds) && hasGrown(line),
    )
  );
}

/** The lines as the guest's change alone would have left them. */
function expectedLines(
  seen: readonly SeenLine[],
  change: GuestChange,
  next: readonly CartLine[],
): readonly SeenLine[] {
  if (change === "none") return seen;
  if ("reordered" in change) {
    return seen.filter(({ dishId }) => !change.reordered.includes(dishId));
  }
  if ("lineId" in change) {
    return seen
      .map((line) =>
        line.id === change.lineId
          ? { ...line, quantity: change.quantity }
          : line,
      )
      .filter((line) => line.quantity > 0);
  }
  const { added, extraNames } = change;
  const target = lineOfAdded(added, next, seen);
  if (!target) {
    // whatever grew may be the dish just added
    return seen.map((line) => ({
      ...line,
      quantity: Math.max(
        line.quantity,
        next.find(({ id }) => id === line.id)?.quantity ?? 0,
      ),
    }));
  }
  const before = seen.find((line) => line.id === target.id);
  return [
    ...seen.filter((line) => line !== before),
    {
      ...seenLine(target),
      quantity: (before?.quantity ?? 0) + added.quantity,
      extras: added.extraIds.map((id) => ({
        id,
        name: extraNames?.[id] ?? "",
      })),
    },
  ];
}

const changeOf = (
  code: "dish_unavailable" | "quantity_adjusted" | "price_changed",
  subjectId: Id,
  about: Partial<CartMessage>,
): CartMessage => ({
  code,
  severity: "warning",
  text: "",
  subjectId,
  ...about,
});

function differences(
  expected: readonly SeenLine[],
  next: readonly CartLine[],
): CartMessage[] {
  return expected.flatMap((before) => {
    const line = next.find(({ id }) => id === before.id);
    if (!line) {
      return [
        changeOf("dish_unavailable", before.id, { subjectName: before.label }),
      ];
    }
    const subjectName = cartLineLabel(line);
    return [
      ...before.extras
        .filter(({ id, name }) => name && !line.extras.some((e) => e.id === id))
        .map(({ name }) =>
          changeOf("dish_unavailable", line.id, {
            subjectName,
            extraName: name,
          }),
        ),
      ...(line.quantity === before.quantity
        ? []
        : [
            changeOf("quantity_adjusted", line.id, {
              subjectName,
              quantity: line.quantity,
            }),
          ]),
    ];
  });
}

/** The lines the cart still has, in the same quantity. */
const untouched = (before: readonly SeenLine[], next: readonly CartLine[]) =>
  before.filter(({ id, quantity }) =>
    next.some((line) => line.id === id && line.quantity === quantity),
  );

/**
 * The same dish with the same extras for another price, whoever changed the
 * cart in between. Not with another quantity: that may have its own price.
 */
const newPrices = (
  before: readonly SeenLine[],
  next: readonly CartLine[],
): CartMessage[] =>
  untouched(before, next).flatMap(({ id, extras, unitPrice }) => {
    const line = next.find((entry) => entry.id === id)!;
    return unitPrice &&
      line.extras.length === extras.length &&
      !isSameMoney(line.unitPrice, unitPrice)
      ? [
          changeOf("price_changed", id, {
            subjectName: cartLineLabel(line),
            price: { now: line.unitPrice, before: unitPrice },
          }),
        ]
      : [];
  });

/** What an answer of another process than the one before may leave open. */
const isOfAnotherProcess = (next: CartAnswer, known: SeenCart | null) =>
  !!next.revision &&
  !!known?.revision &&
  processOf(next.revision) !== processOf(known.revision);

/**
 * The dishes the guest saw last that a restart of the server (weeks may lie
 * between two visits) leaves in doubt: gone by the shop, or taken out on
 * another device. Only the menu can tell (`/api/cart/unavailable`).
 */
export const doubtfulLines = (
  next: CartAnswer,
  known: SeenCart | null,
): readonly SeenLine[] =>
  isOfAnotherProcess(next, known)
    ? known!.lines.filter(
        (seen) =>
          seen.variantId !== undefined &&
          !next.lines.some(({ id }) => id === seen.id),
      )
    : [];

/** Whether a message told before is still true of the cart. */
function stillApplies(
  { code, subjectId, extraName, quantity, price }: CartMessage,
  lines: readonly CartLine[],
): boolean {
  const line = lines.find(({ id }) => id === subjectId);
  if (code === "quantity_adjusted") return line?.quantity === quantity;
  if (code === "price_changed") {
    return !!line && !!price && isSameMoney(line.unitPrice, price.now);
  }
  if (extraName === undefined) return !line;
  return !!line && !line.extras.some(({ name }) => name === extraName);
}

/**
 * The cart just answered as the one seen, with what is to be told about it.
 * `known`: the cart this browser showed last, in any tab: an older one of
 * this tab may lack what another tab did. Without `change` nobody knows what
 * the guest did: only prices are compared. `gone`: the `doubtfulLines` that
 * the menu no longer has.
 */
export function seeCart(
  next: CartAnswer,
  known: SeenCart | null,
  change: GuestChange | undefined,
  told: readonly CartChange[],
  now = Date.now(),
  gone: readonly SeenLine[] = [],
): SeenCart {
  const { revision, follows, lines } = next;
  const isOther = isOfAnotherProcess(next, known);
  const mixedUntil = isOther ? now + MIXED_FOR_MS : (known?.mixedUntil ?? 0);
  const seen =
    follows === null
      ? []
      : follows && follows === known?.revision && mixedUntil <= now
        ? known.lines
        : null;
  const changes = [
    ...(seen && change
      ? differences(expectedLines(seen, change, lines), lines)
      : [
          ...gone.map(({ id, label }) =>
            changeOf("dish_unavailable", id, { subjectName: label }),
          ),
          // a guest who takes an extra off gets another line
          ...(isOther
            ? differences(untouched(known!.lines, lines), lines)
            : []),
        ]),
    ...newPrices(known?.lines ?? [], lines),
  ];
  // emptied by an order, a logout or an ended session: nothing to tell
  const kept = (seen && follows) || lines.length ? told : [];
  return {
    revision,
    lines: lines.map(seenLine),
    changes: placed(
      [
        ...kept.filter(
          (message) =>
            stillApplies(message, lines) &&
            !changes.some((change) => isSameSubject(change, message)),
        ),
        ...changes,
      ],
      cartRows(known?.lines ?? [], told),
      lines,
    ),
    ...(mixedUntil > now && { mixedUntil }),
  };
}

/**
 * One process does not know what a guest changed through another, so after
 * an answer of another one nothing is compared for a while (a restart is
 * one too).
 */
const MIXED_FOR_MS = 10 * 60_000;
const processOf = (revision: string | null) => revision?.split(":")[0];

const SEEN_CART_KEY = "shopbite-cart-seen";

/** The cart seen last in this browser: it outlives a reload, not an order. */
export function storedSeenCart(): SeenCart | null {
  try {
    const seen = JSON.parse(
      localStorage.getItem(SEEN_CART_KEY) ?? "null",
    ) as SeenCart | null;
    return seen && Array.isArray(seen.lines) && Array.isArray(seen.changes)
      ? seen
      : null;
  } catch {
    return null;
  }
}

/** Whether the browser kept it. An empty cart is one too, for other tabs. */
export function storeSeenCart(seen: SeenCart): boolean {
  try {
    if (seen.revision || seen.changes.length) {
      localStorage.setItem(SEEN_CART_KEY, JSON.stringify(seen));
    } else {
      localStorage.removeItem(SEEN_CART_KEY);
    }
    return true;
  } catch {
    // no storage (private mode, blocked, full): this tab still knows it
    return false;
  }
}
