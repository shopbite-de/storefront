import { describe, expect, it } from "vitest";
import { createSealer } from "../../../server/session/seal";
import {
  createSessionRegistry,
  createVisitorSession,
  type CookieJar,
  type SessionRegistry,
  type VisitorSession,
} from "../../../server/session/visitorSession";

/**
 * The storefront's own session (ADR 0001, step 4): the HttpOnly cookie
 * carries what a backend needs to recognise the visitor (Shopware: the
 * context token), one state per adapter, sealed with the shop's password.
 * No server-side storage: sessions survive restarts and deploys. A small
 * registry in the process orders the writes of a visitor and recognises a
 * request that carries an outdated cookie.
 */
const COOKIE = "shopbite-session";
const DAY = 86_400;
const PASSWORD = "p".repeat(40);

type Jar = CookieJar & {
  values: Map<string, string>;
  set: { name: string; value: string; maxAge: number }[];
  deleted: string[];
};

function jar(initial: Record<string, string> = {}): Jar {
  const values = new Map(Object.entries(initial));
  const set: Jar["set"] = [];
  const deleted: string[] = [];
  return {
    values,
    set,
    deleted,
    get: (name) => values.get(name),
    write: (name, value, maxAge) => {
      values.set(name, value);
      set.push({ name, value, maxAge });
    },
    remove: (name) => {
      values.delete(name);
      deleted.push(name);
    },
  };
}

function setup(
  options: { now?: () => number; registry?: SessionRegistry } = {},
) {
  const sealer = createSealer({ passwords: [PASSWORD], name: COOKIE });
  const registry =
    options.registry ?? createSessionRegistry({ maxEntries: 100 });
  const visit = (cookies: Jar = jar()): VisitorSession =>
    createVisitorSession({
      sealer,
      registry,
      cookies,
      cookieName: COOKIE,
      maxAgeSeconds: 30 * DAY,
      now: options.now,
    });
  return { sealer, registry, visit };
}

/** A browser: keeps the cookies the answers set, like a real one. */
function browser() {
  const cookies = new Map<string, string>();
  return {
    cookies,
    request: () => {
      const request = jar(Object.fromEntries(cookies));
      return Object.assign(request, {
        apply: () => {
          for (const { name, value } of request.set) cookies.set(name, value);
          for (const name of request.deleted) cookies.delete(name);
        },
      });
    },
  };
}

async function cookieWith(
  visit: (cookies?: Jar) => VisitorSession,
  state: string,
) {
  const cookies = jar();
  await visit(cookies).scope("shopware", { create: true }).write(state);
  return cookies.values.get(COOKIE)!;
}

