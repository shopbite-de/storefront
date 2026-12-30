import { describe, expect, it, vi } from "vitest";
import { createShopwareBackend } from "../../../server/adapters/shopware";
import type { VisitorStoreApi } from "../../../server/adapters/shopware/storeApi";
import type { Backend, BackendSession } from "../../../server/ports";
import { createSealer } from "../../../server/session/seal";
import {
  createSessionRegistry,
  createVisitorSession,
} from "../../../server/session/visitorSession";

/**
 * How long a guest stays logged in and keeps the cart (shopware#41): the
 * table of visits and events, for a Shopware that forgets a visitor after a
 * day (its default) and for one that does after 30. The fake keeps contexts
 * as Shopware 6.7.17.1 does, checked against a real one:
 *
 * - only a change moves a context's `updatedAt`, a read does not;
 * - an expired token is answered with a new one, but still acts as its
 *   customer; nothing of the new token is stored;
 * - a customer has one context: `PATCH /context` with an expired token moves
 *   it to the new token (not the cart), a login on another device joins it;
 * - logging out an expired token fails (a duplicate key, HTTP 500).
 */
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const EMAIL = "guest@example.com";
const PASSWORD = "password123";
const COOKIE = "shopbite-session";

type Context = { customer?: string; updatedAt: number; method: string };

const httpError = (status: number, code: string) =>
  Object.assign(new Error(code), {
    statusCode: status,
    data: { errors: [{ code }] },
  });

function shopware(lifetimeDays: number) {
  let now = Date.UTC(2026, 11, 30, 12);
  let password = PASSWORD;
  let isDeleted = false;
  let tokens = 0;
  const newToken = () => `token-${++tokens}`;
  const contexts = new Map<string, Context>();
  const carts = new Map<string, number>();
  const requests: string[] = [];
  const down = new Set<string>();
  /** A `PATCH /context` that Shopware has begun waits for it. */
  const slow: { patch?: Promise<void> } = {};

  const rowOf = (customer: string) =>
    [...contexts].find(([, context]) => context.customer === customer)?.[0];
  function move(from: string, to: string) {
    const context = contexts.get(from)!;
    contexts.delete(from);
    contexts.set(to, { ...context, updatedAt: now });
    // the cart goes with it
    carts.set(to, carts.get(from) ?? 0);
    carts.delete(from);
  }
  const revoke = () => {
    for (const context of contexts.values()) delete context.customer;
  };

  const visitorApi: VisitorStoreApi = {
    send: async <T>({
      method,
      path,
      body,
      contextToken,
    }: Parameters<VisitorStoreApi["send"]>[0]) => {
      const request = `${method} ${path}`;
      requests.push(request);
      if (down.has(request)) throw httpError(503, "DOWN");
      const stored = contextToken ? contexts.get(contextToken) : undefined;
      const isExpired = !!stored && now - stored.updatedAt > lifetimeDays * DAY;
      let token = isExpired || !contextToken ? newToken() : contextToken;
      // also of an expired one
      const customer = isDeleted ? undefined : stored?.customer;
      let data: unknown = {};
      const needsCustomer = () => {
        if (!customer) throw httpError(403, "CUSTOMER_NOT_LOGGED_IN");
      };

      if (request === "POST /account/login") {
        if (body!.password !== password) {
          throw httpError(401, "CHECKOUT__CUSTOMER_AUTH_BAD_CREDENTIALS");
        }
        const known = rowOf(EMAIL);
        const isKnownExpired =
          known && now - contexts.get(known)!.updatedAt > lifetimeDays * DAY;
        const before = carts.get(token) ?? 0;
        carts.delete(token);
        if (known && !isKnownExpired && known !== token) {
          contexts.delete(token);
          token = known;
        } else {
          const from = known ?? token;
          const kept = known && known !== token ? (carts.get(known) ?? 0) : 0;
          carts.delete(from);
          contexts.delete(from);
          token = newToken();
          carts.set(token, kept);
        }
        contexts.set(token, {
          method: "delivery",
          customer: EMAIL,
          updatedAt: now,
        });
        carts.set(token, (carts.get(token) ?? 0) + before);
      } else if (request === "POST /account/logout") {
        needsCustomer();
        if (isExpired) throw httpError(500, "1062");
        move(contextToken!, newToken());
        token = newToken();
      } else if (request === "POST /account/change-password") {
        needsCustomer();
        if (isExpired) throw httpError(500, "1062");
        password = body!.newPassword as string;
        revoke();
        token = newToken();
      } else if (request === "DELETE /account/customer") {
        needsCustomer();
        isDeleted = true;
        revoke();
      } else if (request === "PATCH /context") {
        const before = stored ?? { updatedAt: now, method: "delivery" };
        await slow.patch;
        // written to the customer's row, wherever it has gone meanwhile
        const row = customer && !isDeleted ? rowOf(customer) : undefined;
        if (row) contexts.delete(row);
        contexts.set(token, {
          ...(isExpired && !customer ? { method: "delivery" } : before),
          ...(customer && { customer }),
          ...(body?.shippingMethodId
            ? { method: body.shippingMethodId as string }
            : {}),
          updatedAt: now,
        });
      } else if (request === "GET /context") {
        data = {
          customer: customer ? { email: customer } : null,
          shippingMethod: {
            id: isExpired ? "delivery" : (stored?.method ?? "delivery"),
          },
          paymentMethod: { id: "cash" },
          salesChannel: {
            shippingMethodId: "delivery",
            paymentMethodId: "cash",
          },
        };
      } else if (request === "POST /account/customer") {
        needsCustomer();
        data = { id: "c1", guest: false, email: customer };
      } else if (request === "POST /order") {
        needsCustomer();
        data = { orders: { elements: [], total: 0 } };
      } else if (request === "DELETE /checkout/cart") {
        carts.delete(token);
      } else if (request === "GET /checkout/cart") {
        data = {
          price: {},
          lineItems: Array(carts.get(token) ?? 0).fill({
            id: "1",
            type: "product",
            referencedId: "1",
            quantity: 1,
            label: "Pizza",
            price: { unitPrice: 8, totalPrice: 8 },
            payload: {},
          }),
        };
      } else {
        throw new Error(`Not faked: ${request}`);
      }
      return { data: data as T, contextToken: token };
    },
  };
  const backend = createShopwareBackend({
    storeApi: {
      get: async <T>() => ({ currency: { isoCode: "EUR" } }) as T,
      post: async <T>(path: string) => {
        // the link of the e-mail: every login of the account ends
        if (path === "/account/recovery-password-confirm") {
          password = "another123";
          revoke();
        }
        return { elements: [] } as T;
      },
    },
    visitorApi,
    storeUrl: "http://localhost:3000",
    timeZone: "Europe/Berlin",
    log: () => {},
  });
  return {
    backend,
    contexts,
    carts,
    requests,
    down,
    slow,
    now: () => now,
    pass: (ms: number) => (now += ms),
  };
}

