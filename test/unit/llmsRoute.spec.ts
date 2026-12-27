import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryBackend, demoSeed } from "../../server/adapters/memory";
import type { ShopConfig } from "../../shared/domain";
import type { Backend } from "../../server/ports";
import { CACHE_TTL, stubNitro } from "./nitroStubs";

vi.mock("nuxt/server", () => ({
  defineEventHandler: (handler: unknown) => handler,
}));
vi.mock("@nuxt/content/server", () => ({
  queryCollection: () => {
    const query = {
      select: () => query,
      all: async () => [],
      first: async () => null,
    };
    return query;
  },
}));

const site = {
  name: "Esempio",
  address: {
    street: "Umgebungsweg 1",
    postalCode: 11111,
    city: "Umgebungsstadt",
    country: "DE",
  },
  telephone: "0111 111111",
  googleBusinessProfileUrl: "",
};
const admin = {
  address: { street: "Musterstraße 1", postalCode: "12345", city: "Musterort" },
  telephone: "+49 123 456789",
  googleBusinessProfileUrl: "https://maps.example/admin",
};

/** `/llms.txt` of a shop whose backend answers `getConfig`. */
async function llmsTxt(
  getConfig: (config: ShopConfig) => ShopConfig = (config) => ({
    ...config,
    ...admin,
  }),
  memory = createMemoryBackend(),
) {
  const backend = {
    ...memory,
    shop: {
      ...memory.shop,
      getConfig: async () => getConfig(await memory.shop.getConfig()),
    },
  } as Backend;
  stubNitro({
    useBackend: () => backend,
    getSiteConfig: () => ({ url: "https://shop.example" }),
    getPathRobotConfig: () => ({ indexable: true }),
    useRuntimeConfig: () => ({
      shopBite: { timeZone: "Europe/Berlin" },
      public: { site, shopBite: { cacheTtl: CACHE_TTL } },
    }),
  });
  const { default: handler } = await import("../../server/routes/llms.txt");
  return (await (handler as unknown as (event: unknown) => Promise<string>)({
    res: { headers: new Headers() },
  })) as string;
}

describe("contact data in /llms.txt", () => {
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("are the Administration's", async () => {
    const text = await llmsTxt();
    expect(text).toContain("Musterstraße 1, 12345 Musterort\n");
    expect(text).toContain(": +49 123 456789\n");
    expect(text).toContain("Google: https://maps.example/admin\n");
    expect(text).not.toMatch(/Umgebung|0111/);
  });

  it.each([
    [
      "while the card in the Administration is empty",
      (config: ShopConfig) => ({
        ...config,
        telephone: null,
        address: null,
        googleBusinessProfileUrl: null,
      }),
    ],
    [
      "while the backend is down",
      () => {
        throw new Error("down");
      },
    ],
  ])("are the environment's %s", async (_, getConfig) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const text = await llmsTxt(getConfig);
    expect(text).toContain("Umgebungsweg 1, 11111 Umgebungsstadt\n");
    expect(text).toContain(": 0111 111111\n");
    expect(text).not.toMatch(/Musterort|Google:/);
  });
});

describe("the menu in /llms.txt", () => {
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("has a dish that a section lists only by a rule, under that section", async () => {
    const seed = demoSeed();
    const { catalog } = seed;
    const [pizza, pasta] = catalog.sections;
    const [first] = catalog.dishes;
    const added = (name: string, listedInIds: string[]) => ({
      ...first!,
      id: name,
      number: name,
      name,
      path: null,
      sectionIds: [],
      listedInIds,
    });
    const text = await llmsTxt(
      undefined,
      createMemoryBackend({
        ...seed,
        catalog: {
          ...catalog,
          dishes: [
            ...catalog.dishes,
            added("Tagesgericht", [pasta!.id]),
            added("Extra Soße", []),
          ],
        },
      }),
    );
    const [, ofPasta] = text.split(`### [${pasta!.name}](`);
    expect(ofPasta!.split("\n### ")[0]).toContain("- [Tagesgericht](");
    expect(text.split("[Tagesgericht](")).toHaveLength(2);
    expect(text).toContain(`### [${pizza!.name}](`);
    expect(text).not.toContain("Extra Soße");
  });
});
