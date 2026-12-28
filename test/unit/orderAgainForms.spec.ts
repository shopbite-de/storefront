import { describe, expect, it } from "vitest";
import { createMemoryBackend } from "../../server/adapters/memory";
import type { Backend } from "../../server/ports";
import type { CartAddition } from "../../server/ports/CartPort";
import { createOrderAgain } from "../../server/utils/orderAgain";
import {
  dishConfiguration,
  DomainError,
  type Cart,
  type Order,
} from "../../shared/domain";
import {
  BASIL,
  CHEESE,
  COLA,
  LARGE,
  MARGHERITA,
  OLIVES,
  PIZZERIA,
  SALAMI,
  testSession,
  TOMATO,
  type CartScenario,
} from "../contract/cart.contract";
import { memoryCartSeed } from "../contract/cartFixtures";

/**
 * "Order again" (#674): which dish in the cart is one of the order's. The
 * first press gets no answer, then the cart changes, then it is repeated.
 *
 * | in the cart now                         | for the order it is           |
 * | --------------------------------------- | ----------------------------- |
 * | the dish, extras in another sequence    | the dish                      |
 * | the dish without one of its extras      | named, may be the order's     |
 * | another size, extra or removal          | the guest's, not named        |
 * | a form that was ordered too             | that form only                |
 * | a form two dishes may have become       | nobody's                      |
 * | another form fewer, the reduced there   | the reduced one               |
 */
const SMALL = "9e0f1a2b3c4d45e6f7a8b9c0d1e2f3a4";
const MUSHROOMS = "af1a2b3c4d5e46f7a8b9c0d1e2f3a4b5";

const MENU: CartScenario = {
  ...PIZZERIA,
  dishes: PIZZERIA.dishes.map((dish) => {
    const [large] = dish.variants;
    if (dish.id === COLA) return dish;
    return {
      ...dish,
      extras: [
        { id: CHEESE, number: "X1", name: "Extra Käse", price: 1.5 },
        { id: OLIVES, number: "X2", name: "Oliven", price: 1 },
        { id: MUSHROOMS, number: "X3", name: "Pilze", price: 1 },
      ],
      variants: large
        ? [
            large,
            {
              ...large,
              id: SMALL,
              number: "22K",
              options: [{ group: "Größe", option: "Klein 26 cm" }],
            },
          ]
        : [],
    };
  }),
};

const pizza = (extraIds: string[], removedIngredientIds: string[] = []) =>
  dishConfiguration({ dishId: MARGHERITA, extraIds, removedIngredientIds });
const cola = dishConfiguration({ dishId: COLA });
const one = (configuration: CartAddition["configuration"], quantity = 1) => ({
  configuration,
  quantity,
});

/** Another cart from the same backend, e.g. with its parts turned around. */
type Seen = (cart: Cart) => Cart;

/** An order whose first press got no answer; `again` repeats it. */
async function pressedOnce(
  ordered: CartAddition[],
  own: CartAddition[] = [],
  seen: Seen = (cart) => cart,
  /** The guest's own late request, lands during the press. */
  meanwhile: CartAddition[] = [],
) {
  let menu = MENU;
  const memory = createMemoryBackend({
    ...memoryCartSeed(MENU),
    cart: { vouchers: [], menuNow: () => memoryCartSeed(menu).catalog },
  });
  const { lines } = await memory.cart.addLines(testSession(), ordered);
  const order = { id: "order-1", number: "10042", lines } as unknown as Order;
  const session = testSession();
  if (own.length) await memory.cart.addLines(session, own);
  let isLost = true;
  const backend: Backend = {
    ...memory,
    orders: { ...memory.orders, getOrder: async () => order },
    cart: {
      ...memory.cart,
      getCart: async (given) => seen(await memory.cart.getCart(given)),
      addLines: async (given, additions) => {
        if (isLost) {
          if (meanwhile.length) await memory.cart.addLines(given, meanwhile);
          throw new DomainError("backend_unavailable", "No answer.");
        }
        return seen(await memory.cart.addLines(given, additions));
      },
    },
  };
  const shop = createOrderAgain();
  const press = () =>
    shop.again({
      backend,
      session,
      visitorKey: "visitor-1",
      orderId: "order-1",
      attemptId: "attempt-0001",
    });
  await expect(press()).rejects.toMatchObject({ code: "backend_unavailable" });
  isLost = false;
  return {
    memory,
    backend,
    session,
    again: press,
    put: (...additions: CartAddition[]) =>
      memory.cart.addLines(session, additions),
    sellOut(extra: string) {
      menu = {
        ...menu,
        dishes: menu.dishes.map((dish) => ({
          ...dish,
          extras: dish.extras.map((entry) =>
            entry.id === extra ? { ...entry, available: false } : entry,
          ),
        })),
      };
    },
  };
}