type Shopware = ReturnType<typeof shopware>;

/** The storefront's server; `restart` forgets what its process knows. */
function storefront(sw: Shopware) {
  const sealer = createSealer({ passwords: ["p".repeat(40)], name: COOKIE });
  let registry = createSessionRegistry({ maxEntries: 100 });
  let background: Promise<unknown>[] = [];

  /** One request of a browser with this cookie: the answer and its cookie. */
  async function request<T>(
    cookie: string | undefined,
    access: "read" | "write",
    run: (backend: Backend, session: BackendSession) => Promise<T>,
  ): Promise<{ answer: T; cookie: string | undefined }> {
    let value = cookie;
    const visitor = createVisitorSession({
      sealer,
      registry,
      cookieName: COOKIE,
      maxAgeSeconds: 30 * 86_400,
      now: sw.now,
      cookies: {
        get: () => cookie,
        write: (_name, next) => (value = next),
        remove: () => (value = undefined),
      },
    });
    const options = { create: access === "write" };
    const session: BackendSession = {
      ...visitor.scope("shopware", options),
      guestOrders: visitor.scope("shopware.guest-orders", {
        ...options,
        create: false,
      }),
    };
    // as `answerVisitor` does, and the plugin when the request has ended
    const answer =
      access === "read"
        ? await run(sw.backend, session)
        : await visitor.exclusive(async () => {
            if (await visitor.isStale()) throw new Error("stale_session");
            return run(sw.backend, session);
          });
    const answered = value;
    if (visitor.takeVisit()) {
      background.push(sw.backend.customer.noteVisit(session).catch(() => {}));
    }
    if (!sw.slow.patch) {
      await Promise.all(background);
      background = [];
    }
    // the answer has left: nothing may change the cookie any more
    expect(value).toBe(answered);
    return { answer, cookie: value };
  }
  return {
    request,
    restart: () => (registry = createSessionRegistry({ maxEntries: 100 })),
  };
}

