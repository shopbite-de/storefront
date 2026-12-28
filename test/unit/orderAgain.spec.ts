import { afterEach, describe, expect, it, vi } from "vitest";
import { createMemoryBackend } from "../../server/adapters/memory";
import { createShopwareBackend } from "../../server/adapters/shopware";
import type { VisitorStoreApi } from "../../server/adapters/shopware/storeApi";
import type { Backend, BackendSession } from "../../server/ports";
import {
  createOrderAgain,
  MAX_REORDER_LINES,
} from "../../server/utils/orderAgain";
import {
  dishConfiguration,
  DomainError,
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
    backend.cart.checkReorder = () => new Promise(() => {});
    await expect(shop.again(press(backend, session))).rejects.toMatchObject({
      code: "backend_unavailable",
    });
    expect(calls).toEqual([]);
    backend.cart.checkReorder = check;
    const { cart } = await shop.again(press(backend, session));
    expect(quantities(cart)).toEqual(ALL);
  });
});

describe("order again, once for one press", () => {
  it("answers a repeated attempt with the cart as it is now", async () => {
    const { backend, session, calls } = await shopWithOrder();
    const shop = createOrderAgain();
    const first = await shop.again(press(backend, session));
    await backend.cart.removeLine(session, first.cart.lines[0]!.id);
    const again = await shop.again(press(backend, session));
    expect(again.lines).toEqual(first.lines);
    expect(quantities(again.cart)).toEqual(ALL.slice(1));
    expect(calls).toEqual(["addLines"]);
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

  it("forgets an attempt after its time, and the oldest beyond its room", async () => {
    vi.useFakeTimers();
    try {
      const { backend, session, calls } = await shopWithOrder();
      const shop = createOrderAgain({ maxAttempts: 1, ttlMs: 1000 });
      await shop.again(press(backend, session));
      vi.advanceTimersByTime(1001);
      await shop.again(press(backend, session));
      expect(calls).toHaveLength(2);
      await shop.again(press(backend, session, "attempt-0002"));
      await shop.again(press(backend, session));
      expect(calls).toHaveLength(4);
    } finally {
      vi.useRealTimers();
    }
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
      // room for a locked cart and for taking a dish back
      expect(took).toBeLessThan(ORDER_AGAIN_LIMIT_MS - 40_000);
    },
  );
});
