import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  mockNuxtImport,
  mountSuspended,
  registerEndpoint,
} from "@nuxt/test-utils/runtime";
import { getQuery, setResponseHeader, type H3Event } from "h3";
import { defineComponent, h } from "vue";
import { HOLIDAYS_KEY } from "~/composables/useHolidays";
import { useLiveShopData } from "~/composables/useLiveShopData";
import { OPENING_HOURS_KEY } from "~/composables/useOpeningHours";
import { loadShopData } from "~/composables/useShopData";
import { SHIPPING_METHODS_KEY } from "~/composables/useShippingMethods";
import { SHOP_CONFIG_KEY } from "~/composables/useShopConfig";
import { forgetShopTime, shopNow } from "~/utils/shopClock";

const { mockRefreshNuxtData, route } = vi.hoisted(() => ({
  mockRefreshNuxtData: vi.fn(),
  route: vi.fn(),
}));

mockNuxtImport("refreshNuxtData", () => mockRefreshNuxtData);

registerEndpoint("/api/shop/config", (event: H3Event) =>
  route(getQuery(event), event),
);

describe("restaurant operations through the BFF", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders from the server's cache, the browser asks for the live value", async () => {
    route.mockImplementation((query: Record<string, string>) => ({
      acceptsOrders: query.fresh === "1",
    }));

    expect(await loadShopData("/api/shop/config", false)).toEqual({
      acceptsOrders: false,
    });
    expect(await loadShopData("/api/shop/config", true)).toEqual({
      acceptsOrders: true,
    });
    expect(route).toHaveBeenNthCalledWith(1, {}, expect.anything());
    expect(route).toHaveBeenNthCalledWith(2, { fresh: "1" }, expect.anything());
  });

  it("retries the live value in the browser like the opening hours", async () => {
    route
      .mockImplementationOnce(() => {
        throw new Error("offline");
      })
      .mockReturnValue({ acceptsOrders: true });

    expect(await loadShopData("/api/shop/config", true, [0])).toEqual({
      acceptsOrders: true,
    });
    // once per attempt: no hidden retries of ofetch on top
    expect(route).toHaveBeenCalledTimes(2);
  });
});

describe("the shop's time (#682)", () => {
  const HOUR = 3_600_000;
  const answered = (event: H3Event, ahead: number) =>
    setResponseHeader(
      event,
      "date",
      new Date(Date.now() + ahead).toUTCString(),
    );
  // two reads of the clock: a millisecond between them rounds to -0
  const ahead = () =>
    Math.round((shopNow().getTime() - Date.now()) / HOUR) * HOUR + 0;

  beforeEach(() => forgetShopTime());
  afterEach(() => forgetShopTime());

  it("reads the same with a millisecond between two looks at it (#705)", () => {
    let now = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now++);
    try {
      expect(ahead()).toBe(0);
    } finally {
      clock.mockRestore();
    }
  });

  it("comes with a live answer, without a request of its own", async () => {
    route.mockReset().mockImplementation((_, event) => {
      answered(event, HOUR);
      return {};
    });
    await loadShopData("/api/shop/config", true);
    expect(ahead()).toBe(HOUR);
    expect(route).toHaveBeenCalledTimes(1);
  });

  it("never comes with an answer from the server's cache", async () => {
    route.mockReset().mockImplementation((_, event) => {
      answered(event, -HOUR);
      return {};
    });
    await loadShopData("/api/shop/config", false);
    expect(ahead()).toBe(0);
  });

  it("does not come with an error, and with the answer after it", async () => {
    route
      .mockReset()
      .mockImplementationOnce((_, event) => {
        answered(event, 5 * HOUR);
        throw new Error("offline");
      })
      .mockImplementation((_, event) => {
        expect(ahead()).toBe(0);
        answered(event, 2 * HOUR);
        return {};
      });
    await loadShopData("/api/shop/config", true, [0]);
    expect(ahead()).toBe(2 * HOUR);
  });
});

describe("useLiveShopData", () => {
  it("reloads the restaurant operations live after hydration", async () => {
    await mountSuspended(
      defineComponent({
        setup() {
          useLiveShopData();
          return () => h("div");
        },
      }),
    );

    // refreshNuxtData waits for the end of hydration; a refresh() during
    // hydration would return the server's (cached) payload
    expect(mockRefreshNuxtData).toHaveBeenCalledWith([
      SHOP_CONFIG_KEY,
      OPENING_HOURS_KEY,
      HOLIDAYS_KEY,
      SHIPPING_METHODS_KEY,
    ]);
  });
});