function browser(shop: ReturnType<typeof storefront>, cookie?: string) {
  const self = {
    cookie,
    async does<T>(
      access: "read" | "write",
      run: (backend: Backend, session: BackendSession) => Promise<T>,
    ): Promise<T> {
      const { answer, cookie: next } = await shop.request(
        self.cookie,
        access,
        run,
      );
      self.cookie = next;
      return answer;
    },
    logIn: (password = PASSWORD) =>
      self.does("write", ({ customer }, session) =>
        customer.login(session, EMAIL, password),
      ),
    logOut: () =>
      self.does("write", ({ customer }, session) => customer.logout(session)),
    /** The e-mail of the account the page shows. */
    account: async () =>
      (
        await self.does("read", ({ customer }, session) =>
          customer.getCustomer(session),
        )
      )?.email ?? null,
    dishes: async () =>
      (await self.does("read", ({ cart }, session) => cart.getCart(session)))
        .lines.length,
    selects: (method: string) =>
      self.does("write", ({ checkout }, session) =>
        checkout.selectShippingMethod(session, method),
      ),
    /** A copy of the cookie as it is now. */
    copy: () => browser(shop, self.cookie),
  };
  return self;
}

async function loggedIn(lifetimeDays: number) {
  const sw = shopware(lifetimeDays);
  const shop = storefront(sw);
  const guest = browser(shop);
  await guest.logIn();
  const [token] = [...sw.contexts.keys()];
  sw.carts.set(token!, 2);
  return { sw, shop, guest };
}

describe("a guest with an account comes back", () => {
  it.each([
    // after Shopware's day, as before this change
    [1, 23, EMAIL, 2],
    // the login has ended, the cart is the visitor's
    [1, 25, null, 2],
    [1, 7 * 24, null, 2],
    [1, 29 * 24, null, 2],
    [30, 25, EMAIL, 2],
    [30, 7 * 24, EMAIL, 2],
    [30, 29 * 24, EMAIL, 2],
    // the storefront's own cookie has ended too
    [1, 31 * 24, null, 0],
    [30, 31 * 24, null, 0],
  ])(
    "lifetime %i days, after %i hours: account %s, %i dishes",
    async (lifetime, hours, email, dishes) => {
      const { sw, guest } = await loggedIn(lifetime);
      sw.pass(hours * HOUR);
      expect(await guest.account()).toBe(email);
      expect(await guest.dishes()).toBe(dishes);
      // and the same the second time
      expect(await guest.account()).toBe(email);
    },
  );

  it("logs in again after Shopware's day and has the cart", async () => {
    const { sw, guest } = await loggedIn(1);
    sw.pass(7 * DAY);
    expect(await guest.account()).toBeNull();
    await guest.logIn();
    expect(await guest.account()).toBe(EMAIL);
    expect(await guest.dishes()).toBe(2);
  });

  it("again and again, only to look: 30 days count from the last visit", async () => {
    const { sw, guest } = await loggedIn(30);
    for (let visit = 0; visit < 5; visit++) {
      sw.pass(20 * DAY);
      expect(await guest.account()).toBe(EMAIL);
      expect(await guest.dishes()).toBe(2);
    }
  });

  it("the visit is told once a day, and the page does not wait for it", async () => {
    const { sw, guest } = await loggedIn(30);
    sw.requests.length = 0;
    await guest.account();
    expect(sw.requests).toEqual(["POST /account/customer"]);
    sw.pass(2 * DAY);
    sw.requests.length = 0;
    await guest.account();
    await guest.dishes();
    expect(sw.requests).toEqual([
      "POST /account/customer",
      "GET /context",
      "PATCH /context",
      "GET /checkout/cart",
    ]);
  });

  it("Shopware cannot take note of a visit: the next day's tells it", async () => {
    const { sw, guest } = await loggedIn(30);
    sw.pass(20 * DAY);
    sw.down.add("PATCH /context");
    expect(await guest.account()).toBe(EMAIL);
    sw.down.clear();
    sw.pass(2 * DAY);
    expect(await guest.account()).toBe(EMAIL);
    sw.pass(20 * DAY);
    expect(await guest.account()).toBe(EMAIL);
  });
});

