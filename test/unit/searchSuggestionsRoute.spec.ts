import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubNitro } from "./nitroStubs";

/**
 * GET /api/search/suggestions (#659): one attempt, and suggestions without
 * an answer leave the outage breaker closed.
 */
const SECTION = "f0baf5b689c0511e949d43168822ecba";
const TIRAMISU = { name: "Tiramisu", sectionIds: [SECTION] };
const timeout = () =>
  Object.assign(new Error("<no response> aborted due to timeout"), {
    cause: Object.assign(new Error("timeout"), { name: "TimeoutError" }),
  });

beforeEach(() => {
  vi.resetModules();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

async function route(
  fetch: (url: string, options: object) => Promise<unknown>,
  searchFallbackCategoryId = SECTION,
) {
  stubNitro({
    useRuntimeConfig: () => ({
      public: { shopBite: { searchFallbackCategoryId } },
    }),
    $fetch: fetch,
  });
  const loaded = await import("../../server/api/search/suggestions.get");
  return loaded.default as unknown as () => Promise<unknown>;
}

describe("/api/search/suggestions", () => {
  it("answers the dishes of the section, asked for once", async () => {
    const fetch = vi.fn(async () => ({ dishes: [TIRAMISU] }));
    const suggest = await route(fetch);

    expect(await suggest()).toEqual([TIRAMISU]);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(`/api/listing/${SECTION}`, {
      retry: 0,
    });
  });

  it("leaves out products without a section, which a product group may list", async () => {
    const extra = { name: "Extra Salami", sectionIds: [] };
    const suggest = await route(async () => ({ dishes: [extra, TIRAMISU] }));

    expect(await suggest()).toEqual([TIRAMISU]);
  });

  it("answers none without the setting", async () => {
    const fetch = vi.fn();
    const suggest = await route(fetch, "");

    expect(await suggest()).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps the shop's other requests going when they never come", async () => {
    const { guardedRequest } = await import("../../server/utils/outageBreaker");
    const suggest = await route(() =>
      guardedRequest(() => Promise.reject(timeout())),
    );

    for (let i = 0; i < 3; i++) {
      await expect(suggest()).rejects.toMatchObject({ statusCode: 503 });
    }
    await expect(guardedRequest(async () => "dishes")).resolves.toBe("dishes");
  });
});
