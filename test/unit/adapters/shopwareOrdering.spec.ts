import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createShopwareBackend,
  type VisitorStoreApi,
} from "../../../server/adapters/shopware";
import {
  lacksExtras,
  orderComment,
  readComment,
} from "../../../server/adapters/shopware/ordering";
import {
  dishConfiguration,
  isDomainError,
  type DomainError,
  timeZone,
  wishedTime,
} from "../../../shared/domain";
import { COLA, testSession } from "../../contract/cart.contract";
import { httpError } from "../../contract/cartFixtures";
import {
  command,
  GUEST,
  ORDERED_AT,
  RESTAURANT,
  STOREFRONT_URL,
  WISHED,
} from "../../contract/ordering.contract";
import { fakeShopwareOrdering, GERMANY } from "../../contract/orderingFixtures";

type Request = Parameters<VisitorStoreApi["send"]>[0];

/**
 * The Shopware adapter over the ordering fake; `intercept` may answer (or
 * fail) a visitor request before the fake does.
 */
function backend(
  intercept?: (
    request: Request,
    fake: ReturnType<typeof fakeShopwareOrdering>,
  ) => Promise<unknown> | undefined,
  options: {
    requestTimeoutMs?: number;
    orderTimeoutMs?: number;
    countryId?: string;
  } = {},
  shop?: {
    get?: (path: string) => Promise<unknown> | undefined;
  },
) {
  const fake = fakeShopwareOrdering(RESTAURANT);
  const sent: Request[] = [];
  const visitorApi: VisitorStoreApi = {
    send: async <T>(request: Request) => {
      sent.push(structuredClone(request));
      const answer = intercept?.(request, fake);
      if (answer) {
        return {
          data: (await answer) as T,
          contextToken: request.contextToken ?? null,
        };
      }
      return fake.visitorApi.send<T>(request);
    },
  };
  const storeApi = {
    get: <T>(path: string) =>
      (shop?.get?.(path) as Promise<T> | undefined) ??
      fake.storeApi.get<T>(path),
    post: fake.storeApi.post,
  };
  const shopware = createShopwareBackend({
    storeApi,
    visitorApi,
    countryId: GERMANY,
    storeUrl: "https://shop.example.com",
    timeZone: "Europe/Berlin",
    log: () => {},
    ...options,
  });
  return { shopware, sent, fake };
}

