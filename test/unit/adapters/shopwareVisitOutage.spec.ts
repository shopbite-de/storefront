import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BackendSession } from "../../../server/ports";

/**
 * Taking note of a visit is nobody's request: a Shopware too slow for it
 * must not shut the shop for everybody (`server/utils/outageBreaker.ts`).
 */
type Options = {
  method: string;
  timeout: number;
  headers: Record<string, string>;
};

const timedOut = () =>
  Object.assign(new Error("timeout"), { name: "TimeoutError" });

/** What Shopware needs for `/context` and for the rest, in ms. */
let needs = { context: 0, rest: 0 };
let asked: string[] = [];

beforeEach(() => {
  vi.resetModules();
  asked = [];
  needs = { context: 0, rest: 0 };
  const raw = async (url: string, options: Options) => {
    const path = url.replace("http://shopware", "");
    asked.push(`${options.method} ${path}`);
    const ms = path === "/context" ? needs.context : needs.rest;
    if (ms > options.timeout) throw timedOut();
    return {
      _data: { customer: { email: "guest@example.com" } },
      headers: new Headers({
        "sw-context-token": options.headers["sw-context-token"]!,
      }),
    };
  };
  vi.stubGlobal("$fetch", Object.assign(vi.fn(), { raw }));
});
afterEach(() => vi.unstubAllGlobals());

async function shop() {
  const { createShopwareTransport } =
    await import("../../../server/adapters/shopware/transport");
  const { noteVisit, sendForVisitor } =
    await import("../../../server/adapters/shopware/visitor");
  const { visitorApi } = createShopwareTransport({
    endpoint: "http://shopware",
    accessToken: "key",
  } as never);
  const session = (token: string) =>
    ({
      read: async () => token,
      write: async () => {},
    }) as never as BackendSession;
  return {
    visit: (token: string) =>
      noteVisit(visitorApi, session(token)).catch(() => {}),
    order: () =>
      sendForVisitor(visitorApi, session("other"), {
        method: "GET",
        path: "/checkout/cart",
      }),
  };
}

describe("a slow Shopware when visitors come back", () => {
  it.each([
    ["4 s: the visits are noted", 4_000],
    ["no answer at all", Infinity],
  ])("%s, and everybody else is served", async (_, context) => {
    const { visit, order } = await shop();
    needs.context = context;
    await Promise.all(["a", "b", "c"].map(visit));
    await expect(order()).resolves.toBeDefined();
    expect(asked.filter((r) => r === "PATCH /context")).toHaveLength(
      context === 4_000 ? 3 : 0,
    );
  });

  it("asks nothing while Shopware is known to be down", async () => {
    const { visit, order } = await shop();
    needs.rest = Infinity;
    await Promise.allSettled([order(), order()]);
    asked = [];
    await visit("a");
    expect(asked).toEqual([]);
  });
});