describe("a guest without an account comes back to the cart", () => {
  it("20 days after choosing the pickup, and 20 days later again", async () => {
    const sw = shopware(30);
    const guest = browser(storefront(sw));
    await guest.selects("pickup");
    sw.carts.set([...sw.contexts.keys()][0]!, 1);
    for (let visit = 0; visit < 3; visit++) {
      sw.pass(20 * DAY);
      expect(await guest.dishes()).toBe(1);
    }
  });

  it("a cart Shopware has no context for gets none: it would end with it", async () => {
    const sw = shopware(1);
    const shop = storefront(sw);
    const guest = browser(shop);
    // as after the first dish: a token, but no context
    await guest.does("write", (_backend, session) => session.write("visitor"));
    sw.carts.set("visitor", 1);
    for (let visit = 0; visit < 3; visit++) {
      sw.pass(3 * DAY);
      expect(await guest.dishes()).toBe(1);
    }
    expect(sw.contexts.size).toBe(0);
  });
});

describe.each([1, 30])("logging out, lifetime %i days", (lifetime) => {
  /** No copy of a cookie opens the account, on any server process. */
  async function expectClosed(
    shop: ReturnType<typeof storefront>,
    ...copies: ReturnType<typeof browser>[]
  ) {
    shop.restart();
    for (const copy of copies) {
      expect(await copy.account()).toBeNull();
      expect(await copy.dishes()).toBe(0);
      await expect(
        copy.does("read", ({ orders }, session) => orders.listOrders(session)),
      ).rejects.toMatchObject({ code: "unauthenticated" });
    }
  }

  it.each([
    ["at once", 0],
    ["a day later", 25 * HOUR],
    ["a week later", 7 * DAY],
  ])("%s ends older copies of the cookie", async (_when, later) => {
    const { sw, shop, guest } = await loggedIn(lifetime);
    const first = guest.copy();
    sw.pass(later);
    await guest.account();
    const second = guest.copy();
    await guest.logOut();
    expect(await guest.account()).toBeNull();
    await expectClosed(shop, first, second);
  });

  it("in a tab open since last week, as the first request", async () => {
    const { sw, shop, guest } = await loggedIn(lifetime);
    const copy = guest.copy();
    sw.pass(7 * DAY);
    await guest.logOut();
    expect(await guest.account()).toBeNull();
    await expectClosed(shop, copy);
  });

  it("in another tab ends this one", async () => {
    const { sw, shop, guest } = await loggedIn(lifetime);
    const other = guest.copy();
    sw.pass(2 * DAY);
    await other.logOut();
    await expectClosed(shop, guest);
  });

  it("on another device ends this one: Shopware keeps one login", async () => {
    const { shop, guest } = await loggedIn(lifetime);
    const phone = browser(shop);
    await phone.logIn();
    expect(await guest.account()).toBe(EMAIL);
    await phone.logOut();
    await expectClosed(shop, guest);
  });

  it("a copy used by someone else meanwhile ends too", async () => {
    const { sw, shop, guest } = await loggedIn(lifetime);
    const copy = guest.copy();
    for (let day = 0; day < 40; day++) {
      sw.pass(DAY + HOUR);
      await copy.account();
      await guest.account();
    }
    await guest.logOut();
    await expectClosed(shop, copy);
  });

  it("without an answer: logged in still, and the next one ends it", async () => {
    const { sw, shop, guest } = await loggedIn(lifetime);
    const copy = guest.copy();
    sw.pass(2 * HOUR);
    sw.down.add("POST /account/logout");
    await expect(guest.logOut()).rejects.toMatchObject({
      code: "backend_unavailable",
    });
    sw.down.clear();
    expect(await guest.account()).toBe(EMAIL);
    await guest.logOut();
    await expectClosed(shop, copy);
  });

  it.each([
    [
      "a changed password",
      (guest: ReturnType<typeof browser>) =>
        guest.does("write", ({ customer }, session) =>
          customer.changePassword(session, PASSWORD, "another123"),
        ),
    ],
    [
      "a new password by e-mail",
      (guest: ReturnType<typeof browser>) =>
        guest.does("write", ({ customer }, session) =>
          customer.resetPassword(session, "hash", "another123"),
        ),
    ],
    [
      "the deleted account",
      (guest: ReturnType<typeof browser>) =>
        guest.does("write", ({ customer }, session) =>
          customer.deleteAccount(session),
        ),
    ],
  ])("%s ends every other login", async (_name, change) => {
    const { shop, guest } = await loggedIn(lifetime);
    const copy = guest.copy();
    const phone = browser(shop);
    await phone.logIn();
    await change(guest);
    shop.restart();
    expect(await copy.account()).toBeNull();
    expect(await phone.account()).toBeNull();
  });
});

