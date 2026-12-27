import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createShopwareBackend,
  type StoreApi,
} from "../../../server/adapters/shopware";
import { isOutageBreakerBypassed } from "../../../server/utils/outageBreaker";

/**
 * What the search asks Shopware to know the menu's product groups (#666):
 * seldom, never at the cost of the search. The rule itself is in the
 * contract suite.
 */
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const section = (id: string, fields: object = {}) => ({
  id,
  type: "page",
  productAssignmentType: "product",
  ...fields,
});
const DYNAMIC = { productAssignmentType: "product_stream" };

function shop(menu: unknown[]) {
  const state = {
    navigation: async (_id: string): Promise<unknown> => menu,
    group: async (id: string): Promise<unknown> => ({
      streamId: `group-${id}`,
    }),
  };
  const post = vi.fn(async (path: string, _body: Record<string, unknown>) => {
    if (path === "/search") return { elements: [], total: 0 };
    // optional requests: they must not open the breaker
    expect(isOutageBreakerBypassed()).toBe(true);
    const id = path.split("/").pop()!;
    return path.startsWith("/navigation/")
      ? state.navigation(id)
      : state.group(id);
  });
  const log = vi.fn();
  const { catalog } = createShopwareBackend({
    storeApi: {
      get: (async () => ({})) as StoreApi["get"],
      post: post as StoreApi["post"],
    },
    storeUrl: "",
    timeZone: "Europe/Berlin",
    menuCategoryId: "root",
    log,
  });
  const asked = (prefix: string) =>
    post.mock.calls.filter(([path]) => path.startsWith(prefix));
  return {
    state,
    log,
    lookups: () => [
      asked("/navigation/").length,
      asked("/product-listing/").length,
    ],
    /** The filter the search was sent with. */
    search: async () => {
      const result = await catalog.searchDishes("pizza");
      const [, body] = asked("/search").at(-1)!;
      return {
        filter: JSON.stringify(body.filter),
        isProvisional: result.isProvisional,
      };
    },
  };
}

const fails = async () => {
  throw Object.assign(new Error("broken"), { statusCode: 500 });
};

describe("the product groups of the menu", () => {
  it("are asked for once a minute, of the dynamic sections only", async () => {
    const { search, lookups } = shop([
      section("pizza", { children: [section("today", DYNAMIC)] }),
      section("link", { type: "link", ...DYNAMIC }),
    ]);
    const { filter, isProvisional } = await search();
    expect(filter).toContain(
      '{"type":"equalsAny","field":"streamIds","value":"group-today"}',
    );
    expect(isProvisional).toBeUndefined();
    await search();
    expect(lookups()).toEqual([1, 1]);
    vi.advanceTimersByTime(60_000);
    await search();
    expect(lookups()).toEqual([2, 2]);
  });

  it("cost a menu without dynamic sections the navigation only", async () => {
    const { search, lookups } = shop([section("pizza")]);
    const { filter } = await search();
    expect(filter).toContain("categoriesRo.id");
    expect(filter).not.toContain("streamIds");
    expect(lookups()).toEqual([1, 0]);
  });

  it.each(["navigation", "group"] as const)(
    "leave nothing out when the %s fails, and are asked for again after 30 s",
    async (part) => {
      const { search, state, lookups, log } = shop([section("today", DYNAMIC)]);
      const usual = state[part];
      state[part] = fails;
      expect(await search()).toEqual({
        filter: undefined,
        isProvisional: true,
      });
      expect(log).toHaveBeenCalledOnce();
      state[part] = usual;
      expect((await search()).isProvisional).toBe(true);
      expect(lookups()[0]).toBe(1);
      vi.advanceTimersByTime(30_000);
      expect((await search()).filter).toContain("group-today");
    },
  );

  it.each([400, 404])(
    "are those of the other sections when Shopware refuses one with %i",
    async (statusCode) => {
      const { search, state, log } = shop([
        section("broken", DYNAMIC),
        section("today", DYNAMIC),
      ]);
      const usual = state.group;
      state.group = async (id) => {
        if (id !== "broken") return usual(id);
        throw Object.assign(new Error("refused"), { statusCode });
      };
      const { filter, isProvisional } = await search();
      expect(filter).toContain('"value":"group-today"');
      expect(isProvisional).toBeUndefined();
      expect(log).not.toHaveBeenCalled();
    },
  );

  it("stay the last known ones when a later request fails", async () => {
    const { search, state } = shop([section("today", DYNAMIC)]);
    const before = await search();
    state.navigation = fails;
    vi.advanceTimersByTime(60_000);
    expect(await search()).toEqual(before);
  });

  it("hold searches for a second at most, all of them together", async () => {
    const { search, state, lookups } = shop([section("today", DYNAMIC)]);
    let answer = () => {};
    state.group = () =>
      new Promise((resolve) => {
        answer = () => resolve({ streamId: "late" });
      });
    const first = search();
    await vi.advanceTimersByTimeAsync(999);
    expect(lookups()).toEqual([1, 1]);
    let isDone = false;
    void first.then(() => (isDone = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(isDone).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect((await first).isProvisional).toBe(true);
    // the next one does not wait again
    const second = search();
    await vi.advanceTimersByTimeAsync(0);
    expect((await second).isProvisional).toBe(true);
    expect(lookups()).toEqual([1, 1]);
    // a late answer serves the searches after it
    answer();
    await vi.advanceTimersByTimeAsync(0);
    expect((await search()).filter).toContain("late");
    expect(lookups()).toEqual([1, 1]);
  });
});
