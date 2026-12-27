import { describe, expect, it, vi } from "vitest";
import {
  createShopwareBackend,
  type StoreApi,
} from "../../../server/adapters/shopware";
import { isOutageBreakerBypassed } from "../../../server/utils/outageBreaker";

/**
 * What `listMenuDishes()` (for `/llms.txt`) asks Shopware, and what a
 * dynamic section contributes (#669). The rule itself is in the contract
 * suite.
 */
type Listed = { id: string; parentId?: string };
type Body = { filter?: unknown; page?: number; p?: number; limit: number };

const DYNAMIC = { productAssignmentType: "product_stream" };
const section = (id: string, fields: object = {}) => ({
  id,
  type: "page",
  productAssignmentType: "product",
  ...fields,
});
const product = (id: string, categoryIds: string[] = []) => ({
  id,
  productNumber: id,
  translated: { name: id },
  categoryIds,
});

function shop(options: {
  menu: unknown[];
  products: ReturnType<typeof product>[];
  /** What the dynamic sections list. */
  listings: Record<string, Listed[] | Error>;
}) {
  const state = { ...options, navigation: async () => options.menu };
  const running = { now: 0, most: 0 };
  const post = vi.fn(async (path: string, body: Body): Promise<unknown> => {
    const id = path.split("/").pop()!;
    if (path.startsWith("/navigation/")) return state.navigation();
    if (path.startsWith("/product-listing/")) {
      // optional requests: they must not open the breaker
      expect(isOutageBreakerBypassed()).toBe(true);
      const listed = state.listings[id];
      if (!listed) throw new Error(`${id} is not dynamic`);
      if (listed instanceof Error) throw listed;
      running.now++;
      running.most = Math.max(running.most, running.now);
      await new Promise((resolve) => setTimeout(resolve));
      running.now--;
      const from = ((body.p ?? 1) - 1) * body.limit;
      return {
        elements: listed.slice(from, from + body.limit),
        total: listed.length,
      };
    }
    // the products with a category, or those asked for by id
    const asked = JSON.stringify(body.filter).match(
      /"field":"id","value":"([^"]*)"/,
    )?.[1];
    const found = state.products.filter((entry) =>
      asked === undefined
        ? entry.categoryIds.length
        : asked.split("|").includes(entry.id),
    );
    const from = ((body.page ?? 1) - 1) * body.limit;
    return { elements: found.slice(from, from + body.limit) };
  });
  const log = vi.fn();
  const { catalog } = createShopwareBackend({
    storeApi: {
      get: (async () => ({})) as StoreApi["get"],
      post: post as unknown as StoreApi["post"],
    },
    storeUrl: "",
    timeZone: "Europe/Berlin",
    menuCategoryId: "root",
    log,
  });
  return {
    state,
    log,
    /** The most listings asked for at the same time. */
    busiest: () => running.most,
    requests: () => post.mock.calls.length,
    /** The dishes with the sections that show them. */
    shown: async () =>
      (await catalog.listMenuDishes()).map(
        ({ id, shownInIds }) => `${id}: ${shownInIds.join(", ")}`,
      ),
  };
}

const refused = (statusCode: number) =>
  Object.assign(new Error("refused"), { statusCode });
const silent = Object.assign(new Error("no answer"), { name: "TimeoutError" });