describe("a dish of the order in the cart", () => {
  it.each([
    ["extras", { extraIds: true, removedIngredients: false }],
    ["removed ingredients", { extraIds: false, removedIngredients: true }],
  ])("is the same with its %s in another sequence", async (_, turned) => {
    const dish = pizza([CHEESE, OLIVES], [TOMATO, BASIL]);
    const { put, again } = await pressedOnce([one(dish)], [], (cart) => ({
      ...cart,
      lines: cart.lines.map((line) => ({
        ...line,
        configuration: {
          ...line.configuration,
          ...(turned.extraIds && {
            extraIds: [...line.configuration.extraIds].reverse(),
          }),
        },
        ...(turned.removedIngredients && {
          removedIngredients: [...line.removedIngredients].reverse(),
        }),
      })),
    }));
    await put(one(dish));
    const { cart, lines, isUnsettled } = await again();
    expect(cart.lines.map(({ quantity }) => quantity)).toEqual([1]);
    expect(lines[0]).toMatchObject({ added: 1, problem: null });
    expect(isUnsettled).toBe(false);
  });

  const salami = (
    variantId: string,
    extraIds: string[],
    removedIngredientIds: string[],
  ) =>
    dishConfiguration({
      dishId: SALAMI,
      variantId,
      extraIds,
      removedIngredientIds,
    });
  it.each([
    ["without one of its extras", salami(LARGE, [CHEESE], [TOMATO]), 1],
    ["in another size", salami(SMALL, [CHEESE], [TOMATO]), 0],
    ["with another extra", salami(LARGE, [MUSHROOMS], [TOMATO]), 0],
    ["with the ingredient it was without", salami(LARGE, [CHEESE], []), 0],
  ])("is named or left to the guest: %s", async (_, other, named) => {
    const { put, again } = await pressedOnce([
      one(salami(LARGE, [CHEESE, OLIVES], [TOMATO])),
    ]);
    await put(one(other));
    const { cart, lines } = await again();
    // it stays either way, and the order's own comes on top
    expect(cart.lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ added: 1, problem: null });
    expect(lines[0]!.changed).toHaveLength(named);
  });
});

describe("a dish without an extra that the guest had before", () => {
  it("is not named", async () => {
    const { again } = await pressedOnce(
      [one(pizza([CHEESE, OLIVES]))],
      [one(pizza([CHEESE]))],
    );
    const { lines } = await again();
    expect(lines[0]).toMatchObject({ added: 1, problem: null, changed: [] });
  });
});

describe("the guest's own cart", () => {
  it("counts from what is left after the guest took some out", async () => {
    const { memory, session, again } = await pressedOnce(
      [one(cola, 2)],
      [one(cola, 3)],
    );
    const { lines: own } = await memory.cart.getCart(session);
    await memory.cart.changeQuantity(session, own[0]!.id, 1);
    const { cart, lines } = await again();
    expect(cart.lines.map(({ quantity }) => quantity)).toEqual([3]);
    expect(lines[0]).toMatchObject({ added: 2, problem: null });
  });
});

describe("a write that got no answer", () => {
  it("is not taken for the guest's own, one during and one after the press", async () => {
    const { put, again } = await pressedOnce([one(cola, 2)], [], undefined, [
      one(cola),
    ]);
    // together as many as the write had, but never at once
    await put(one(cola));
    const { cart, isUnsettled } = await again();
    expect(cart.lines.map(({ quantity }) => quantity)).toEqual([2]);
    expect(isUnsettled).toBe(true);
  });

  it("is taken back from the line that came last when it lands late", async () => {
    const { memory, backend, session, again } = await pressedOnce(
      [one(cola)],
      [one(cola)],
    );
    // a backend that gives each write a line of its own
    const split = (cart: Cart): Cart => ({
      ...cart,
      lines: cart.lines.flatMap((line) =>
        Array.from({ length: line.quantity }, (_, index) => ({
          ...line,
          id: `line-${index + 1}`,
          quantity: 1,
        })),
      ),
    });
    const changed: [string, number][] = [];
    const { getCart, addLines } = memory.cart;
    backend.cart.getCart = async (given) => split(await getCart(given));
    backend.cart.addLines = async (given, additions) => {
      await addLines(given, additions);
      return split(await addLines(given, additions));
    };
    backend.cart.changeQuantity = async (given, id, quantity) => {
      changed.push([id, quantity]);
      const { lines } = await getCart(given);
      const { quantity: all, id: line } = lines[0]!;
      const left = all - 1 + quantity;
      return split(await memory.cart.changeQuantity(given, line, left));
    };
    const { cart, isUnsettled } = await again();
    expect(changed).toEqual([["line-3", 0]]);
    expect(cart.lines).toHaveLength(2);
    expect(isUnsettled).toBe(false);
    expect((await getCart(session)).lines[0]!.quantity).toBe(2);
  });

  it("has not landed when a form that was ordered too is there", async () => {
    const { put, again } = await pressedOnce([
      one(pizza([CHEESE, OLIVES]), 2),
      one(pizza([CHEESE])),
    ]);
    // the guest's own: one of the first is still missing
    await put(one(pizza([CHEESE, OLIVES])), one(pizza([CHEESE])));
    const { lines, isUnsettled } = await again();
    expect(lines.map(({ added }) => added)).toEqual([2, 1]);
    // nor is it named as one of them without an extra
    expect(lines.map(({ changed }) => changed)).toEqual([[], []]);
    expect(isUnsettled).toBe(true);
  });

  it("has not landed for certain when two dishes may have become one", async () => {
    const { put, again } = await pressedOnce([
      one(cola),
      one(pizza([CHEESE, OLIVES])),
      one(pizza([OLIVES, MUSHROOMS])),
    ]);
    await put(one(cola), one(pizza([OLIVES])), one(pizza([OLIVES, MUSHROOMS])));
    expect((await again()).isUnsettled).toBe(true);
  });

  it("has landed without an extra, also when another form became fewer", async () => {
    const { memory, session, put, again, sellOut } = await pressedOnce(
      [one(cola), one(pizza([CHEESE, OLIVES]))],
      [one(pizza([]), 2)],
    );
    const { lines: own } = await memory.cart.getCart(session);
    await memory.cart.changeQuantity(session, own[0]!.id, 1);
    await put(one(cola), one(pizza([CHEESE])));
    sellOut(OLIVES);
    const { lines, isUnsettled } = await again();
    expect(lines[1]).toMatchObject({ added: 0, problem: "extra_sold_out" });
    expect(lines[1]!.changed).toHaveLength(1);
    expect(isUnsettled).toBe(false);
  });
});
