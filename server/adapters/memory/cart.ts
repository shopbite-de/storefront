import { v5 as uuidv5 } from "uuid";
import {
  addMoney,
  deepFreeze,
  dishConfiguration,
  DomainError,
  isSameDishConfiguration,
  money,
  multiplyMoney,
  sumMoney,
  type Cart,
  type CartLine,
  type CartMessage,
  type CheckoutSelection,
  type DishConfiguration,
  type Id,
  type Money,
  type OrderLine,
  type ReorderOffer,
  type ReorderProblem,
} from "../../../shared/domain";
import type { BackendSession, CartPort } from "../../ports";
import { MAX_LINE_QUANTITY, type CartAddition } from "../../ports/CartPort";
import type { MemoryCatalog, MemoryDish } from "./catalog";

/** A voucher of the memory restaurant: a fixed discount (negative). */
export type MemoryVoucher = Readonly<{
  code: string;
  name: string;
  amount: Money;
}>;

type StoredLine = {
  id: Id;
  configuration: DishConfiguration;
  quantity: number;
};
type StoredCart = { lines: StoredLine[]; vouchers: string[] };

const LINE_NAMESPACE = "6f1c3a52-7d0e-4c1b-9a8e-2b5d4f6a7c80";

/** One id per configuration, whatever the order of its parts. */
function lineId(configuration: DishConfiguration): Id {
  return uuidv5(
    [
      configuration.dishId,
      configuration.variantId ?? "",
      [...configuration.extraIds].sort().join(","),
      [...configuration.removedIngredientIds].sort().join(","),
    ].join("|"),
    LINE_NAMESPACE,
  );
}

const invalid = (message: string, value: unknown) =>
  new DomainError("invalid_value", message, { value });

function checkQuantity(quantity: number, least: number): void {
  if (
    !Number.isInteger(quantity) ||
    quantity < least ||
    quantity > MAX_LINE_QUANTITY
  ) {
    throw invalid(
      `A quantity is a whole number from ${least} to ${MAX_LINE_QUANTITY}.`,
      quantity,
    );
  }
}

/**
 * CartPort in memory (ADR 0001): one cart per session state, priced from
 * the memory menu. The state is a random cart token; at most `maxCarts`
 * carts are kept (the oldest is dropped). Shipping costs what the seed says
 * for the method (free without), no taxes.
 */
/**
 * The memory cart with what the memory checkout needs of it: the cart of a
 * session token as the port answers it, and emptying it after an order.
 */
export type MemoryCart = CartPort &
  Readonly<{
    cartOf(token: string): Cart;
    clear(token: string): void;
    /**
     * The carts of `from` (in their order) as one cart of `to`: the lines
     * of the same configuration add up, as Shopware merges the visitor's
     * cart into the customer's on login. The carts of `from` are gone.
     * A key need not be a session token (a customer's saved cart).
     */
    merge(from: readonly (string | undefined)[], to: string): void;
  }>;

