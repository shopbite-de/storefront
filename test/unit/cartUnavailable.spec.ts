import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createShopwareBackend } from "../../server/adapters/shopware";
import type { Backend } from "../../server/ports";
import { answerDomain } from "../../server/utils/domainHttp";
import { invalidField } from "../../server/utils/checkoutRoutes";
import { COLA, MARGHERITA, PIZZERIA } from "../contract/cart.contract";
import { fakeShopwareCart, memoryCart } from "../contract/cartFixtures";
import { stubNitro } from "./nitroStubs";

/** What the menu says to a dish that is missing in the cart. */
beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllGlobals());

async function ask(backend: Backend, dish: unknown) {
  stubNitro({
    answerDomain,
    invalidField,
    useBackend: () => backend,
  });
  const { default: handler } =
    await import("../../server/api/cart/unavailable.get");
  return (handler as unknown as (event: unknown) => Promise<string[]>)({
    query: { dish },
  });
}

describe.each([
  ["memory", async () => memoryCart.create(PIZZERIA)],
  [
    "shopware",
    async () =>
      createShopwareBackend({
        ...fakeShopwareCart(PIZZERIA),
        storeUrl: "https://shop.example.com",
        timeZone: "Europe/Berlin",
        log: () => {},
      }),
  ],
] as const)("dishes that cannot be ordered now (%s)", (_name, create) => {
  it("names what the menu does not have", async () => {
    const backend = await create();
    expect(await ask(backend, [COLA, "no-such-dish"])).toEqual([
      "no-such-dish",
    ]);
    expect(await ask(backend, COLA)).toEqual([]);
    expect(await ask(backend, `${MARGHERITA}~no-such-variant`)).toHaveLength(1);
    expect(await ask(backend, undefined)).toEqual([]);
  });

  it.each([["../context"], ["a~b~c"], [Array(51).fill(COLA)]])(
    "refuses %s",
    async (dish) => {
      await expect(ask(await create(), dish)).rejects.toMatchObject({
        statusCode: 400,
      });
    },
  );
});
