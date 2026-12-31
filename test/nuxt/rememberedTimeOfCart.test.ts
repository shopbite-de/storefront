import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerEndpoint } from "@nuxt/test-utils/runtime";
import { createError, type H3Event } from "h3";
import type { Cart, CartAnswer } from "../../shared/domain";
import { cart, cartLine } from "../support/cart";

/**
 * The time remembered for the tab belongs to the cart it was chosen for
 * (#716): it never goes into a later order. "Kept": the guest still orders
 * that cart. The same for a typed time, an opening chosen and a later day.
 *
 * | event                         | what the tab hears of the cart    | time    |
 * | ----------------------------- | --------------------------------- | ------- |
 * | outcome unknown, landed       | empty                             | dropped |
 * | ... and the tab never heard   | only what was just added          | dropped |
 * | outcome unknown, not landed   | its dishes                        | kept    |
 * | ... and a dish is added       | its dishes and that one           | kept    |
 * | second tab placed it          | empty                             | dropped |
 * | ... and the tab never heard   | only what was just added, or what | dropped |
 * |                               | was ordered again                 |         |
 * | cart emptied by the guest     | empty: they start anew            | dropped |
 * | one of two dishes removed     | the other one                     | kept    |
 * | cart cannot be loaded         | an error                          | kept    |
 * | cart still loading            | nothing                           | kept    |
 * | late empty answer             | the dishes of the write; the empty | kept   |
 * |                               | answer asked for before is not    |         |
 * |                               | taken                             |         |
 * | the shop sells no more of it  | the same dish, as often as before | kept    |
 *
 * An order that is confirmed: `CheckoutTimeOver.test.ts`. Not covered: a
 * second tab that orders and fills the new cart itself. This tab cannot tell
 * that one from the cart it knew.
 */
const { server } = vi.hoisted(() => ({
  server: {
    read: (): unknown => undefined,
    write: (): unknown => undefined,
  },
}));
registerEndpoint("/api/cart", () => server.read());
registerEndpoint("/api/cart/lines", {
  method: "POST",
  handler: () => server.write(),
});
registerEndpoint("/api/cart/lines/line-1", {
  method: "DELETE",
  handler: (_event: H3Event) => server.write(),
});

const KEY = "shopbite-wished-time";
const OPENING = Date.UTC(2026, 10, 19) / 60_000 + 660;
const KINDS = {
  "typed time": { opening: OPENING, time: "13:00", isFilledIn: false },
  "opening chosen": { opening: OPENING, time: "17:30", isFilledIn: true },
  "later day": {
    opening: OPENING + 1440,
    time: "18:30",
    isFilledIn: false,
    isLaterDay: true,
  },
};

const pizza = (quantity = 1) => cartLine({ quantity });
const pasta = cartLine({
  id: "line-2",
  configuration: { ...cartLine().configuration, dishId: "d41" },
});
/** `revision` as the server gives it: a write of any tab has a new one. */
const answer = (
  lines: Cart["lines"],
  revision: string,
  follows = revision,
): CartAnswer => ({ ...cart({ lines }), revision, follows });

const add = (dishId: string, quantity = 1) =>
  useCartMutations().addLine({
    dishId,
    variantId: null,
    extraIds: [],
    removedIngredientIds: [],
    quantity,
  });
const load = () => useCartData().refresh();

