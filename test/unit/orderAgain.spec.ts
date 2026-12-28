import { afterEach, describe, expect, it, vi } from "vitest";
import { createMemoryBackend } from "../../server/adapters/memory";
import { createShopwareBackend } from "../../server/adapters/shopware";
import type { VisitorStoreApi } from "../../server/adapters/shopware/storeApi";
import type { Backend, BackendSession } from "../../server/ports";
import {
  createOrderAgain,
  MAX_OPEN_WRITES,
  MAX_REORDER_LINES,
  TAKE_BACK_MS,
} from "../../server/utils/orderAgain";
import {
  dishConfiguration,
  DomainError,
  type Cart,
  type DishConfiguration,
  type Order,
  type OrderLine,
} from "../../shared/domain";
import { ORDER_AGAIN_LIMIT_MS } from "../../app/utils/bffWrite";
import {
  BASIL,
  CHEESE,
  COLA,
  LARGE,
  MARGHERITA,
  OLIVES,
  PIZZERIA,
  SALAMI,
  TOMATO,
  testSession,
  type CartScenario,
  type CartScenarioDish,
} from "../contract/cart.contract";
import { memoryCartSeed } from "../contract/cartFixtures";
import {
  command,
  GUEST,
  RESTAURANT,
  STOREFRONT_URL,
} from "../contract/ordering.contract";
import { fakeShopwareOrdering, GERMANY } from "../contract/orderingFixtures";

/**
 * "Order again" (#674): the states a press can meet. The table with the
 * decisions is in the pull request.
 */
const euro = (amount: number) => ({
  amountMinor: Math.round(amount * 100),
  currency: "EUR" as const,
});

const configured = {
  cola: dishConfiguration({ dishId: COLA }),
  margherita: dishConfiguration({
    dishId: MARGHERITA,
    extraIds: [CHEESE, OLIVES],
    removedIngredientIds: [BASIL],
  }),
  salami: dishConfiguration({ dishId: SALAMI, variantId: LARGE }),
};

/** The order: 2 cola, 1 Margherita with two extras, 3 large salami. */
async function shopWithOrder() {
  let menu: CartScenario = PIZZERIA;
  const seed = memoryCartSeed(PIZZERIA);
  const memory = createMemoryBackend({
    ...seed,
    cart: {
      vouchers: seed.cart?.vouchers ?? [],
      menuNow: () => memoryCartSeed(menu).catalog,
    },
  });
  const session = testSession();
  const ordered = await memory.cart.addLines(testSession(), [
    { configuration: configured.cola, quantity: 2 },
    { configuration: configured.margherita, quantity: 1 },
    { configuration: configured.salami, quantity: 3 },
  ]);
  const order = {
    id: "order-1",
    number: "10042",
    lines: ordered.lines.map((line) => ({ ...line })),
  } as unknown as Order & { lines: OrderLine[] };
  const calls: string[] = [];
  const backend: Backend = {
    ...memory,
    customer: { ...memory.customer, getCustomer: async () => null },
    orders: {
      ...memory.orders,
      getOrder: async (_, orderId) => {
        if (orderId !== order.id) throw new DomainError("not_found", "No.");
        return order;
      },
    },
    cart: {
      ...memory.cart,
      addLines: async (...args) => {
        calls.push("addLines");
        return memory.cart.addLines(...args);
      },
    },
  };
  return {
    memory,
    backend,
    session,
    order,
    calls,
    change(id: string, changed: Partial<CartScenarioDish> | null) {
      menu = {
        ...menu,
        dishes: menu.dishes.flatMap((dish) =>
          dish.id !== id ? [dish] : changed ? [{ ...dish, ...changed }] : [],
        ),
      };
    },
  };
}

const press = (
  backend: Backend,
  session: BackendSession,
  attemptId = "attempt-0001",
) => ({
  backend,
  session,
  visitorKey: "visitor-1",
  orderId: "order-1",
  attemptId,
});

const quantities = (cart: {
  lines: readonly { name: string; quantity: number }[];
}) => cart.lines.map(({ name, quantity }) => [name, quantity]);

const outcomes = (
  lines: readonly { name: string; added: number; problem: string | null }[],
) => lines.map(({ name, added, problem }) => [name, added, problem]);

const ALL = [
  ["Cola 0,33 l", 2],
  ["Pizza Margherita", 1],
  ["Pizza Salami", 3],
];

const unanswered = () => new DomainError("backend_unavailable", "No answer.");