describe("a Shopware that has forgotten the guest", () => {
  it("two requests at once: neither opens the account, nor does a copy", async () => {
    const { sw, shop, guest } = await loggedIn(1);
    const copy = guest.copy();
    const tab = guest.copy();
    sw.pass(25 * HOUR);
    const [account] = await Promise.all([guest.account(), tab.dishes()]);
    expect(account).toBeNull();
    shop.restart();
    expect(await guest.account()).toBeNull();
    expect(await tab.account()).toBeNull();
    expect(await copy.account()).toBeNull();
  });

  it("the answer with the new cookie is lost: logged out, not stuck", async () => {
    const { sw, shop, guest } = await loggedIn(1);
    sw.pass(25 * HOUR);
    await guest.copy().account();
    shop.restart();
    expect(await guest.account()).toBeNull();
    expect((await guest.logIn()).email).toBe(EMAIL);
    expect(await guest.account()).toBe(EMAIL);
  });

  it("keeps the old token as long as it could not be ended", async () => {
    const { sw, shop, guest } = await loggedIn(1);
    const copy = guest.copy();
    sw.pass(25 * HOUR);
    sw.down.add("PATCH /context");
    await expect(guest.account()).rejects.toMatchObject({
      code: "backend_unavailable",
    });
    sw.down.clear();
    expect(await guest.account()).toBeNull();
    shop.restart();
    expect(await copy.account()).toBeNull();
  });
});

describe("two requests at once when the visit is told", () => {
  it("both keep the login: the token stays the same", async () => {
    const { sw, guest } = await loggedIn(30);
    const tab = guest.copy();
    sw.pass(20 * DAY);
    await Promise.all([guest.account(), tab.dishes(), tab.account()]);
    sw.pass(20 * DAY);
    expect(await guest.account()).toBe(EMAIL);
    expect(await tab.account()).toBe(EMAIL);
  });

  it("an answer lost on its way changes nothing", async () => {
    const { sw, guest } = await loggedIn(30);
    sw.pass(20 * DAY);
    // the browser keeps the cookie of before
    await guest.copy().account();
    sw.pass(9 * DAY);
    expect(await guest.account()).toBe(EMAIL);
  });
});

describe("a visit Shopware is still taking note of", () => {
  async function noting() {
    const guest = await loggedIn(30);
    let release = () => {};
    guest.sw.slow.patch = new Promise((resolve) => (release = resolve));
    guest.sw.pass(2 * DAY);
    const copy = guest.guest.copy();
    await guest.guest.account();
    await vi.waitFor(() =>
      expect(guest.sw.requests.at(-1)).toBe("PATCH /context"),
    );
    return { ...guest, copy, release };
  }

  it("does not keep the visitor's own writes waiting", async () => {
    const { guest, release } = await noting();
    await guest.does("write", ({ cart }, session) => cart.getCart(session));
    release();
  });

  // its answer would write the login back to the old token
  it("is waited for by a logout, which ends the login for good", async () => {
    const { sw, shop, guest, copy, release } = await noting();
    const out = guest.logOut();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sw.requests).not.toContain("POST /account/logout");
    release();
    await out;
    delete sw.slow.patch;
    shop.restart();
    expect(await copy.account()).toBeNull();
    expect(await guest.account()).toBeNull();
  });

  it("is waited for by a password reset, which ends every login", async () => {
    const { sw, shop, copy, release } = await noting();
    const reset = sw.backend.customer.resetPassword(
      { read: async () => undefined, write: async () => {} } as never,
      "hash",
      "another123",
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();
    await reset;
    delete sw.slow.patch;
    shop.restart();
    expect(await copy.account()).toBeNull();
  });

  it("is not begun while a logout is on its way", async () => {
    const { sw, shop, guest } = await loggedIn(30);
    sw.pass(2 * DAY);
    const tab = guest.copy();
    await Promise.all([guest.logOut(), tab.account()]);
    shop.restart();
    expect(await tab.account()).toBeNull();
  });
});

describe("a page that sends several requests after the login has ended", () => {
  it("ends it once and leaves no context, so the cart stays", async () => {
    const { sw, guest } = await loggedIn(1);
    sw.pass(2 * DAY);
    sw.requests.length = 0;
    await Promise.all(Array.from({ length: 6 }, () => guest.copy().dishes()));
    expect(sw.requests.filter((r) => r === "PATCH /context")).toHaveLength(1);
    // the customer's own, under a token nobody knows
    expect(sw.contexts.size).toBe(1);
    for (let visit = 0; visit < 3; visit++) {
      sw.pass(3 * DAY);
      expect(await guest.dishes()).toBe(2);
    }
  });
});