describe("visitor session", () => {
  it("knows a session only by a cookie it can unseal", async () => {
    const { visit } = setup();
    const cookie = await cookieWith(visit, "token-1");
    expect(await visit(jar({ [COOKIE]: cookie })).id()).toMatch(/\S/);
    // malformed, or sealed with a password the shop dropped
    const other = createSealer({ passwords: ["o".repeat(40)], name: COOKIE });
    for (const value of [
      "v1.garbage",
      other.seal({ v: 1, sid: "x", ver: 1, t: Date.now(), s: { a: "b" } }),
    ]) {
      expect(await visit(jar({ [COOKIE]: value })).id()).toBeNull();
    }
    expect(await visit(jar()).id()).toBeNull();
  });

  it("has no state and sets no cookie for a first visit", async () => {
    const { visit } = setup();
    const cookies = jar();
    const session = visit(cookies).scope("shopware", { create: true });

    expect(await session.read()).toBeUndefined();
    expect(cookies.set).toEqual([]);
  });

  it("seals the first state into the cookie: small, and the token is not readable", async () => {
    const { visit } = setup();
    const cookies = jar();
    const session = visit(cookies).scope("shopware", { create: true });

    await session.write("ContextToken0123456789abcdefABCD");

    expect(cookies.set).toHaveLength(1);
    const [cookie] = cookies.set;
    expect(cookie!.name).toBe(COOKIE);
    expect(cookie!.maxAge).toBe(30 * DAY);
    expect(cookie!.value).toMatch(/^v1\./);
    expect(cookie!.value).not.toContain("ContextToken");
    expect(cookie!.value.length).toBeLessThan(400);
    expect(await session.read()).toBe("ContextToken0123456789abcdefABCD");
  });

  it("does not create a session on a read-only request", async () => {
    const { visit } = setup();
    const cookies = jar();
    await visit(cookies).scope("shopware", { create: false }).write("token-1");
    expect(cookies.set).toEqual([]);
  });

  it("finds the state again on the next request", async () => {
    const { visit } = setup();
    const value = await cookieWith(visit, "token-1");
    expect(
      await visit(jar({ [COOKIE]: value }))
        .scope("shopware", { create: false })
        .read(),
    ).toBe("token-1");
  });

  it("keeps the session over a restart: a new process reads the cookie", async () => {
    const { visit } = setup();
    const value = await cookieWith(visit, "token-1");

    const restarted = setup({
      registry: createSessionRegistry({ maxEntries: 100 }),
    });
    const cookies = jar({ [COOKIE]: value });
    const session = restarted
      .visit(cookies)
      .scope("shopware", { create: true });
    expect(await session.read()).toBe("token-1");
    await session.write("token-2");
    expect(
      await restarted
        .visit(jar({ [COOKIE]: cookies.values.get(COOKIE)! }))
        .scope("shopware", { create: false })
        .read(),
    ).toBe("token-2");
  });

  it("keeps one state per adapter", async () => {
    const { visit } = setup();
    const value = await cookieWith(visit, "token-1");
    const cookies = jar({ [COOKIE]: value });
    await visit(cookies).scope("memory", { create: true }).write("cart-7");

    const next = visit(jar({ [COOKIE]: cookies.values.get(COOKIE)! }));
    expect(await next.scope("shopware", { create: false }).read()).toBe(
      "token-1",
    );
    expect(await next.scope("memory", { create: false }).read()).toBe("cart-7");
  });

  it("seals a new value when the backend replaces its state (session fixation)", async () => {
    const { visit } = setup();
    const value = await cookieWith(visit, "token-1");
    const cookies = jar({ [COOKIE]: value });
    const session = visit(cookies).scope("shopware", { create: false });
    await session.read();

    await session.write("token-2");

    expect(cookies.set).toHaveLength(1);
    expect(cookies.set[0]!.value).not.toBe(value);
    expect(await session.read()).toBe("token-2");
  });

  it("writing the same state again sets no cookie", async () => {
    const { visit } = setup();
    const value = await cookieWith(visit, "token-1");
    const cookies = jar({ [COOKIE]: value });
    await visit(cookies).scope("shopware", { create: false }).write("token-1");
    expect(cookies.set).toEqual([]);
  });

  it("never lets a parallel request with the old cookie overwrite a rotated state", async () => {
    const { visit } = setup();
    const value = await cookieWith(visit, "token-1");
    const aCookies = jar({ [COOKIE]: value });
    const bCookies = jar({ [COOKIE]: value });
    const a = visit(aCookies);
    const b = visit(bCookies);
    expect(await a.scope("shopware", { create: false }).read()).toBe("token-1");
    expect(await b.scope("shopware", { create: true }).read()).toBe("token-1");

    // A logs in (new token); B's answer carries another token later
    await a.scope("shopware", { create: false }).write("token-login");
    await b.scope("shopware", { create: true }).write("token-stale");

    expect(aCookies.set).toHaveLength(1);
    expect(bCookies.set).toEqual([]);
    expect(await b.isStale()).toBe(true);
    expect(await a.isStale()).toBe(false);
  });

  it("lets a browser that kept an older cookie go on after a short while", async () => {
    // A daily extension of the old version answered after the write that
    // sealed a newer one: the browser keeps the older cookie for good.
    let now = Date.parse("2026-12-17T17:00:00Z");
    const { visit } = setup({ now: () => now });
    const value = await cookieWith(visit, "token-1");
    await visit(jar({ [COOKIE]: value }))
      .scope("shopware", { create: false })
      .write("token-2");

    // right after: a parallel request, its writes are dropped (409)
    now += 1000;
    const soon = visit(jar({ [COOKIE]: value }));
    expect(await soon.isStale()).toBe(true);

    // later the newer cookie has evidently not arrived: the old one is
    // taken up again under a newer version, its writes land
    now += 15_000;
    // a read never takes it up (a server render's cookie never reaches
    // the browser): its writes stay dropped
    const readCookies = jar({ [COOKIE]: value });
    const read = visit(readCookies);
    expect(await read.scope("shopware", { create: false }).read()).toBe(
      "token-1",
    );
    await read.scope("shopware", { create: false }).write("token-x");
    expect(readCookies.set).toEqual([]);

    const laterCookies = jar({ [COOKIE]: value });
    const later = visit(laterCookies);
    expect(await later.isStale()).toBe(false);
    expect(await later.scope("shopware", { create: true }).read()).toBe(
      "token-1",
    );
    await later.scope("shopware", { create: true }).write("token-3");
    const next = laterCookies.set.at(-1)!.value;

    const after = visit(jar({ [COOKIE]: next }));
    expect(await after.isStale()).toBe(false);
    expect(await after.scope("shopware", { create: true }).read()).toBe(
      "token-3",
    );
    // and the cookie it moved away from is the outdated one now
    now += 1000;
    expect(await visit(jar({ [COOKIE]: value })).isStale()).toBe(true);
  });

  it("serialises the writes of one visitor in `exclusive`; the later one sees it is stale", async () => {
    const { visit } = setup();
    const value = await cookieWith(visit, "token-1");
    const order: string[] = [];
    const first = visit(jar({ [COOKIE]: value }));
    const second = visit(jar({ [COOKIE]: value }));

    await Promise.all([
      first.exclusive(async () => {
        order.push("first:start");
        await new Promise((resolve) => setTimeout(resolve, 20));
        await first.scope("shopware", { create: true }).write("token-2");
        order.push("first:end");
      }),
      second.exclusive(async () => {
        order.push(`second:stale=${await second.isStale()}`);
      }),
    ]);

    expect(order).toEqual(["first:start", "first:end", "second:stale=true"]);
  });

  it("never mixes the states of two visitors under concurrency", async () => {
    const { visit } = setup();
    const alice = browser();
    const bob = browser();
    const ra = alice.request();
    const rb = bob.request();
    await Promise.all([
      visit(ra).scope("shopware", { create: true }).write("alice-token"),
      visit(rb).scope("shopware", { create: true }).write("bob-token"),
    ]);
    ra.apply();
    rb.apply();

    const reads = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        visit((i % 2 ? alice : bob).request())
          .scope("shopware", { create: false })
          .read(),
      ),
    );
    expect(reads).toEqual(
      Array.from({ length: 20 }, (_, i) =>
        i % 2 ? "alice-token" : "bob-token",
      ),
    );
  });

  it("treats an expired, foreign or malformed cookie as a new visitor", async () => {
    let now = Date.parse("2026-11-21T12:00:00Z");
    const { visit } = setup({ now: () => now });
    const value = await cookieWith(visit, "token-1");

    now += 31 * DAY * 1000;
    expect(
      await visit(jar({ [COOKIE]: value }))
        .scope("shopware", { create: true })
        .read(),
    ).toBeUndefined();

    const foreign = createSealer({
      passwords: ["x".repeat(40)],
      name: COOKIE,
    }).seal({ v: 1, sid: "s", ver: 1, t: now, s: { shopware: "planted" } });
    for (const cookie of [foreign, "../../etc", "v1.a.b.c"]) {
      expect(
        await visit(jar({ [COOKIE]: cookie }))
          .scope("shopware", { create: false })
          .read(),
      ).toBeUndefined();
    }
  });

  it("sets no cookie on a read that asks not to extend the session", async () => {
    const start = Date.now();
    const { sealer, registry, visit } = setup();
    const value = await cookieWith(visit, "token-1");
    const at = (cookies: Jar) =>
      createVisitorSession({
        sealer,
        registry,
        cookies,
        cookieName: COOKIE,
        maxAgeSeconds: 30 * DAY,
        now: () => start + 2 * DAY * 1000,
      });
    const quiet = jar({ [COOKIE]: value });
    const read = at(quiet).scope("shopware", { create: false, extend: false });
    expect(await read.read()).toBe("token-1");
    expect(quiet.set).toEqual([]);
    // any other request of the visitor still extends it
    const page = jar({ [COOKIE]: value });
    await at(page).scope("shopware", { create: false }).read();
    expect(page.set).toHaveLength(1);
  });

  // the order page asks again while a login in another tab changes the state
  it.each([
    [false, "token-2"],
    [true, "token-1"],
  ])(
    "a slow read (extend: %s) leaves the browser with %s",
    async (extend, kept) => {
      const start = Date.now();
      const { sealer, registry, visit } = setup();
      const old = await cookieWith(visit, "token-1");
      const at = (cookies: Jar) =>
        createVisitorSession({
          sealer,
          registry,
          cookies,
          cookieName: COOKIE,
          maxAgeSeconds: 30 * DAY,
          now: () => start + 2 * DAY * 1000,
        }).scope("shopware", { create: true, extend });
      const [slow, login] = [jar({ [COOKIE]: old }), jar({ [COOKIE]: old })];
      await at(slow).read();
      await at(login).write("token-2");
      // the answers arrive: the login's first, the read's last
      const arrived = [...login.set, ...slow.set].at(-1)!.value;
      expect(await at(jar({ [COOKIE]: arrived })).read()).toBe(kept);
    },
  );

  it("re-seals a cookie of a previous password with the current one (rotation)", async () => {
    const old = createSealer({ passwords: ["o".repeat(40)], name: COOKIE });
    const registry = createSessionRegistry({ maxEntries: 100 });
    const sealer = createSealer({
      passwords: [PASSWORD, "o".repeat(40)],
      name: COOKIE,
    });
    const cookies = jar({
      [COOKIE]: old.seal({
        v: 1,
        sid: "sid-1",
        ver: 3,
        t: Date.now(),
        s: { shopware: "token-1" },
      }),
    });
    const session = createVisitorSession({
      sealer,
      registry,
      cookies,
      cookieName: COOKIE,
      maxAgeSeconds: 30 * DAY,
    }).scope("shopware", { create: false });

    expect(await session.read()).toBe("token-1");
    expect(cookies.set).toHaveLength(1);
    expect(sealer.isCurrent(cookies.set[0]!.value)).toBe(true);
    expect(old.unseal(cookies.set[0]!.value)).toBeNull();
  });

  it("refuses a seal from the future or with an absurd version", async () => {
    const { sealer, visit } = setup();
    const now = Date.now();
    for (const payload of [
      { v: 1, sid: "s", ver: 1, t: now + 3_600_000, s: { shopware: "a" } },
      { v: 1, sid: "s", ver: 0, t: now, s: { shopware: "a" } },
      { v: 1, sid: "s", ver: 1e12, t: now, s: { shopware: "a" } },
      { v: 1, sid: "", ver: 1, t: now, s: { shopware: "a" } },
    ]) {
      expect(
        await visit(jar({ [COOKIE]: sealer.seal(payload) }))
          .scope("shopware", { create: false })
          .read(),
      ).toBeUndefined();
    }
  });

  it("extends the session of a returning visitor, at most once a day", async () => {
    let now = Date.parse("2026-11-21T12:00:00Z");
    const { visit } = setup({ now: () => now });
    const value = await cookieWith(visit, "token-1");

    now += 2 * 3600 * 1000;
    const soon = jar({ [COOKIE]: value });
    const early = visit(soon);
    await early.scope("shopware", { create: false }).read();
    expect(soon.set).toEqual([]);
    expect(early.takeVisit()).toBe(false);

    now += 2 * DAY * 1000;
    const later = jar({ [COOKIE]: value });
    const back = visit(later);
    await back.scope("shopware", { create: false }).read();
    expect(later.set).toHaveLength(1);
    // a page may extend the session and leave the visit to what it loads
    const beside = visit(jar({ [COOKIE]: value }));
    await beside.scope("shopware", { create: false }).read();
    expect(beside.takeVisit()).toBe(true);
    expect(back.takeVisit()).toBe(false);
    now += 29 * DAY * 1000;
    expect(
      await visit(jar({ [COOKIE]: later.set[0]!.value }))
        .scope("shopware", { create: false })
        .read(),
    ).toBe("token-1");
  });

  it("forgets the state and the cookie when the adapter writes undefined", async () => {
    const { visit } = setup();
    const value = await cookieWith(visit, "token-1");
    const cookies = jar({ [COOKIE]: value });
    const session = visit(cookies).scope("shopware", { create: false });
    await session.write(undefined);
    expect(await session.read()).toBeUndefined();
    expect(cookies.deleted).toContain(COOKIE);
  });

  // a guest's proof of an order (#700) must not outlive the logout in a copy
  // of the cookie
  describe("a state that was forgotten", () => {
    const NAME = "shopware.guest-orders";

    async function withProof(now: () => number = Date.now) {
      const context = setup({ now });
      const cookies = jar();
      const session = context.visit(cookies);
      await session.scope("shopware", { create: true }).write("token-1");
      await session.scope(NAME, { create: false }).write("proof");
      const copy = cookies.values.get(COOKIE)!;
      const logout = context.visit(jar({ [COOKIE]: copy }));
      await logout.scope("shopware", { create: true }).write("token-2");
      await logout.scope(NAME, { create: false }).write(undefined);
      return { ...context, copy };
    }
    const read = (session: VisitorSession, name = NAME) =>
      session.scope(name, { create: false }).read();

    it("is gone from an older copy of the cookie, the others stay", async () => {
      const { visit, copy } = await withProof();
      expect(await read(visit(jar({ [COOKIE]: copy })))).toBeUndefined();
      expect(await read(visit(jar({ [COOKIE]: copy })), "shopware")).toBe(
        "token-1",
      );
    });

    it("does not come back when the copy is taken up again", async () => {
      let now = Date.parse("2026-12-17T17:00:00Z");
      const { visit, copy } = await withProof(() => now);
      now += 15_000;
      const cookies = jar({ [COOKIE]: copy });
      const write = visit(cookies);
      expect(await write.isStale()).toBe(false);
      expect(await read(write)).toBeUndefined();
      const next = visit(jar({ [COOKIE]: cookies.values.get(COOKIE)! }));
      expect(await read(next)).toBeUndefined();
      // a guest who orders afterwards has a proof again
      await next.scope(NAME, { create: false }).write("another");
      expect(await read(next)).toBe("another");
    });

    it("may be read from a copy after a restart: no server-side storage", async () => {
      const { copy } = await withProof();
      expect(await read(setup().visit(jar({ [COOKIE]: copy })))).toBe("proof");
    });
  });

  it("takes over the context token cookie of the old layer once", async () => {
    const { visit } = setup();
    const cookies = jar({
      "sw-context-token": "LegacyToken1234567890abcdefABCDEF",
    });
    const visitor = visit(cookies);

    await visitor.migrateLegacyCookie("sw-context-token", "shopware");

    expect(cookies.deleted).toContain("sw-context-token");
    expect(cookies.values.get(COOKIE)).toMatch(/^v1\./);
    expect(await visitor.scope("shopware", { create: false }).read()).toBe(
      "LegacyToken1234567890abcdefABCDEF",
    );
  });

  it("keeps an existing session over a context token cookie left behind", async () => {
    const { visit } = setup();
    const value = await cookieWith(visit, "token-1");
    const cookies = jar({
      [COOKIE]: value,
      "sw-context-token": "Leftover12345678",
    });
    const visitor = visit(cookies);

    await visitor.migrateLegacyCookie("sw-context-token", "shopware");

    expect(cookies.deleted).toContain("sw-context-token");
    expect(cookies.values.get(COOKIE)).toBe(value);
    expect(await visitor.scope("shopware", { create: false }).read()).toBe(
      "token-1",
    );
  });

  it("drops a malformed context token cookie without a session", async () => {
    const { visit } = setup();
    const cookies = jar({ "sw-context-token": "<script>" });
    await visit(cookies).migrateLegacyCookie("sw-context-token", "shopware");
    expect(cookies.deleted).toContain("sw-context-token");
    expect(cookies.set).toEqual([]);
  });

  it("bounds the registry: a forgotten session still reads, it is just not ordered", async () => {
    const registry = createSessionRegistry({ maxEntries: 2 });
    const { visit } = setup({ registry });
    const values = [];
    for (let i = 0; i < 4; i++) {
      values.push(await cookieWith(visit, `token-${i}`));
    }
    expect(registry.size()).toBe(2);
    for (const [i, value] of values.entries()) {
      const visitor = visit(jar({ [COOKIE]: value }));
      expect(await visitor.scope("shopware", { create: false }).read()).toBe(
        `token-${i}`,
      );
      expect(await visitor.isStale()).toBe(false);
    }
  });
});