async function rejection(call: () => Promise<unknown>): Promise<unknown> {
  try {
    await call();
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to fail");
}

async function guestWithCola(shopware: ReturnType<typeof backend>["shopware"]) {
  const session = testSession();
  await shopware.cart.addLine(session, dishConfiguration({ dishId: COLA }), 1);
  await shopware.checkout.registerGuest(session, GUEST, STOREFRONT_URL);
  return session;
}

const bodiesOf = (sent: Request[], path: string) =>
  sent
    .filter((request) => request.path === path)
    .map((request) => request.body);

describe("Shopware ordering adapter", () => {
  it("registers a guest with the request of the 2.x checkout form", async () => {
    const { shopware, sent } = backend();
    const session = testSession();
    await shopware.checkout.registerGuest(
      session,
      {
        ...GUEST,
        billingAddress: {
          ...GUEST.billingAddress,
          firstName: "",
          lastName: "",
        },
      },
      "https://shop.example.com/",
    );
    expect(bodiesOf(sent, "/account/register")).toEqual([
      {
        accountType: "private",
        email: "max@example.com",
        firstName: "Max",
        lastName: "Muster",
        guest: true,
        acceptedDataProtection: true,
        storefrontUrl: "https://shop.example.com",
        billingAddress: {
          firstName: "Max",
          lastName: "Muster",
          company: "",
          department: "",
          salutationId: "",
          street: "Musterstraße 1",
          additionalAddressLine1: "",
          zipcode: "12345",
          city: "Musterstadt",
          countryId: "f0e1d2c3b4a54968a7b6c5d4e3f2a1b0",
          phoneNumber: "0123456789",
        },
      },
    ]);
    // Shopware issued a new token for the guest: it is the session's now
    expect(session.state()).toMatch(/^context-guest-/);
  });

  it("finds the country by its code, within the Store API's limit", async () => {
    const { shopware, sent, fake } = backend();
    await shopware.checkout.registerGuest(
      testSession(),
      {
        ...GUEST,
        billingAddress: { ...GUEST.billingAddress, country: "AT" },
      },
      STOREFRONT_URL,
    );
    const [body] = bodiesOf(sent, "/account/register") as {
      billingAddress: { countryId: string };
    }[];
    expect(body?.billingAddress.countryId).toBe(
      "a1b2c3d4e5f64a7b8c9d0e1f2a3b4c5d",
    );
    const lookups = fake.requests.filter(
      (request) => request.path === "/country",
    );
    expect(lookups.length).toBeGreaterThan(0);
    for (const lookup of lookups) {
      expect(lookup.body?.filter).toEqual([
        { type: "equals", field: "iso", value: "AT" },
      ]);
    }
  });

  it("refuses a country the shop does not deliver to", async () => {
    const { shopware } = backend();
    const error = await rejection(() =>
      shopware.checkout.registerGuest(
        testSession(),
        {
          ...GUEST,
          billingAddress: { ...GUEST.billingAddress, country: "FR" },
        },
        STOREFRONT_URL,
      ),
    );
    expect(isDomainError(error, "invalid_value")).toBe(true);
  });

  it("sends a business guest with another delivery address", async () => {
    const { shopware, sent } = backend();
    await shopware.checkout.registerGuest(
      testSession(),
      {
        ...GUEST,
        business: true,
        billingAddress: {
          ...GUEST.billingAddress,
          company: "Muster GmbH",
          department: "Einkauf",
        },
        deliveryAddress: {
          ...GUEST.billingAddress,
          firstName: "Erika",
          street: "Nebenweg 2",
        },
      },
      STOREFRONT_URL,
    );
    const [body] = bodiesOf(sent, "/account/register") as Record<
      string,
      unknown
    >[];
    expect(body?.accountType).toBe("business");
    expect(body?.billingAddress).toMatchObject({
      company: "Muster GmbH",
      department: "Einkauf",
    });
    expect(body?.shippingAddress).toMatchObject({
      firstName: "Erika",
      street: "Nebenweg 2",
      company: "",
      salutationId: "",
    });
  });

  it("refuses details Shopware's validation refuses, naming the fields", async () => {
    const { shopware } = backend((request) =>
      request.path === "/account/register"
        ? Promise.reject(
            Object.assign(httpError(400, "VIOLATION::IS_BLANK_ERROR"), {
              data: {
                errors: [
                  {
                    code: "VIOLATION::IS_BLANK_ERROR",
                    source: { pointer: "/billingAddress/zipcode" },
                  },
                ],
              },
            }),
          )
        : undefined,
    );
    const error = await rejection(() =>
      shopware.checkout.registerGuest(testSession(), GUEST, STOREFRONT_URL),
    );
    expect(isDomainError(error, "validation_failed")).toBe(true);
    expect((error as { details: unknown }).details).toEqual({
      fields: ["billingAddress.zipcode"],
    });
  });

  it("changes an address with the request of the 2.x address form", async () => {
    const { shopware, sent } = backend();
    const session = testSession();
    const orderer = await shopware.checkout.registerGuest(
      session,
      GUEST,
      STOREFRONT_URL,
    );
    await shopware.checkout.updateAddress(session, {
      ...orderer.billingAddress,
      street: "Neue Straße 5",
    });
    const id = orderer.billingAddress.id;
    expect(bodiesOf(sent, `/account/address/${id}`)).toEqual([
      {
        firstName: "Max",
        lastName: "Muster",
        company: "",
        department: "",
        street: "Neue Straße 5",
        additionalAddressLine1: "",
        zipcode: "12345",
        city: "Musterstadt",
        countryId: "f0e1d2c3b4a54968a7b6c5d4e3f2a1b0",
        phoneNumber: "0123456789",
        id,
      },
    ]);
    expect(
      sent.find((request) => request.path === `/account/address/${id}`)?.method,
    ).toBe("PATCH");
  });

  it("orders with nothing but the wished time in the customer comment", async () => {
    const { shopware, sent } = backend();
    const session = await guestWithCola(shopware);
    await shopware.checkout.placeOrder(session, {
      wishedTime: WISHED,
      fulfillment: "pickup",
      note: null,
    });
    await shopware.cart.addLine(
      session,
      dishConfiguration({ dishId: COLA }),
      1,
    );
    await shopware.checkout.placeOrder(session, {
      wishedTime: wishedTime("2026-11-21", "09:05"),
      fulfillment: "delivery",
      note: null,
    });
    expect(bodiesOf(sent, "/checkout/order")).toEqual([
      { customerComment: "Wunschabholzeit: 18:40" },
      { customerComment: "Wunschlieferzeit: 09:05" },
    ]);
  });

  it("sends the order once, also when Shopware does not answer in time", async () => {
    const { shopware, sent } = backend(
      (request) =>
        request.path === "/checkout/order" ? new Promise(() => {}) : undefined,
      { requestTimeoutMs: 20, orderTimeoutMs: 30 },
    );
    const session = await guestWithCola(shopware);
    const error = await rejection(() =>
      shopware.checkout.placeOrder(session, {
        wishedTime: WISHED,
        fulfillment: "delivery",
        note: null,
      }),
    );
    expect(isDomainError(error, "backend_unavailable")).toBe(true);
    expect(bodiesOf(sent, "/checkout/order")).toHaveLength(1);
  });

  it("does not send a locked or failed order again", async () => {
    for (const failure of [
      httpError(409, "CHECKOUT__CART_LOCKED"),
      httpError(500, "FRAMEWORK__INTERNAL"),
    ]) {
      const { shopware, sent } = backend((request) =>
        request.path === "/checkout/order"
          ? Promise.reject(failure)
          : undefined,
      );
      const session = await guestWithCola(shopware);
      const error = await rejection(() =>
        shopware.checkout.placeOrder(session, {
          wishedTime: WISHED,
          fulfillment: "delivery",
          note: null,
        }),
      );
      expect(isDomainError(error, "backend_unavailable")).toBe(true);
      expect(bodiesOf(sent, "/checkout/order")).toHaveLength(1);
    }
  });

  it("names the plugin's refusals by the cart's errors", async () => {
    const cases: [string, string][] = [
      ["shopbite-ordering-closed", "ordering_closed"],
      ["shopbite-ordering-holiday", "ordering_closed"],
      ["shopbite-ordering-paused", "ordering_closed"],
      ["shipping-method-blocked", "shipping_method_blocked"],
      ["payment-method-blocked", "payment_method_blocked"],
      ["product-not-found", "dish_unavailable"],
      ["something-else", "validation_failed"],
    ];
    for (const [key, code] of cases) {
      const { shopware } = backend((request) => {
        if (request.path === "/checkout/order") {
          return Promise.reject(httpError(400, "CHECKOUT__CART_INVALID"));
        }
        if (request.path === "/checkout/cart" && request.method === "GET") {
          return Promise.resolve({
            token: request.contextToken,
            lineItems: [],
            errors: { [key]: { key, messageKey: key, level: 20 } },
          });
        }
        return undefined;
      });
      const session = await guestWithCola(shopware);
      const error = await rejection(() =>
        shopware.checkout.placeOrder(session, {
          wishedTime: WISHED,
          fulfillment: "delivery",
          note: null,
        }),
      );
      expect([key, (error as { code?: string }).code]).toEqual([key, code]);
    }
  });

  /** A guest's order for a moment that the plugin refuses. */
  async function refusedMoment(answer: string[], inCart: string[]) {
    const { shopware, sent } = backend((request) => {
      if (request.path === "/checkout/order") {
        const error = httpError(400, "CHECKOUT__CART_INVALID");
        Object.assign(error.data.errors[0]!, {
          detail: `The cart is invalid, got ${answer.length} error(s): ${answer.join()}`,
          meta: { parameters: { errors: answer } },
        });
        return Promise.reject(error);
      }
      if (request.path === "/checkout/cart" && request.method === "GET") {
        return Promise.resolve({
          lineItems: [],
          errors: Object.fromEntries(
            inCart.map((key) => [key, { key, messageKey: key, level: 20 }]),
          ),
        });
      }
      return undefined;
    });
    const error = await rejection(async () =>
      shopware.checkout.placeOrder(await guestWithCola(shopware), {
        wishedTime: WISHED,
        wishedAt: { at: "2026-11-21T18:40:00+01:00", isForLaterDay: false },
        fulfillment: "delivery",
        note: null,
      }),
    );
    expect(bodiesOf(sent, "/checkout/order")).toEqual([
      {
        customerComment: "Wunschlieferzeit: 18:40",
        shopbiteWishedAt: "2026-11-21T18:40:00+01:00",
      },
    ]);
    const { code, details } = error as DomainError;
    return [code, details.reason];
  }

  it("names why the plugin refuses a moment (#694)", async () => {
    const closed = "shopbite-ordering-closed";
    const cases: [string, string, string | undefined][] = [
      ["wish-past", "outside_ordering_window", "past"],
      ["wish-too-soon", "outside_ordering_window", "too_soon"],
      ["wish-too-far", "outside_ordering_window", "too_far"],
      ["wish-holiday", "outside_ordering_window", "holiday"],
      ["wish-closed", "outside_ordering_window", "closed"],
      ["wish-unreadable", "validation_failed", undefined],
      ["paused", "ordering_closed", undefined],
    ];
    for (const [key, code, reason] of cases) {
      expect(
        await refusedMoment([`shopbite-ordering-${key}`], [closed]),
        key,
      ).toEqual([code, reason]);
    }
  });

  it("does not take the closed shop for the reason (#694)", async () => {
    expect(
      await refusedMoment(
        ["shipping-method-blocked"],
        ["shopbite-ordering-closed", "shipping-method-blocked"],
      ),
    ).toEqual(["shipping_method_blocked", undefined]);
  });

  // Shopware answers an invalid cart with HTTP 500 and the code
  // CHECKOUT__CART_INVALID: a refusal, not an outage (an outage makes the
  // storefront look for an order that was never placed)
  it("reads an invalid cart answered with HTTP 500 as a refusal", async () => {
    const { shopware, sent } = backend((request) => {
      if (request.path === "/checkout/order") {
        return Promise.reject(httpError(500, "CHECKOUT__CART_INVALID"));
      }
      if (request.path === "/checkout/cart" && request.method === "GET") {
        const key = "shopbite-ordering-paused";
        return Promise.resolve({
          lineItems: [],
          errors: { [key]: { key, messageKey: key, level: 20 } },
        });
      }
      return undefined;
    });
    const session = await guestWithCola(shopware);
    const error = await rejection(() =>
      shopware.checkout.placeOrder(session, {
        wishedTime: WISHED,
        fulfillment: "delivery",
        note: null,
      }),
    );
    expect(isDomainError(error, "ordering_closed")).toBe(true);
    expect(bodiesOf(sent, "/checkout/order")).toHaveLength(1);
  });

  it("keeps the context token out of errors and sends the visitor's address", async () => {
    const { shopware, sent } = backend((request) =>
      request.path === "/checkout/order"
        ? Promise.reject(
            Object.assign(
              new Error(`Cart with token ${request.contextToken} is locked`),
              { statusCode: 503 },
            ),
          )
        : undefined,
    );
    const session = Object.assign(await guestWithCola(shopware), {
      forwardedFor: "203.0.113.7",
    });
    const error = (await rejection(() =>
      shopware.checkout.placeOrder(session, {
        wishedTime: WISHED,
        fulfillment: "delivery",
        note: null,
      }),
    )) as Error;
    const token = session.state()!;
    expect(error.message).not.toContain(token);
    expect(String((error.cause as Error).message)).not.toContain(token);
    expect(
      sent.find((request) => request.path === "/checkout/order")?.forwardedFor,
    ).toBe("203.0.113.7");
  });

  it("reads no other visitor's order: Shopware's 403 is not found", async () => {
    const { shopware } = backend((request) =>
      request.path === "/order"
        ? Promise.reject(httpError(403, "CHECKOUT__CUSTOMER_NOT_LOGGED_IN"))
        : undefined,
    );
    const session = testSession("some-token");
    const error = await rejection(() =>
      shopware.orders.getOrder(session, "0123456789abcdef0123456789abcdef"),
    );
    expect(isDomainError(error, "not_found")).toBe(true);
  });
});

describe("Shopware ordering adapter: as the 2.x storefront did", () => {
  it("puts a guest without a country into the configured country, without a lookup", async () => {
    const { shopware, sent, fake } = backend();
    await shopware.checkout.registerGuest(
      testSession(),
      { ...GUEST, billingAddress: { ...GUEST.billingAddress, country: null } },
      STOREFRONT_URL,
    );
    const [body] = bodiesOf(sent, "/account/register") as {
      billingAddress: { countryId: string };
    }[];
    expect(body?.billingAddress.countryId).toBe(GERMANY);
    expect(fake.requests.some((request) => request.path === "/country")).toBe(
      false,
    );
  });

  it("refuses a guest without a country when the shop configured none", async () => {
    const { shopware } = backend(undefined, { countryId: "" });
    const error = await rejection(() =>
      shopware.checkout.registerGuest(
        testSession(),
        {
          ...GUEST,
          billingAddress: { ...GUEST.billingAddress, country: null },
        },
        STOREFRONT_URL,
      ),
    );
    expect(isDomainError(error, "invalid_value")).toBe(true);
  });

  it("waits for the order longer than for other requests", async () => {
    const { shopware, sent } = backend(
      (request, fake) =>
        request.path === "/checkout/order"
          ? new Promise((resolve) => setTimeout(resolve, 60))
              .then(() => fake.visitorApi.send(request))
              .then((answer) => answer.data)
          : undefined,
      { requestTimeoutMs: 20, orderTimeoutMs: 1000 },
    );
    const session = await guestWithCola(shopware);
    const order = await shopware.checkout.placeOrder(session, {
      wishedTime: WISHED,
      fulfillment: "delivery",
      note: null,
    });
    expect(order.number).toMatch(/\S/);
    expect(bodiesOf(sent, "/checkout/order")).toHaveLength(1);
  });

  it("gives the transport the order's own deadline (a placement answering after 15 s)", async () => {
    // the transport honours the request's timeout, like storeApiForVisitor
    const { shopware, sent } = backend(
      (request, fake) =>
        request.path === "/checkout/order"
          ? new Promise((resolve, reject) => {
              const limit = request.timeoutMs ?? 10;
              setTimeout(
                () =>
                  limit < 150
                    ? reject(new Error("aborted by the transport"))
                    : resolve(undefined),
                Math.min(limit, 150),
              );
            })
              .then(() => fake.visitorApi.send(request))
              .then((answer) => answer.data)
          : undefined,
      { requestTimeoutMs: 20, orderTimeoutMs: 1000 },
    );
    const session = await guestWithCola(shopware);
    const order = await shopware.checkout.placeOrder(session, {
      wishedTime: WISHED,
      fulfillment: "delivery",
      note: null,
    });
    expect(order.number).toMatch(/\S/);
    const request = sent.find((entry) => entry.path === "/checkout/order");
    expect(request?.timeoutMs).toBe(1000);
    // other requests keep theirs
    expect(
      sent.find((entry) => entry.path === "/account/register")?.timeoutMs,
    ).toBe(20);
  });

  it("lists the payment methods when only the shop's default cannot be read", async () => {
    const { shopware } = backend(
      (request) =>
        request.path === "/context"
          ? Promise.reject(httpError(503, "FRAMEWORK__INTERNAL"))
          : undefined,
      {},
      {
        get: (path) =>
          path === "/context" ? Promise.reject(httpError(503, "X")) : undefined,
      },
    );
    const methods = await shopware.checkout.listPaymentMethods(
      testSession("some-token"),
    );
    expect(methods.map((method) => [method.name, method.preferred])).toEqual([
      ["Barzahlung", false],
      ["Kartenzahlung", false],
    ]);
  });

  it("takes Shopware's 401 like its 403", async () => {
    const { shopware } = backend((request) =>
      request.path === "/order"
        ? Promise.reject(httpError(401, "CHECKOUT__CUSTOMER_NOT_LOGGED_IN"))
        : undefined,
    );
    const session = testSession("some-token");
    expect(
      isDomainError(
        await rejection(() =>
          shopware.orders.getOrder(session, "0123456789abcdef0123456789abcdef"),
        ),
        "not_found",
      ),
    ).toBe(true);
    expect(
      isDomainError(
        await rejection(() => shopware.orders.listOrders(session)),
        "unauthenticated",
      ),
    ).toBe(true);
  });

  it("reads the sales channel's domains once for several guests", async () => {
    let contexts = 0;
    const { shopware } = backend(
      undefined,
      {},
      {
        get: (path) => {
          if (path === "/context") contexts++;
          return undefined;
        },
      },
    );
    await shopware.checkout.registerGuest(testSession(), GUEST, STOREFRONT_URL);
    await shopware.checkout.registerGuest(testSession(), GUEST, STOREFRONT_URL);
    expect(contexts).toBe(1);
  });
});

describe("the wished time in the customer comment", () => {
  const berlin = timeZone("Europe/Berlin");

  it("writes the fulfillment's word and the time, then the note", () => {
    expect(
      orderComment({ wishedTime: WISHED, fulfillment: "delivery", note: null }),
    ).toBe("Wunschlieferzeit: 18:40");
    expect(
      orderComment({
        wishedTime: WISHED,
        fulfillment: "pickup",
        note: "Bitte klingeln",
      }),
    ).toBe("Wunschabholzeit: 18:40\nBitte klingeln");
  });

  /**
   * Orders for later days (#694).
   *
   * | the order is for | comment                          | request also    |
   * | ---------------- | -------------------------------- | --------------- |
   * | today, off       | time, note                       | nothing         |
   * | today, on        | the same, byte for byte          | the moment      |
   * | a later day      | time, day in a line of its own,  | the moment      |
   * |                  | note                             |                 |
   */
  it("names a later day in a line of its own", () => {
    const wished = wishedTime("2027-01-02", "18:30");
    const later = {
      wishedTime: wished,
      wishedAt: { at: "2027-01-02T18:30:00+01:00", isForLaterDay: true },
      fulfillment: "delivery" as const,
    };
    expect(orderComment({ ...later, note: null })).toBe(
      "Wunschlieferzeit: 18:30\nWunschtag: Samstag, 02.01.2027",
    );
    expect(orderComment({ ...later, note: "Bitte klingeln\nDanke" })).toBe(
      "Wunschlieferzeit: 18:30\nWunschtag: Samstag, 02.01.2027\nBitte klingeln\nDanke",
    );
    // the backoffice's reader of the comment: the first line is the time
    expect(
      /^Wunsch(?:liefer|abhol)?zeit:\s*([^\n]+)\n?/i.exec(
        orderComment({ ...later, note: null }),
      )?.[1],
    ).toBe("18:30");
    expect(
      orderComment({
        ...later,
        wishedAt: { ...later.wishedAt, isForLaterDay: false },
        note: "Bitte klingeln",
      }),
    ).toBe("Wunschlieferzeit: 18:30\nBitte klingeln");
  });

  it("reads the day from the plugin's field, never from the comment", () => {
    const comment =
      "Wunschlieferzeit: 00:30\nWunschtag: Samstag, 02.01.2027\nBitte klingeln";
    const placed = "2026-12-29T16:00:00Z";
    expect(
      readComment(comment, placed, berlin, "2027-01-01T23:30:00.000+00:00"),
    ).toEqual({
      wishedTime: wishedTime("2027-01-02", "00:30"),
      note: "Bitte klingeln",
      isForLaterDay: true,
    });
    // a note of the guest's own
    expect(
      readComment(
        "Wunschlieferzeit: 18:30\nWunschtag: morgen",
        placed,
        berlin,
        undefined,
      ),
    ).toEqual({
      wishedTime: wishedTime("2026-12-29", "18:30"),
      note: "Wunschtag: morgen",
    });
    expect(
      readComment("Wunschlieferzeit: 18:30", placed, berlin, "nonsense"),
    ).toEqual({ wishedTime: wishedTime("2026-12-29", "18:30"), note: null });
  });

  it("reads every word the storefront ever wrote", () => {
    for (const word of ["Wunschlieferzeit", "Wunschabholzeit", "Wunschzeit"]) {
      expect(
        readComment(`${word}: 18:40`, "2026-11-21T16:00:00Z", berlin),
      ).toEqual({ wishedTime: wishedTime("2026-11-21", "18:40"), note: null });
    }
  });

  it("dates a time after midnight to the next day", () => {
    expect(
      readComment("Wunschlieferzeit: 00:20", "2026-11-21T22:50:00Z", berlin),
    ).toEqual({ wishedTime: wishedTime("2026-11-22", "00:20"), note: null });
  });

  it("keeps any other comment as the note", () => {
    expect(
      readComment("Bitte klingeln", "2026-11-21T16:00:00Z", berlin),
    ).toEqual({
      wishedTime: null,
      note: "Bitte klingeln",
    });
    expect(readComment(null, "2026-11-21T16:00:00Z", berlin)).toEqual({
      wishedTime: null,
      note: null,
    });
    expect(
      readComment("Wunschlieferzeit: 18:42", "2026-11-21T16:00:00Z", berlin),
    ).toEqual({ wishedTime: null, note: "Wunschlieferzeit: 18:42" });
  });
});

describe("an order stored without one of its extras (#679)", () => {
  const dish = (label: string | null, unitPrice: number, without = []) =>
    ({
      id: "c",
      type: "container",
      label,
      unitPrice,
      payload: { without },
    }) as never;
  const part = (label: string, unitPrice: number) =>
    ({ id: label, type: "product", label, unitPrice }) as never;
  const PIZZA = part("Pizza Salami", 9.5);
  const SALAMI = part("Extra Salami", 2);
  const OLIVES = part("Extra Oliven", 2);
  const LABEL = "Pizza Salami +Extra Salami +Extra Oliven";

  it.each([
    ["has every extra", dish(LABEL, 13.5), [OLIVES, SALAMI], false],
    ["lacks one", dish(LABEL, 13.5), [OLIVES], true],
    ["lacks all", dish(LABEL, 13.5), [], true],
    ["lacks a free one", dish(LABEL, 11.5), [OLIVES], true],
    ["has no label, only the price tells", dish(null, 13.5), [OLIVES], true],
    ["has no label and every extra", dish(null, 13.5), [OLIVES, SALAMI], false],
    [
      "leaves out an ingredient",
      dish("Pizza Salami +Extra Oliven -Käse", 11.5, ["Käse"] as never),
      [OLIVES],
      false,
    ],
    [
      "has an extra with a plus in its name",
      dish("Pizza Salami +Käse +20 g", 11.5),
      [part("Käse +20 g", 2)],
      false,
    ],
    [
      "costs a sum that is no exact decimal",
      dish("Pizza Salami +A +B", 9.8),
      [part("A", 0.1), part("B", 0.2)],
      false,
    ],
  ] as const)("%s", (_, container, extras, lacks) => {
    expect(lacksExtras(container, PIZZA, extras)).toBe(lacks);
  });
});

/**
 * Shopware 6.7.17 (checked against the quickstart): a context unused for a
 * day still answers 200 for its old token, as the guest, but under the
 * token of a new visitor, which gets 403 from then on (#700).
 */
describe("a guest's order once Shopware's context has expired", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: ORDERED_AT });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function expired(requestTimeoutMs?: number) {
    const { shopware, sent, fake } = backend(undefined, { requestTimeoutMs });
    const session = testSession();
    await shopware.cart.addLine(
      session,
      dishConfiguration({ dishId: COLA }),
      1,
    );
    await shopware.checkout.registerGuest(session, GUEST, STOREFRONT_URL);
    const order = await shopware.checkout.placeOrder(session, command());
    // Shopware answered an earlier request with the new visitor's token
    await session.write("token-of-a-new-visitor");
    sent.length = 0;
    const code = fake.orders[0]!.json.deepLinkCode as string;
    return { shopware, sent, fake, session, order, code };
  }

  it("is asked for like Shopware's own storefront does, without the visitor's token", async () => {
    const { shopware, sent, session, order, code } = await expired();
    const read = await shopware.orders.getOrder(session, order.id);
    expect(read).toEqual({ ...order, isKeptInBrowser: true });
    const [own, proven, ...more] = sent;
    expect(more).toEqual([]);
    expect(own!.contextToken).toBe("token-of-a-new-visitor");
    expect(proven).toMatchObject({
      method: "POST",
      path: "/order",
      body: {
        ids: [order.id],
        filter: [{ type: "equals", field: "deepLinkCode", value: code }],
        email: GUEST.email,
        zipcode: GUEST.billingAddress.postalCode,
      },
    });
    expect(proven).not.toHaveProperty("contextToken");
    // `login` would answer the guest's whole session
    expect(proven!.body).not.toHaveProperty("login");
    // the token of the answer is nobody's
    expect(session.state()).toBe("token-of-a-new-visitor");
    // nothing that opens the order reaches the page
    expect(JSON.stringify(read)).not.toContain(code);
  });

  it("both requests share the time of one", async () => {
    const { shopware, fake, session, order } = await expired(200);
    const answer = fake.visitorApi.send;
    fake.visitorApi.send = async (request) => {
      await new Promise((done) => setTimeout(done, 140));
      return answer(request);
    };
    const from = performance.now();
    await expect(
      shopware.orders.getOrder(session, order.id),
    ).rejects.toMatchObject({ code: "backend_unavailable" });
    expect(performance.now() - from).toBeLessThan(270);
  });

  it("asks Shopware once for an order this browser has no proof of", async () => {
    const { shopware, sent, session } = await expired();
    await expect(
      shopware.orders.getOrder(session, "0123456789abcdef0123456789abcdef"),
    ).rejects.toMatchObject({ code: "not_found" });
    expect(sent).toHaveLength(1);
  });

  it("is not found when the restaurant has changed the postal code since", async () => {
    const { shopware, fake, session, order } = await expired();
    const [billing] = fake.orders[0]!.json.addresses as { zipcode: string }[];
    billing!.zipcode = "99999";
    await expect(
      shopware.orders.getOrder(session, order.id),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("a Shopware that fails is no missing order, and the error names no secret", async () => {
    const { shopware, fake, session, order, code } = await expired();
    const answer = fake.visitorApi.send;
    fake.visitorApi.send = async (request) => {
      if (!request.contextToken) {
        throw Object.assign(httpError(500, "INTERNAL"), {
          request: request.body,
        });
      }
      return answer(request);
    };
    const error = (await rejection(() =>
      shopware.orders.getOrder(session, order.id),
    )) as Error;
    expect(error).toMatchObject({ code: "backend_unavailable" });
    const told = `${error.message} ${error.cause} ${JSON.stringify(error)} ${JSON.stringify(error.cause)}`;
    for (const secret of [code, GUEST.email])
      expect(told).not.toContain(secret);
  });

  it("is opened after an order whose answer was lost: the confirmation keeps the proof", async () => {
    const { shopware, session, order } = await expired();
    // the cookie of the order's answer never came
    const guest = await guestWithCola(shopware);
    const [placed] = [
      await shopware.checkout.placeOrder(
        { ...guest, guestOrders: testSession("[]") },
        command(),
      ),
    ];
    await shopware.orders.getOrder(guest, placed.id);
    await guest.write("token-of-a-new-visitor");
    expect((await shopware.orders.getOrder(guest, placed.id)).id).toBe(
      placed.id,
    );
    expect(placed.id).not.toBe(order.id);
    expect(await session.guestOrders.read()).not.toContain(placed.id);
  });
});
