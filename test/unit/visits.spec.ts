import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubNitro } from "./nitroStubs";

/**
 * A visit counts whichever request comes first (shopware#41): the backend is
 * told by the plugin that sees every request end, not by the routes. The
 * events are Nitro's: `request`, then `afterResponse`, or `error` when the
 * request failed (Nitro calls no `afterResponse` then).
 */
const DAY = 86_400_000;
const COOKIE = "shopbite-session";

type Event = {
  cookies: Map<string, string>;
  context: {
    shopbiteHasVisitorSession?: () => Promise<boolean>;
    [key: string]: unknown;
  };
  headers: Record<string, string>;
};
type Hook = (...args: never[]) => unknown;

let hooks: Map<string, Hook>;
const noteVisit = vi.fn<(session: { read(): Promise<unknown> }) => unknown>();

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"] });
  noteVisit.mockReset().mockResolvedValue(undefined);
  hooks = new Map();
  const session = await import("../../server/utils/visitorSession");
  stubNitro({
    ...session,
    defineNitroPlugin: (plugin: unknown) => plugin,
    useBackend: () => ({ name: "shopware", customer: { noteVisit } }),
    useRuntimeConfig: () => ({
      public: { storeUrl: "http://localhost:3000" },
      visitorSession: { maxAgeDays: 30, password: "p".repeat(40) },
    }),
    getCookie: (event: Event, name: string) => event.cookies.get(name),
    setCookie: (event: Event, name: string, value: string) =>
      event.cookies.set(name, value),
    deleteCookie: () => {},
    getRequestHeader: (event: Event, name: string) => event.headers[name],
  });
  const { default: plugin } =
    await import("../../server/plugins/visitor-session");
  (plugin as unknown as (app: unknown) => void)({
    hooks: { hook: (name: string, run: Hook) => hooks.set(name, run) },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const call = (name: string, ...args: unknown[]) =>
  hooks.get(name)?.(...(args as never[]));

function begin(cookie?: string): Event {
  const event: Event = {
    cookies: new Map(cookie ? [[COOKIE, cookie]] : []),
    context: {},
    headers: {},
  };
  call("request", event);
  return event;
}
/** A page Nuxt renders: all it asks is whether the visitor has a session. */
async function page(cookie?: string) {
  const event = begin(cookie);
  await event.context.shopbiteHasVisitorSession!();
  await call("afterResponse", event, {});
  return event.cookies.get(COOKIE);
}
/** The cookie of a visitor with a login. */
async function visitor() {
  const event = begin();
  const { backendSession } = await import("../../server/utils/visitorSession");
  const session = await backendSession(event as never, "shopware", {
    create: true,
  });
  await session.write("token");
  await call("afterResponse", event, {});
  return event.cookies.get(COOKIE)!;
}

describe("a visit", () => {
  it("that is a page only is told, with the visitor's token", async () => {
    const cookie = await visitor();
    await page(cookie);
    expect(noteVisit).not.toHaveBeenCalled();
    vi.setSystemTime(Date.now() + 5 * DAY);
    const next = await page(cookie);
    expect(next).not.toBe(cookie);
    expect(noteVisit).toHaveBeenCalledOnce();
    expect(await noteVisit.mock.calls[0]![0].read()).toBe("token");
    // the page's requests with the new cookie, and one with the old
    await page(next);
    await page(cookie);
    expect(noteVisit).toHaveBeenCalledOnce();
    vi.setSystemTime(Date.now() + 5 * DAY);
    await page(next);
    expect(noteVisit).toHaveBeenCalledTimes(2);
  });

  it("is told when its first request fails", async () => {
    const cookie = await visitor();
    vi.setSystemTime(Date.now() + 5 * DAY);
    const event = begin(cookie);
    await event.context.shopbiteHasVisitorSession!();
    await call("error", new Error("down"), { event });
    expect(noteVisit).toHaveBeenCalledOnce();
  });

  it("does not hold the answer, and a failure is only logged", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const cookie = await visitor();
    vi.setSystemTime(Date.now() + 5 * DAY);
    noteVisit.mockReturnValueOnce(new Promise(() => {}));
    const next = await page(cookie);
    vi.setSystemTime(Date.now() + 5 * DAY);
    noteVisit.mockRejectedValueOnce(new Error("down"));
    await page(next);
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    warn.mockRestore();
  });

  it("of somebody without a session is nobody's", async () => {
    await page();
    await page("not-ours");
    await call("afterResponse", begin(), {});
    await call("error", new Error("no event"), {});
    expect(noteVisit).not.toHaveBeenCalled();
  });
});