export function createMemoryCart(
  catalog: MemoryCatalog,
  vouchers: readonly MemoryVoucher[],
  options: {
    maxCarts?: number;
    /** The checkout's methods of a session token (none without). */
    selectionOf?: (token: string) => CheckoutSelection;
    /** What a shipping method costs (free without). */
    shippingCostsOf?: (methodId: Id) => Money | undefined;
    /** What is left of a dish, a variant or an extra (enough without). */
    stockOf?: (id: Id) => number | undefined;
    /** The text for a code it does not know, in the shop's language. */
    unknownVoucher?: (code: string) => string;
    /** The menu as it is now (the one given without). */
    menuNow?: () => MemoryCatalog;
  } = {},
): MemoryCart {
  const maxCarts = options.maxCarts ?? 10_000;
  const unknownVoucher =
    options.unknownVoucher ??
    ((code: string) => `Gutscheincode "${code}" existiert nicht.`);
  const carts = new Map<string, StoredCart>();
  const menu = () => (options.menuNow?.() ?? catalog).dishes;
  const dishOf = (id: Id) => menu().find((dish) => dish.id === id);
  const currency =
    catalog.dishes[0]?.price.currency ?? vouchers[0]?.amount.currency ?? "EUR";

  /** The session token of a stored cart, for its selected methods. */
  const tokens = new WeakMap<StoredCart, string>();

  async function cartOf(
    session: BackendSession,
    create: boolean,
  ): Promise<StoredCart | null> {
    const token = await session.read();
    const existing = token ? carts.get(token) : undefined;
    if (existing) {
      // most recently used last
      carts.delete(token!);
      carts.set(token!, existing);
      return existing;
    }
    if (!create) return null;
    const fresh: StoredCart = { lines: [], vouchers: [] };
    const next = token ?? crypto.randomUUID();
    carts.set(next, fresh);
    tokens.set(fresh, next);
    while (carts.size > maxCarts) {
      carts.delete(carts.keys().next().value!);
    }
    if (next !== token) await session.write(next);
    return fresh;
  }

  /**
   * A variant may be named as the dish (the upsell lists variants as
   * dishes): it is that variant of its dish.
   */
  function canonical(configuration: DishConfiguration): DishConfiguration {
    if (configuration.variantId || dishOf(configuration.dishId)) {
      return configuration;
    }
    const owner = menu().find((dish) =>
      dish.variants.some((variant) => variant.id === configuration.dishId),
    );
    return owner
      ? dishConfiguration({
          ...configuration,
          dishId: owner.id,
          variantId: configuration.dishId,
        })
      : configuration;
  }

  function resolve(configuration: DishConfiguration) {
    const dish = dishOf(configuration.dishId);
    const unavailable = () =>
      new DomainError(
        "dish_unavailable",
        "The menu does not offer this dish.",
        {
          dishId: configuration.dishId,
        },
      );
    if (!dish || !dish.available) throw unavailable();
    const variant = configuration.variantId
      ? dish.variants.find((entry) => entry.id === configuration.variantId)
      : undefined;
    if (configuration.variantId && !variant) {
      throw invalid("The dish has no such variant.", configuration.variantId);
    }
    if (!variant && dish.variants.length > 0) throw unavailable();
    if (variant && !variant.available) throw unavailable();
    const offered = dish.extraGroups.flatMap((group) => group.extras);
    const extras = configuration.extraIds.map((id) => {
      const extra = offered.find((entry) => entry.id === id);
      if (!extra) throw invalid("The dish has no such extra.", id);
      return extra;
    });
    const ingredients = variant?.ingredients ?? dish.ingredients;
    const removed = configuration.removedIngredientIds.map((id) => {
      const ingredient = ingredients.find((entry) => entry.id === id);
      if (!ingredient) {
        throw invalid("The dish has no such main ingredient.", id);
      }
      return ingredient;
    });
    return { dish, variant, extras, removed };
  }

  function variantChoice(dish: MemoryDish, optionIds: readonly Id[]) {
    return dish.variantGroups.flatMap((group) => {
      const option = group.options.find((entry) =>
        optionIds.includes(entry.id),
      );
      return option ? [{ group: group.name, option: option.name }] : [];
    });
  }

  function toLine(stored: StoredLine): CartLine {
    const { dish, variant, extras, removed } = resolve(stored.configuration);
    const unitPrice = extras.reduce(
      (sum, extra) => addMoney(sum, extra.price),
      variant?.price ?? dish.price,
    );
    return {
      id: stored.id,
      configuration: stored.configuration,
      dishNumber: variant?.number ?? dish.number,
      name: variant?.name ?? dish.name,
      variant: variant ? variantChoice(dish, variant.optionIds) : [],
      extras: extras.map((extra) => ({
        id: extra.id,
        name: extra.name,
        unitPrice: extra.price,
      })),
      removedIngredients: removed.map((ingredient) => ingredient.name),
      quantity: stored.quantity,
      unitPrice,
      totalPrice: multiplyMoney(unitPrice, stored.quantity),
      media: variant?.media ?? dish.media,
    };
  }

  /** Whether the menu still has the dish as it lies in the cart. */
  const isOffered = (line: StoredLine): boolean => {
    try {
      return !!resolve(line.configuration);
    } catch {
      return false;
    }
  };

  /**
   * The cart follows the stock like Shopware's with the ShopBite plugin:
   * a dish and its extras have one quantity, a sold-out extra leaves its
   * dish, a dish that has left the menu leaves the cart. Said once, by the
   * calculation that does it.
   */
  function followStock(stored: StoredCart | null): CartMessage[] {
    if (!stored) return [];
    const left = (id: Id) => options.stockOf?.(id) ?? Infinity;
    const messages: CartMessage[] = [];
    const say = (code: CartMessage["code"], subjectId: Id) =>
      messages.push({ code, severity: "warning", text: code, subjectId });
    stored.lines = stored.lines.filter((line) => {
      const { dishId, variantId, extraIds } = line.configuration;
      const ofDish = left(variantId ?? dishId);
      if (ofDish <= 0 || !isOffered(line)) {
        say("dish_unavailable", line.id);
        return false;
      }
      const extras = extraIds.filter((id) => left(id) > 0);
      if (extras.length < extraIds.length) {
        line.configuration = dishConfiguration({
          ...line.configuration,
          extraIds: extras,
        });
        say("dish_unavailable", line.id);
      }
      const most = Math.min(ofDish, ...extras.map(left));
      if (line.quantity > most) {
        line.quantity = most;
        say("quantity_adjusted", line.id);
      }
      return true;
    });
    return messages;
  }

  function answer(
    stored: StoredCart | null,
    more: readonly CartMessage[] = [],
  ): Cart {
    const messages = [...followStock(stored), ...more];
    const lines = (stored?.lines ?? []).map(toLine);
    const discounts = (stored?.vouchers ?? []).flatMap((code) => {
      const voucher = vouchers.find((entry) => entry.code === code);
      return voucher
        ? [{ code: voucher.code, name: voucher.name, amount: voucher.amount }]
        : [];
    });
    const subtotal = sumMoney(
      [
        ...lines.map((line) => line.totalPrice),
        ...discounts.map((discount) => discount.amount),
      ],
      currency,
    );
    // like a backend that prices shipping per order: an empty cart has
    // no methods yet
    const token = stored ? tokens.get(stored) : undefined;
    const selection =
      token && lines.length ? options.selectionOf?.(token) : undefined;
    const methodId = selection?.shippingMethodId;
    const shippingCosts =
      (methodId ? options.shippingCostsOf?.(methodId) : undefined) ??
      money(0, currency);
    return deepFreeze({
      lines,
      discounts,
      subtotal,
      shippingCosts,
      total: addMoney(subtotal, shippingCosts),
      taxes: [],
      shippingMethodId: selection?.shippingMethodId ?? null,
      paymentMethodId: selection?.paymentMethodId ?? null,
      messages,
    });
  }

  function lineOf(stored: StoredCart | null, id: Id): StoredLine {
    const line = stored?.lines.find((entry) => entry.id === id);
    if (!line) {
      throw new DomainError("not_found", "The cart holds no such line.", {
        lineId: id,
      });
    }
    return line;
  }

  /** What `checkReorder` says to one line of an earlier order. */
  function offer(line: OrderLine): ReorderOffer {
    const configuration = canonical(line.configuration);
    const dish = dishOf(configuration.dishId);
    if (!dish) return { problem: "dish_gone", subject: null, dishNumber: null };
    const { variantId } = configuration;
    const variant = dish.variants.find(({ id }) => id === variantId);
    if (variantId ? !variant : dish.variants.length > 0) {
      return {
        problem: "variant_gone",
        subject: null,
        dishNumber: dish.available ? dish.number : null,
      };
    }
    const form = variant ?? dish;
    const max = form.maxQuantity ?? MAX_LINE_QUANTITY;
    if (!dish.available || !form.available || max < 1) {
      return { problem: "dish_sold_out", subject: null, dishNumber: null };
    }
    const anew = (problem: ReorderProblem, subject: string | null) => ({
      problem,
      subject,
      dishNumber: form.number,
    });
    if (line.orderedAs !== undefined) return anew("extras_unknown", null);
    const offered = dish.extraGroups.flatMap(({ extras }) => extras);
    for (const [index, id] of configuration.extraIds.entries()) {
      const extra = offered.find((entry) => entry.id === id);
      const name = line.extras[index]?.name || extra?.name || "";
      if (!extra) return anew("extra_gone", name);
      if (!extra.available) return anew("extra_sold_out", name);
    }
    const ingredients = variant?.ingredients ?? dish.ingredients;
    const removed: Id[] = [];
    for (const name of line.removedIngredients) {
      const id = ingredients.find((entry) => entry.name === name)?.id;
      if (!id) return anew("ingredient_gone", name);
      removed.push(id);
    }
    return {
      problem: null,
      configuration: dishConfiguration({
        ...configuration,
        removedIngredientIds: removed,
      }),
      maxQuantity: Math.min(max, MAX_LINE_QUANTITY),
    };
  }

  /** Answers the id of the line the dish went into. */
  function add(stored: StoredCart, addition: CartAddition): Id {
    const { configuration, quantity } = addition;
    const id = lineId(configuration);
    // by its id too: a line that lost an extra gets it back
    const existing =
      stored.lines.find((line) => line.id === id) ??
      stored.lines.find((line) =>
        isSameDishConfiguration(line.configuration, configuration),
      );
    if (!existing) {
      stored.lines.push({ id, configuration, quantity });
      return id;
    }
    existing.quantity += quantity;
    existing.configuration = configuration;
    return existing.id;
  }

  async function write(
    session: BackendSession,
    given: readonly CartAddition[],
  ): Promise<{ cart: Cart; ids: readonly Id[] }> {
    const additions = given.map(({ configuration, quantity }) => {
      checkQuantity(quantity, 1);
      const addition = { configuration: canonical(configuration), quantity };
      resolve(addition.configuration);
      return addition;
    });
    const stored = (await cartOf(session, true))!;
    const ids = additions.map((addition) => add(stored, addition));
    return { cart: answer(stored), ids };
  }

  return {
    cartOf: (token) => answer(carts.get(token) ?? null),
    clear: (token) => {
      const stored = carts.get(token);
      if (stored) {
        stored.lines = [];
        stored.vouchers = [];
      }
    },

    merge: (from, to) => {
      const merged: StoredCart = { lines: [], vouchers: [] };
      for (const key of from) {
        const stored = key ? carts.get(key) : undefined;
        if (!stored) continue;
        carts.delete(key!);
        for (const line of stored.lines) {
          const existing = merged.lines.find((entry) =>
            isSameDishConfiguration(entry.configuration, line.configuration),
          );
          if (existing) {
            existing.quantity = Math.min(
              existing.quantity + line.quantity,
              MAX_LINE_QUANTITY,
            );
          } else merged.lines.push({ ...line });
        }
        for (const code of stored.vouchers) {
          if (!merged.vouchers.includes(code)) merged.vouchers.push(code);
        }
      }
      carts.delete(to);
      if (!merged.lines.length && !merged.vouchers.length) return;
      carts.set(to, merged);
      tokens.set(merged, to);
      while (carts.size > maxCarts) {
        carts.delete(carts.keys().next().value!);
      }
    },

    getCart: async (session) => answer(await cartOf(session, false)),

    addLine: async (session, configuration, quantity) => {
      const { cart, ids } = await write(session, [{ configuration, quantity }]);
      if (!cart.lines.some((line) => line.id === ids[0])) {
        // sold out since the menu was read
        throw new DomainError("dish_unavailable", "The dish is sold out.", {
          dishId: configuration.dishId,
        });
      }
      return cart;
    },
    addLines: async (session, additions) =>
      (await write(session, additions)).cart,
    checkReorder: async (lines) => lines.map(offer),

    changeQuantity: async (session, id, quantity) => {
      checkQuantity(quantity, 0);
      const stored = await cartOf(session, false);
      const line = lineOf(stored, id);
      if (quantity === 0) stored!.lines.splice(stored!.lines.indexOf(line), 1);
      else line.quantity = quantity;
      return answer(stored);
    },

    removeLine: async (session, id) => {
      const stored = await cartOf(session, false);
      const line = lineOf(stored, id);
      stored!.lines.splice(stored!.lines.indexOf(line), 1);
      return answer(stored);
    },

    applyVoucher: async (session, code) => {
      const voucher = vouchers.find((entry) => entry.code === code.trim());
      const stored = (await cartOf(session, true))!;
      if (!voucher) {
        return answer(stored, [
          {
            code: "voucher_invalid",
            severity: "error",
            text: unknownVoucher(code.trim()),
            subjectId: code.trim(),
          },
        ]);
      }
      if (!stored.vouchers.includes(voucher.code)) {
        stored.vouchers.push(voucher.code);
      }
      return answer(stored);
    },

    removeVoucher: async (session, code) => {
      const stored = await cartOf(session, false);
      if (stored)
        stored.vouchers = stored.vouchers.filter((entry) => entry !== code);
      return answer(stored);
    },
  };
}