describe("order again", () => {
  it("puts every dish into the cart as it was ordered, in one write", async () => {
    const { backend, session, order, calls } = await shopWithOrder();
    const answer = await createOrderAgain().again(press(backend, session));
    expect(answer.orderNumber).toBe("10042");
    expect(
      answer.cart.lines.map(({ configuration, quantity, unitPrice }) => ({
        configuration,
        quantity,
        unitPrice,
      })),
    ).toEqual(
      order.lines.map(({ configuration, quantity, unitPrice }) => ({
        configuration,
        quantity,
        unitPrice,
      })),
    );
    expect(outcomes(answer.lines)).toEqual([
      ["Cola 0,33 l", 2, null],
      ["Pizza Margherita", 1, null],
      ["Pizza Salami", 3, null],
    ]);
    expect(answer.lines.every(({ price }) => price === null)).toBe(true);
    expect(calls).toEqual(["addLines"]);
  });

  it("keeps what is in the cart and raises the same dish", async () => {
    const { backend, session } = await shopWithOrder();
    await backend.cart.addLine(session, configured.cola, 1);
    const plain = dishConfiguration({ dishId: MARGHERITA });
    await backend.cart.addLine(session, plain, 1);
    const { cart, lines } = await createOrderAgain().again(
      press(backend, session),
    );
    expect(quantities(cart)).toEqual([
      ["Cola 0,33 l", 3],
      ["Pizza Margherita", 1],
      ["Pizza Margherita", 1],
      ["Pizza Salami", 3],
    ]);
    expect(lines[0]).toMatchObject({ added: 2, problem: null });
  });

  it("says what a dish costs now and did then", async () => {
    const { backend, session, change } = await shopWithOrder();
    change(COLA, { price: 3.5 });
    const { cart, lines } = await createOrderAgain().again(
      press(backend, session),
    );
    expect(cart.lines[0]!.unitPrice).toEqual(euro(3.5));
    expect(lines.map(({ price }) => price)).toEqual([
      { before: euro(3), now: euro(3.5) },
      null,
      null,
    ]);
  });

  it.each([
    ["gone", null, "dish_gone"],
    ["sold out", { available: false }, "dish_sold_out"],
  ] as const)(
    "leaves out a dish that is %s and names it",
    async (_, changed, problem) => {
      const { backend, session, change } = await shopWithOrder();
      change(COLA, changed);
      const { cart, lines } = await createOrderAgain().again(
        press(backend, session),
      );
      expect(quantities(cart)).toEqual(ALL.slice(1));
      expect(outcomes(lines)[0]).toEqual(["Cola 0,33 l", 0, problem]);
    },
  );

  it("leaves out a dish whose extra, size or ingredient is gone", async () => {
    const { backend, session, change } = await shopWithOrder();
    const dish = PIZZERIA.dishes.find(({ id }) => id === MARGHERITA)!;
    change(SALAMI, { variants: [] });
    change(MARGHERITA, {
      extras: dish.extras.filter(({ id }) => id !== OLIVES),
    });
    const shop = createOrderAgain();
    const first = await shop.again(press(backend, session));
    expect(quantities(first.cart)).toEqual([["Cola 0,33 l", 2]]);
    expect(first.lines.slice(1)).toMatchObject([
      { added: 0, problem: "extra_gone", subject: "Oliven", dishNumber: "21" },
      { added: 0, problem: "variant_gone", dishNumber: "22" },
    ]);

    // without basil: nobody can say any more that it is left out
    change(MARGHERITA, {
      extras: dish.extras,
      ingredients: dish.ingredients.filter(({ id }) => id !== BASIL),
    });
    const second = await shop.again(press(backend, session, "attempt-0002"));
    expect(second.lines[1]).toMatchObject({
      added: 0,
      problem: "ingredient_gone",
      subject: "Basilikum",
    });
  });

  it("adds as many as there are, and as fit into one line", async () => {
    const { backend, session, change } = await shopWithOrder();
    change(COLA, { maxQuantity: 1 });
    await backend.cart.addLine(session, configured.salami, 98);
    const shop = createOrderAgain();
    const first = await shop.again(press(backend, session));
    expect(outcomes(first.lines)).toEqual([
      ["Cola 0,33 l", 1, "quantity_limited"],
      ["Pizza Margherita", 1, null],
      ["Pizza Salami", 2, "quantity_limited"],
    ]);
    const second = await shop.again(press(backend, session, "attempt-0002"));
    expect(outcomes(second.lines)[2]).toEqual([
      "Pizza Salami",
      0,
      "quantity_limited",
    ]);
  });

  it("adds nothing when nothing can be ordered any more, and says so", async () => {
    const { backend, session, change, calls } = await shopWithOrder();
    for (const id of [COLA, MARGHERITA, SALAMI]) change(id, null);
    const { cart, lines } = await createOrderAgain().again(
      press(backend, session),
    );
    expect(cart.lines).toEqual([]);
    expect(lines.every(({ problem }) => problem === "dish_gone")).toBe(true);
    expect(calls).toEqual([]);
  });

  it("repeats a bounded number of different dishes and names the others", async () => {
    const { backend, session, order } = await shopWithOrder();
    order.lines = Array.from({ length: MAX_REORDER_LINES + 2 }, (_, index) => ({
      ...order.lines[0]!,
      id: `line-${index}`,
      quantity: index < MAX_REORDER_LINES ? 1 : 7,
    }));
    const asked = vi.spyOn(backend.cart, "checkReorder");
    const { cart, lines } = await createOrderAgain().again(
      press(backend, session),
    );
    expect(asked.mock.calls[0]![0]).toHaveLength(MAX_REORDER_LINES);
    expect(quantities(cart)).toEqual([["Cola 0,33 l", MAX_REORDER_LINES]]);
    expect(lines.slice(-2).map(({ problem }) => problem)).toEqual([
      "too_many_lines",
      "too_many_lines",
    ]);
  });

  it("refuses an order without a dish, another's order and an ended session", async () => {
    const { backend, session, order } = await shopWithOrder();
    const shop = createOrderAgain();
    const foreign = { ...press(backend, session), orderId: "order-2" };
    await expect(shop.again(foreign)).rejects.toMatchObject({
      code: "unauthenticated",
    });
    backend.customer.getCustomer = async () => ({ id: "c" }) as never;
    await expect(shop.again(foreign)).rejects.toMatchObject({
      code: "not_found",
    });
    order.lines = [];
    await expect(shop.again(press(backend, session))).rejects.toMatchObject({
      code: "invalid_value",
    });
  });

  it("adds nothing while the menu cannot be asked, or takes too long", async () => {
    const { backend, session, calls } = await shopWithOrder();
    const check = backend.cart.checkReorder;
    const shop = createOrderAgain({ checkMs: 20 });
    let isTold = false;
    backend.cart.checkReorder = (_, signal) => {
      signal!.addEventListener("abort", () => (isTold = true));
      return new Promise(() => {});
    };
    await expect(shop.again(press(backend, session))).rejects.toMatchObject({
      code: "backend_unavailable",
    });
    expect(calls).toEqual([]);
    expect(isTold).toBe(true);
    backend.cart.checkReorder = check;
    const { cart } = await shop.again(press(backend, session));
    expect(quantities(cart)).toEqual(ALL);
  });

  it("leaves no timer behind once the menu has answered", async () => {
    vi.useFakeTimers();
    try {
      const { backend, session } = await shopWithOrder();
      await createOrderAgain().again(press(backend, session));
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("tells of each line of the order when two are the same dish", async () => {
    const { backend, session, order } = await shopWithOrder();
    const [cola] = order.lines;
    order.lines = [cola!, { ...cola!, id: "line-2", quantity: 3 }];
    const { cart, lines } = await createOrderAgain().again(
      press(backend, session),
    );
    expect(quantities(cart)).toEqual([["Cola 0,33 l", 5]]);
    expect(lines.map(({ added, problem }) => [added, problem])).toEqual([
      [2, null],
      [3, null],
    ]);
  });

  it("names no new price for a dish it did not add", async () => {
    const { memory, backend, session, change } = await shopWithOrder();
    change(COLA, { price: 3.5, maxQuantity: 2 });
    await memory.cart.addLine(session, configured.cola, 2);
    const { lines } = await createOrderAgain().again(press(backend, session));
    expect(lines[0]).toMatchObject({
      added: 0,
      problem: "quantity_limited",
      price: null,
    });
  });
});

describe("order again, once for one press", () => {
  it("fills the cart up to the order when an attempt is repeated", async () => {
    const { backend, session, calls } = await shopWithOrder();
    const shop = createOrderAgain();
    const first = await shop.again(press(backend, session));
    const same = await shop.again(press(backend, session));
    expect(same).toEqual(first);
    expect(calls).toEqual(["addLines"]);
    // the browser never heard it: the guest takes a dish out, presses again
    await backend.cart.removeLine(session, first.cart.lines[0]!.id);
    const { cart, lines } = await shop.again(press(backend, session));
    expect(quantities(cart).sort()).toEqual(ALL);
    expect(lines[0]).toMatchObject({ added: 2, problem: null });
  });

  it("says who asks may read the order before it answers a known attempt", async () => {
    const { backend, session } = await shopWithOrder();
    const shop = createOrderAgain();
    await shop.again(press(backend, session));
    backend.orders.getOrder = async () => {
      throw new DomainError("not_found", "No.");
    };
    await expect(shop.again(press(backend, session))).rejects.toMatchObject({
      code: "unauthenticated",
    });
  });

  it("adds them anew when the cart was ordered since", async () => {
    const { memory, backend, session } = await shopWithOrder();
    const shop = createOrderAgain();
    const { addLines } = backend.cart;
    const empty = async () => {
      for (const { id } of (await backend.cart.getCart(session)).lines) {
        await backend.cart.removeLine(session, id);
      }
    };
    await shop.again(press(backend, session));
    await empty();
    // the same id: the browser never got the first answer
    const { cart } = await shop.again(press(backend, session));
    expect(quantities(cart)).toEqual(ALL);

    // the same with a write that got no answer, on a cart with a cola
    await empty();
    await backend.cart.addLine(session, configured.cola, 1);
    let land = async () => {};
    backend.cart.addLines = async (...args) => {
      land = async () => void (await memory.cart.addLines(...args));
      throw unanswered();
    };
    const lost = press(backend, session, "attempt-0002");
    await expect(shop.again(lost)).rejects.toThrow();
    await land();
    await empty();
    backend.cart.addLines = addLines;
    const later = await shop.again(lost);
    expect(quantities(later.cart)).toEqual(ALL);
    expect(later.lines.every(({ problem }) => problem === null)).toBe(true);
  });

  it("adds them again for another press", async () => {
    const { backend, session } = await shopWithOrder();
    const shop = createOrderAgain();
    await shop.again(press(backend, session));
    const { cart } = await shop.again(press(backend, session, "attempt-0002"));
    expect(quantities(cart)).toEqual(ALL.map(([name, n]) => [name, 2 * +n!]));
  });

  it("forgets an attempt after its time", async () => {
    vi.useFakeTimers();
    try {
      const { backend, session, calls } = await shopWithOrder();
      const shop = createOrderAgain({ ttlMs: 1000 });
      await shop.again(press(backend, session));
      vi.advanceTimersByTime(1000);
      await shop.again(press(backend, session));
      expect(calls).toHaveLength(1);
      // counted from the last press, not from the first
      vi.advanceTimersByTime(1000);
      await shop.again(press(backend, session));
      expect(calls).toHaveLength(1);
      vi.advanceTimersByTime(1001);
      await shop.again(press(backend, session));
      expect(calls).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a few attempts of a visitor, never at the cost of another's", async () => {
    const { backend, session, calls } = await shopWithOrder();
    const shop = createOrderAgain({ maxVisitors: 2, attemptsPerVisitor: 2 });
    const other = { ...press(backend, testSession()), visitorKey: "visitor-2" };
    await shop.again(other);
    for (let index = 0; index < 5; index++) {
      await shop.again(press(backend, session, `attempt-000${index}`));
    }
    expect(calls).toHaveLength(6);
    await shop.again(other);
    await shop.again(press(backend, session, "attempt-0004"));
    await shop.again(press(backend, session, "attempt-0003"));
    expect(calls).toHaveLength(6);
    // the first is forgotten: a press of its own
    await shop.again(press(backend, session, "attempt-0000"));
    expect(calls).toHaveLength(7);
  });

  it("forgets the attempt used longest ago first", async () => {
    const { backend, session, calls } = await shopWithOrder();
    const shop = createOrderAgain({ attemptsPerVisitor: 2 });
    for (const id of ["0001", "0002", "0001", "0003", "0001"]) {
      await shop.again(press(backend, session, `attempt-${id}`));
    }
    expect(calls).toHaveLength(3);
  });

  it("is another press for another order with the same id", async () => {
    const { backend, session, order, calls } = await shopWithOrder();
    const shop = createOrderAgain();
    await shop.again(press(backend, session));
    backend.orders.getOrder = async (_, id) => ({ ...order, id });
    await shop.again({ ...press(backend, session), orderId: "order-2" });
    expect(calls).toHaveLength(2);
  });

  it("does not ask who is there when the order cannot be read", async () => {
    const { backend, session } = await shopWithOrder();
    backend.orders.getOrder = async () => {
      throw unanswered();
    };
    // nobody is logged in here: an outage is no reason to log in again
    await expect(
      createOrderAgain().again(press(backend, session)),
    ).rejects.toMatchObject({ code: "backend_unavailable" });
  });

  it("is settled after a write the backend refused", async () => {
    const { backend, session } = await shopWithOrder();
    const shop = createOrderAgain();
    const { addLines } = backend.cart;
    backend.cart.addLines = async () => {
      throw new DomainError("invalid_value", "No.");
    };
    await expect(shop.again(press(backend, session))).rejects.toMatchObject({
      code: "invalid_value",
    });
    backend.cart.addLines = addLines;
    const { cart, isUnsettled } = await shop.again(press(backend, session));
    expect(quantities(cart)).toEqual(ALL);
    // nothing of it is still on its way
    expect(isUnsettled).toBe(false);
  });

  it("forgets the visitor who was here longest ago first", async () => {
    const { backend, calls } = await shopWithOrder();
    const shop = createOrderAgain({ maxVisitors: 2 });
    const visits = new Map(
      ["one", "two", "three"].map((visitorKey) => [
        visitorKey,
        { ...press(backend, testSession()), visitorKey },
      ]),
    );
    for (const visitorKey of ["one", "two", "one", "three", "one"]) {
      await shop.again(visits.get(visitorKey)!);
    }
    expect(calls).toHaveLength(3);
    // a press of its own again
    await shop.again(visits.get("two")!);
    expect(calls).toHaveLength(4);
  });

  it("finds a write that landed without an answer", async () => {
    const { memory, backend, session } = await shopWithOrder();
    backend.cart.addLines = async (...args) => {
      await memory.cart.addLines(...args);
      throw unanswered();
    };
    const { cart, lines } = await createOrderAgain().again(
      press(backend, session),
    );
    expect(quantities(cart)).toEqual(ALL);
    expect(lines.every(({ problem }) => problem === null)).toBe(true);
  });

  it("finds one that landed after the answer had failed", async () => {
    const { memory, backend, session } = await shopWithOrder();
    await backend.cart.addLine(session, configured.cola, 1);
    let land = async () => {};
    let writes = 0;
    backend.cart.addLines = async (...args) => {
      writes++;
      land = async () => void (await memory.cart.addLines(...args));
      throw unanswered();
    };
    const shop = createOrderAgain();
    await expect(shop.again(press(backend, session))).rejects.toMatchObject({
      code: "backend_unavailable",
    });
    await land();
    const { cart, lines } = await shop.again(press(backend, session));
    expect(writes).toBe(1);
    expect(quantities(cart)).toEqual([["Cola 0,33 l", 3], ...ALL.slice(1)]);
    expect(lines[0]).toMatchObject({ added: 2, problem: null });
  });

  it("takes back one that lands together with its repetition", async () => {
    const { memory, backend, session } = await shopWithOrder();
    await backend.cart.addLine(session, configured.cola, 1);
    let first: (() => Promise<unknown>) | undefined;
    backend.cart.addLines = async (...args) => {
      if (!first) {
        first = () => memory.cart.addLines(...args);
        throw unanswered();
      }
      await first();
      return memory.cart.addLines(...args);
    };
    const shop = createOrderAgain();
    await expect(shop.again(press(backend, session))).rejects.toThrow();
    const { cart } = await shop.again(press(backend, session));
    expect(quantities(cart)).toEqual([["Cola 0,33 l", 3], ...ALL.slice(1)]);
  });

  it("sends one again that never landed", async () => {
    const { backend, session } = await shopWithOrder();
    const { addLines } = backend.cart;
    backend.cart.addLines = async () => {
      throw unanswered();
    };
    const shop = createOrderAgain();
    await expect(shop.again(press(backend, session))).rejects.toThrow();
    backend.cart.addLines = addLines;
    const { cart } = await shop.again(press(backend, session));
    expect(quantities(cart)).toEqual(ALL);
  });

  it("takes out a dish that arrived without its extra", async () => {
    const { memory, backend, session } = await shopWithOrder();
    // an extra that sells out between the check and the write
    const without = (configuration: DishConfiguration) =>
      configuration.extraIds.length
        ? dishConfiguration({ ...configuration, extraIds: [CHEESE] })
        : configuration;
    backend.cart.addLines = (given, additions) =>
      memory.cart.addLines(
        given,
        additions.map((addition) => ({
          ...addition,
          configuration: without(addition.configuration),
        })),
      );
    // the guest's own Margherita stays
    const own = dishConfiguration({ dishId: MARGHERITA });
    await backend.cart.addLine(session, own, 1);
    const { cart, lines } = await createOrderAgain().again(
      press(backend, session),
    );
    expect(cart.lines.map(({ configuration }) => configuration)).toEqual([
      own,
      configured.cola,
      configured.salami,
    ]);
    expect(lines[1]).toMatchObject({ added: 0, problem: "unavailable" });
  });

  /** A backend whose writes get no answer; `land` lets them arrive. */
  function losing(memory: Backend, backend: Backend) {
    const { addLines } = backend.cart;
    const sent: (() => Promise<unknown>)[] = [];
    backend.cart.addLines = async (...args) => {
      sent.push(() => memory.cart.addLines(...args));
      throw unanswered();
    };
    return {
      land: async () => {
        for (const write of sent.splice(0)) await write();
      },
      answers: () => void (backend.cart.addLines = addLines),
    };
  }

  it("does not send one again that landed when the guest removed something else", async () => {
    const { memory, backend, session, calls } = await shopWithOrder();
    const own = dishConfiguration({ dishId: MARGHERITA });
    await backend.cart.addLine(session, own, 1);
    const shop = createOrderAgain();
    const line = losing(memory, backend);
    await expect(shop.again(press(backend, session))).rejects.toThrow();
    await line.land();
    line.answers();
    const { lines } = await backend.cart.getCart(session);
    await backend.cart.removeLine(session, lines[0]!.id);
    const answer = await shop.again(press(backend, session));
    expect(quantities(answer.cart)).toEqual(ALL);
    expect(answer.isUnsettled).toBe(false);
    expect(calls).toEqual([]);
  });

  it("keeps what came twice between two presses and says how much is there", async () => {
    const { memory, backend, session } = await shopWithOrder();
    const shop = createOrderAgain();
    const line = losing(memory, backend);
    await expect(shop.again(press(backend, session))).rejects.toThrow();
    await expect(shop.again(press(backend, session))).rejects.toThrow();
    await line.land();
    const { cart, lines } = await shop.again(press(backend, session));
    expect(quantities(cart)).toEqual(ALL.map(([name, n]) => [name, 2 * +n!]));
    expect(outcomes(lines)).toEqual(
      ALL.map(([name, n]) => [name, 2 * +n!, "more_in_cart"]),
    );
  });

  it("adds the others when the guest added one dish by hand", async () => {
    const { memory, backend, session } = await shopWithOrder();
    const shop = createOrderAgain();
    const line = losing(memory, backend);
    await expect(shop.again(press(backend, session))).rejects.toThrow();
    line.answers();
    await backend.cart.addLine(session, configured.cola, 1);
    const { cart, lines, isUnsettled } = await shop.again(
      press(backend, session),
    );
    expect(quantities(cart)).toEqual(ALL);
    expect(outcomes(lines)).toEqual(ALL.map((dish) => [...dish, null]));
    // the first request may still come through
    expect(isUnsettled).toBe(true);
  });

  it("names a dish that landed without its extra, and keeps the guest's own", async () => {
    const { memory, backend, session, change } = await shopWithOrder();
    const shop = createOrderAgain();
    const line = losing(memory, backend);
    await expect(shop.again(press(backend, session))).rejects.toThrow();
    line.answers();
    const reduced = dishConfiguration({
      dishId: MARGHERITA,
      extraIds: [CHEESE],
      removedIngredientIds: [BASIL],
    });
    await memory.cart.addLines(session, [
      { configuration: configured.cola, quantity: 2 },
      { configuration: reduced, quantity: 1 },
      { configuration: configured.salami, quantity: 3 },
    ]);
    const dish = PIZZERIA.dishes.find(({ id }) => id === MARGHERITA)!;
    change(MARGHERITA, {
      extras: dish.extras.map((extra) =>
        extra.id === OLIVES ? { ...extra, available: false } : extra,
      ),
    });
    const { cart, lines, isUnsettled } = await shop.again(
      press(backend, session),
    );
    expect(quantities(cart)).toEqual(ALL);
    expect(isUnsettled).toBe(false);
    expect(lines[1]).toMatchObject({
      added: 0,
      problem: "extra_sold_out",
      subject: "Oliven",
      changed: [
        {
          name: "Pizza Margherita",
          extras: [{ name: "Extra Käse" }],
          removedIngredients: ["Basilikum"],
          quantity: 1,
        },
      ],
    });
  });

  it.each([
    ["the cart does not answer", {}],
    ["it would take too long", { takeBackMs: -1 }],
  ])("says so when it could not take a dish back: %s", async (_, options) => {
    const { memory, backend, session } = await shopWithOrder();
    backend.cart.addLines = (given, additions) =>
      memory.cart.addLines(given, [
        ...additions.filter(
          ({ configuration }) => configuration.dishId !== MARGHERITA,
        ),
        {
          configuration: dishConfiguration({
            ...configured.margherita,
            extraIds: [CHEESE],
          }),
          quantity: 1,
        },
      ]);
    backend.cart.changeQuantity = async () => {
      if ("takeBackMs" in options) throw new Error("Not asked any more.");
      throw unanswered();
    };
    const { lines, isUnsettled } = await createOrderAgain(options).again(
      press(backend, session),
    );
    expect(lines[1]).toMatchObject({
      added: 0,
      problem: "unavailable",
      changed: [{ quantity: 1 }],
    });
    expect(isUnsettled).toBe(true);
  });

  it("takes the guest's own late request for no sign of its write", async () => {
    const { memory, backend, session, order } = await shopWithOrder();
    order.lines = order.lines.slice(0, 1);
    const shop = createOrderAgain();
    const { addLines } = backend.cart;
    let land = async () => {};
    backend.cart.addLines = async (...args) => {
      // a dish from the menu, sent before the press
      await memory.cart.addLine(session, configured.salami, 1);
      land = async () => void (await memory.cart.addLines(...args));
      throw unanswered();
    };
    await expect(shop.again(press(backend, session))).rejects.toMatchObject({
      code: "backend_unavailable",
    });
    await land();
    backend.cart.addLines = addLines;
    const { cart, lines, isUnsettled } = await shop.again(
      press(backend, session),
    );
    expect(quantities(cart)).toEqual([
      ["Pizza Salami", 1],
      ["Cola 0,33 l", 2],
    ]);
    expect(outcomes(lines)).toEqual([["Cola 0,33 l", 2, null]]);
    expect(isUnsettled).toBe(false);
  });

  it("tells a few lost writes apart, and warns for good beyond them", async () => {
    const { memory, backend, session, order } = await shopWithOrder();
    order.lines = [{ ...order.lines[0]!, quantity: 60 }];
    const shop = createOrderAgain();
    const line = losing(memory, backend);
    // each press sends another number of colas
    for (let index = 0; index < 24; index++) {
      await expect(shop.again(press(backend, session))).rejects.toThrow();
      await memory.cart.addLine(session, configured.cola, 1);
    }
    line.answers();
    const first = await shop.again(press(backend, session));
    expect(outcomes(first.lines)).toEqual([["Cola 0,33 l", 60, null]]);
    expect(first.isUnsettled).toBe(true);
    // some nobody knows of any more land after all: more than all together,
    // so that every combination would be tried
    for (let index = 0; index < 20; index++) {
      await memory.cart.addLine(session, configured.cola, 100);
    }
    const started = performance.now();
    const second = await shop.again(press(backend, session));
    expect(performance.now() - started).toBeLessThan(500);
    expect(outcomes(second.lines)).toEqual([
      ["Cola 0,33 l", 2060, "more_in_cart"],
    ]);
    expect(second.isUnsettled).toBe(true);
  });

  it("keeps warning of a write it has forgotten when all others have landed", async () => {
    const { memory, backend, session } = await shopWithOrder();
    const shop = createOrderAgain();
    const line = losing(memory, backend);
    for (let index = 0; index <= MAX_OPEN_WRITES; index++) {
      await expect(shop.again(press(backend, session))).rejects.toThrow();
    }
    // all but one: equal writes, so none that is still known stays open
    for (let index = 0; index < MAX_OPEN_WRITES; index++) {
      await memory.cart.addLines(session, [
        { configuration: configured.cola, quantity: 2 },
        { configuration: configured.margherita, quantity: 1 },
        { configuration: configured.salami, quantity: 3 },
      ]);
    }
    line.answers();
    const { cart, lines, isUnsettled } = await shop.again(
      press(backend, session),
    );
    expect(quantities(cart)).toEqual(
      ALL.map(([name, n]) => [name, MAX_OPEN_WRITES * +n!]),
    );
    expect(lines.every(({ problem }) => problem === "more_in_cart")).toBe(true);
    // the ninth may still come through
    expect(isUnsettled).toBe(true);
  });

  it("keeps a dish without its extra when the write that may have brought it got no answer", async () => {
    const { memory, backend, session } = await shopWithOrder();
    // without the olives: the write's, or the guest's own late request
    const reduced = dishConfiguration({
      ...configured.margherita,
      extraIds: [CHEESE],
    });
    backend.cart.addLines = async (given, additions) => {
      await memory.cart.addLines(
        given,
        additions.map((addition) =>
          addition.configuration.dishId === MARGHERITA
            ? { ...addition, configuration: reduced }
            : addition,
        ),
      );
      throw unanswered();
    };
    const { cart, lines } = await createOrderAgain().again(
      press(backend, session),
    );
    expect(cart.lines.map(({ configuration }) => configuration)).toEqual([
      configured.cola,
      reduced,
      configured.salami,
    ]);
    expect(lines[1]).toMatchObject({
      added: 0,
      problem: "unavailable",
      changed: [{ quantity: 1, extras: [{ name: "Extra Käse" }] }],
    });
  });

  it("names another form of a dish once, however many lines it has", async () => {
    const { memory, backend, session, order } = await shopWithOrder();
    const [, margherita] = order.lines;
    order.lines = [margherita!, { ...margherita!, id: "line-2" }];
    const plain = dishConfiguration({
      ...configured.margherita,
      extraIds: [CHEESE],
    });
    await memory.cart.addLine(session, plain, 1);
    const shop = createOrderAgain();
    const line = losing(memory, backend);
    await expect(shop.again(press(backend, session))).rejects.toThrow();
    line.answers();
    await memory.cart.addLine(session, plain, 2);
    // Shopware keeps the guest's own line and the reduced one apart
    const split = (cart: Cart): Cart => ({
      ...cart,
      lines: cart.lines.flatMap((entry) =>
        entry.configuration.extraIds.length === 1
          ? [
              { ...entry, id: "own", quantity: 1 },
              { ...entry, quantity: entry.quantity - 1 },
            ]
          : [entry],
      ),
    });
    const { getCart, addLines } = backend.cart;
    backend.cart.getCart = async (...args) => split(await getCart(...args));
    backend.cart.addLines = async (...args) => split(await addLines(...args));
    const { lines } = await shop.again(press(backend, session));
    expect(
      lines.flatMap(({ changed }) => changed.map(({ quantity }) => quantity)),
    ).toEqual([2]);
  });
});

describe("an order that was stored without one of its extras", () => {
  it("leaves the dish out and names it as it was ordered", async () => {
    const { backend, session, order } = await shopWithOrder();
    const [cola, margherita] = order.lines;
    order.lines = [
      cola!,
      {
        ...margherita!,
        configuration: dishConfiguration({
          ...configured.margherita,
          extraIds: [OLIVES],
        }),
        extras: margherita!.extras.slice(1),
        orderedAs: "Pizza Margherita +Extra Käse +Oliven -Basilikum",
      },
    ];
    const { cart, lines } = await createOrderAgain().again(
      press(backend, session),
    );
    expect(quantities(cart)).toEqual([["Cola 0,33 l", 2]]);
    expect(lines[1]).toMatchObject({
      orderedAs: "Pizza Margherita +Extra Käse +Oliven -Basilikum",
      added: 0,
      problem: "extras_unknown",
      dishNumber: "21",
    });
  });
});

/** How long the server works on it while Shopware uses up every deadline. */
describe("how long the browser waits", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(["late", "never"] as const)(
    "is longer than the server works when answers come %s",
    async (answers) => {
      const fake = fakeShopwareOrdering(RESTAURANT);
      let slow = false;
      async function answered<T>(request: () => Promise<T>, ms = 10_000) {
        if (!slow) return request();
        await new Promise((resolve) => setTimeout(resolve, ms - 1));
        if (answers === "late") return request();
        throw Object.assign(new Error("No answer."), { name: "TimeoutError" });
      }
      const visitorApi: VisitorStoreApi = {
        send: (request) =>
          answered(() => fake.visitorApi.send(request), request.timeoutMs),
      };
      const backend = createShopwareBackend({
        storeApi: {
          get: <T>(path: string) => answered(() => fake.storeApi.get<T>(path)),
          post: <T>(
            path: string,
            ...rest: [Record<string, unknown>, object?]
          ) => answered(() => fake.storeApi.post<T>(path, ...rest)),
        },
        visitorApi,
        countryId: GERMANY,
        storeUrl: STOREFRONT_URL,
        timeZone: "Europe/Berlin",
        log: () => {},
      });
      const session = testSession();
      await backend.cart.addLine(
        session,
        dishConfiguration({
          dishId: MARGHERITA,
          extraIds: [CHEESE],
          removedIngredientIds: [TOMATO],
        }),
        1,
      );
      await backend.checkout.registerGuest(session, GUEST, STOREFRONT_URL);
      const { id } = await backend.checkout.placeOrder(session, command());

      vi.useFakeTimers();
      vi.setSystemTime(Date.now() + 3_600_000);
      slow = true;
      const started = Date.now();
      let took = 0;
      const outcome = createOrderAgain()
        .again({ ...press(backend, session), orderId: id })
        .then(
          ({ lines }) => lines[0]!.added,
          (error: { code?: string }) => error.code,
        )
        .finally(() => (took = Date.now() - started));
      await vi.advanceTimersByTimeAsync(ORDER_AGAIN_LIMIT_MS * 2);
      await outcome;
      expect(took).toBeGreaterThan(0);
      // a look after a write without an answer, taking dishes back with the
      // last one's two requests, and room for a locked cart
      expect(took + 10_000 + TAKE_BACK_MS + 20_000).toBeLessThan(
        ORDER_AGAIN_LIMIT_MS - 20_000,
      );
    },
  );
});
