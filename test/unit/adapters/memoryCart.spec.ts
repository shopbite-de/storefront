import { describe, expect, it } from "vitest";
import type { BackendSession } from "../../../server/ports";
import { createMemoryBackend, demoSeed } from "../../../server/adapters/memory";

/** The memory cart follows the stock like Shopware's (#660). */
function setup() {
  const demo = demoSeed();
  const stock = new Map<string, number>();
  const { cart } = createMemoryBackend({
    ...demo,
    cart: { vouchers: [], stockOf: (id) => stock.get(id) },
  });
  let token: string | undefined;
  const session: BackendSession = {
    read: async () => token,
    write: async (next) => {
      token = next;
    },
  };
  const dish = demo.catalog.dishes.find(
    ({ extraGroups, variants }) => extraGroups.length && !variants.length,
  )!;
  const extra = dish.extraGroups[0]!.extras[0]!;
  const add = (extraIds: string[], quantity: number) =>
    cart.addLine(
      session,
      {
        dishId: dish.id,
        variantId: null,
        extraIds,
        removedIngredientIds: [],
      },
      quantity,
    );
  return { cart, session, stock, dish, extra, add };
}

const codes = (cart: { messages: readonly { code: string }[] }) =>
  cart.messages.map(({ code }) => code);

describe("a memory cart whose stock changes", () => {
  it("lowers the quantity to what is left and says so once", async () => {
    const { cart, session, stock, extra, add } = setup();
    await add([extra.id], 5);
    stock.set(extra.id, 3);
    const lowered = await cart.getCart(session);
    expect(lowered.lines[0]?.quantity).toBe(3);
    expect(codes(lowered)).toEqual(["quantity_adjusted"]);
    expect(codes(await cart.getCart(session))).toEqual([]);
  });

  it("takes a sold-out extra out of its dish, whose line stays", async () => {
    const { cart, session, stock, extra, add } = setup();
    const before = (await add([extra.id], 2)).lines[0]!;
    stock.set(extra.id, 0);
    const after = await cart.getCart(session);
    expect(after.lines[0]).toMatchObject({
      id: before.id,
      quantity: 2,
      extras: [],
    });
    expect(codes(after)).toEqual(["dish_unavailable"]);
  });

  it("takes a sold-out dish out and refuses to add it", async () => {
    const { cart, session, stock, dish, add } = setup();
    await add([], 1);
    stock.set(dish.id, 0);
    expect((await cart.getCart(session)).lines).toEqual([]);
    await expect(add([], 1)).rejects.toMatchObject({
      code: "dish_unavailable",
    });
  });
});