describe("the remembered time and its cart (#716)", () => {
  beforeEach(async () => {
    localStorage.clear();
    vi.spyOn(console, "error").mockImplementation(() => {});
    // the page has shown the cart of the time
    server.read = () => answer([pizza()], "p:1");
    await load();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  type Row = [event: string, isKept: boolean, run: () => Promise<unknown>];
  const ROWS: Row[] = [
    [
      "outcome unknown, landed",
      false,
      () => {
        server.read = () => answer([], "p:2");
        return load();
      },
    ],
    [
      "outcome unknown, landed after the cart was read, then the same dish added",
      false,
      async () => {
        await load();
        server.write = () => answer([pizza()], "p:4", "p:3");
        await add("d21");
      },
    ],
    ["outcome unknown, not landed", true, load],
    [
      "outcome unknown, not landed, then another dish added",
      true,
      async () => {
        await load();
        server.write = () => answer([pizza(), pasta], "p:4", "p:3");
        await add("d41");
      },
    ],
    [
      "outcome unknown, not landed, then the same dish added",
      true,
      async () => {
        server.write = () => answer([pizza(2)], "p:4", "p:3");
        await add("d21");
      },
    ],
    [
      "second tab placed it",
      false,
      () => {
        server.read = () => answer([], "p:9");
        return load();
      },
    ],
    [
      "second tab placed it, this one adds two of another dish",
      false,
      async () => {
        server.write = () => answer([{ ...pasta, quantity: 2 }], "p:9", "p:8");
        await add("d41", 2);
      },
    ],
    [
      "second tab placed it, this one orders an earlier order again",
      false,
      async () => {
        useCartData().setCart(answer([pizza(), pasta], "p:9", "p:8"), {
          reordered: ["d21", "d41"],
        });
      },
    ],
    [
      "an earlier order again on top of the cart",
      true,
      async () => {
        useCartData().setCart(answer([pizza(2), pasta], "p:2", "p:1"), {
          reordered: ["d21", "d41"],
        });
      },
    ],
    [
      "cart emptied by the guest",
      false,
      async () => {
        server.write = () => answer([], "p:2", "p:1");
        await useCartMutations().removeLine("line-1");
      },
    ],
    [
      "one of two dishes removed",
      true,
      async () => {
        server.write = () => answer([pasta], "p:2", "p:1");
        await useCartMutations().removeLine("line-1");
      },
    ],
    [
      "cart cannot be loaded",
      true,
      async () => {
        server.read = () => {
          throw createError({ statusCode: 503 });
        };
        await expect(load()).rejects.toThrow();
      },
    ],
    [
      "late empty answer",
      true,
      async () => {
        let tell: ((late: CartAnswer) => void) | undefined;
        server.read = () => new Promise<CartAnswer>((done) => (tell = done));
        const late = load();
        await vi.waitFor(() => expect(tell).toBeDefined());
        server.write = () => answer([pizza(), pasta], "p:2", "p:1");
        await add("d41");
        tell!(answer([], "p:0"));
        await late;
        expect(useCartData().count.value).toBe(2);
      },
    ],
    [
      "the shop sells no more of the dish than the cart holds",
      true,
      async () => {
        server.write = () => answer([pizza()], "p:2", "p:1");
        await add("d21");
      },
    ],
  ];

  it.each(
    ROWS.flatMap(([event, isKept, run]) =>
      Object.keys(KINDS).map(
        (kind) =>
          [
            kind as keyof typeof KINDS,
            event,
            isKept ? "kept" : "dropped",
            run,
          ] as const,
      ),
    ),
  )("%s: %s: %s", async (kind, _, expected, run) => {
    sessionStorage.setItem(KEY, JSON.stringify(KINDS[kind]));
    await run();
    expect(sessionStorage.getItem(KEY) === null ? "dropped" : "kept").toBe(
      expected,
    );
  });

  it("is kept while the first cart of a page is loading, or fails", async () => {
    useState("cart").value = null;
    sessionStorage.setItem(KEY, JSON.stringify(KINDS["typed time"]));
    let fail = () => {};
    const isDown = new Promise<void>((done) => (fail = done));
    server.read = async () => {
      await isDown;
      throw createError({ statusCode: 503 });
    };
    const first = load();
    expect(useCartData().isLoading.value).toBe(true);
    expect(useCartData().isEmpty.value).toBe(true);
    expect(sessionStorage).toHaveLength(1);
    fail();
    await expect(first).rejects.toThrow();
    expect(sessionStorage).toHaveLength(1);
  });
});