describe("the dishes of the menu's dynamic sections", () => {
  it("are those that their listings show, whatever is assigned by hand", async () => {
    const { shown } = shop({
      menu: [
        section("pizza", { children: [section("today", DYNAMIC)] }),
        section("lunch", DYNAMIC),
        section("link", { type: "link", ...DYNAMIC }),
      ],
      products: [
        product("margherita", ["pizza", "off-the-menu"]),
        // from the time when "today" listed by hand
        product("salami", ["pizza", "today"]),
        product("soup"),
        product("extra"),
      ],
      listings: {
        today: [{ id: "margherita" }, { id: "soup" }],
        lunch: [{ id: "soup" }],
      },
    });
    expect(await shown()).toEqual([
      "margherita: pizza, today",
      "salami: pizza",
      "soup: today, lunch",
    ]);
  });

  it("leave a dish they no longer list to the nearest section above that lists by hand", async () => {
    const { shown, log } = shop({
      menu: [
        section("pizza", {
          children: [
            section("specials", {
              ...DYNAMIC,
              children: [section("today", DYNAMIC), section("broken", DYNAMIC)],
            }),
          ],
        }),
        section("lunch", DYNAMIC),
      ],
      products: [
        product("salami", ["today"]),
        product("funghi", ["today", "specials"]),
        product("tonno", ["broken"]),
        // no page shows it
        product("soup", ["lunch"]),
      ],
      listings: {
        specials: [],
        today: [{ id: "funghi" }],
        broken: refused(400),
        lunch: [],
      },
    });
    expect(await shown()).toEqual([
      "salami: pizza",
      "funghi: pizza, today",
      "tonno: pizza",
      "soup: ",
    ]);
    expect(log).toHaveBeenCalledOnce();
  });

  it("are asked for a few sections at a time", async () => {
    const ids = Array.from({ length: 10 }, (_, n) => `section-${n}`);
    const { shown, busiest } = shop({
      menu: ids.map((id) => section(id, DYNAMIC)),
      products: [product("soup")],
      listings: Object.fromEntries(ids.map((id) => [id, [{ id: "soup" }]])),
    });
    expect(await shown()).toEqual([`soup: ${ids.join(", ")}`]);
    expect(busiest()).toBe(4);
  });

  it("are listed once as the dish when a section lists its variants", async () => {
    const { shown } = shop({
      menu: [section("today", DYNAMIC)],
      products: [product("soup")],
      listings: {
        today: [
          { id: "soup-small", parentId: "soup" },
          { id: "soup-large", parentId: "soup" },
        ],
      },
    });
    expect(await shown()).toEqual(["soup: today"]);
  });

  it.each([
    ["refuses with 400", refused(400)],
    ["breaks with 500", refused(500)],
    ["does not answer", silent],
  ])(
    "leave out only the section whose listing Shopware %s",
    async (_, error) => {
      const { shown, log } = shop({
        menu: [
          section("pizza"),
          section("broken", DYNAMIC),
          section("today", DYNAMIC),
        ],
        products: [product("margherita", ["pizza"]), product("soup")],
        listings: { broken: error, today: [{ id: "soup" }] },
      });
      expect(await shown()).toEqual(["margherita: pizza", "soup: today"]);
      expect(log).toHaveBeenCalledOnce();
    },
  );

  it("are left out when the navigation fails", async () => {
    const { shown, state, log } = shop({
      menu: [section("today", DYNAMIC)],
      products: [product("margherita", ["pizza"]), product("soup")],
      listings: { today: [{ id: "soup" }] },
    });
    state.navigation = async () => {
      throw refused(500);
    };
    expect(await shown()).toEqual(["margherita: pizza"]);
    expect(log).toHaveBeenCalledOnce();
  });

  it("cost requests by the hundred, not one per dish", async () => {
    const requestsFor = async (count: number) => {
      const soups = Array.from({ length: count }, (_, n) => `soup-${n}`);
      const { shown, requests } = shop({
        menu: [section("today", DYNAMIC), section("pizza")],
        products: [
          product("margherita", ["pizza"]),
          ...soups.map((id) => product(id)),
        ],
        listings: { today: soups.map((id) => ({ id })) },
      });
      expect(await shown()).toHaveLength(count + 1);
      return requests();
    };
    // navigation, menu, the section, its dishes
    expect(await requestsFor(1)).toBe(4);
    expect(await requestsFor(99)).toBe(4);
    // a second page of the section and of its dishes
    expect(await requestsFor(150)).toBe(6);
  });
});
