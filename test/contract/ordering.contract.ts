import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  dishConfiguration,
  isDomainError,
  openingInterval,
  timeZone,
  zonedDateTime,
  wishedTime,
  type Address,
  type DishConfiguration,
  type GuestDetails,
  type Order,
  type ShownOrder,
  type Weekday,
} from "../../shared/domain";
import {
  createOrderPlacement,
  type PlacementGates,
} from "../../server/utils/orderPlacement";
import type { Backend, PlaceOrderCommand } from "../../server/ports";
import {
  CHEESE,
  COLA,
  LARGE,
  MARGHERITA,
  OLIVES,
  PIZZERIA,
  SALAMI,
  TOMATO,
  testSession,
  type CartScenario,
} from "./cart.contract";
import type { ShippingMethodScenario } from "./checkout.contract";

/**
 * Ordering (ADR 0001, step 5): the visitor's checkout (selected methods,
 * who orders, placing the order, payment) and the placed orders, on one
 * backend, since an order is made from the cart the same backend holds.
 */
export type OrderingScenario = Readonly<{
  cart: CartScenario;
  /** In the shop's order; the first one is selected for a new visitor. */
  shippingMethods: readonly ShippingMethodScenario[];
  /** In the shop's order; `preferred` is the shop's default. */
  paymentMethods: readonly Readonly<{
    id: string;
    name: string;
    description: string | null;
    preferred: boolean;
  }>[];
  /** The backend refuses every order (ordering paused). */
  orderingClosed?: boolean;
}>;

export type BackendFixture<Scenario> = Readonly<{
  adapter: string;
  create: (scenario: Scenario) => Backend | Promise<Backend>;
}>;

export const DELIVERY = "c1d2e3f4a5b64c7d8e9f0a1b2c3d4e5f";
export const PICKUP = "d2e3f4a5b6c74d8e9f0a1b2c3d4e5f6a";
export const CASH = "e3f4a5b6c7d84e9f0a1b2c3d4e5f6a7b";
export const CARD = "f4a5b6c7d8e94f0a1b2c3d4e5f6a7b8c";

export const RESTAURANT: OrderingScenario = {
  cart: PIZZERIA,
  shippingMethods: [
    {
      id: DELIVERY,
      name: "Lieferung",
      description: null,
      fulfillment: "delivery",
      leadTimeMinutes: 30,
    },
    {
      id: PICKUP,
      name: "Abholung",
      description: null,
      fulfillment: "pickup",
      leadTimeMinutes: 15,
    },
  ],
  paymentMethods: [
    {
      id: CASH,
      name: "Barzahlung",
      description: "Bar bei Übergabe",
      preferred: true,
    },
    { id: CARD, name: "Kartenzahlung", description: null, preferred: false },
  ],
};

const address = (
  overrides: Partial<Omit<Address, "id">> = {},
): Omit<Address, "id"> => ({
  salutation: null,
  firstName: "Max",
  lastName: "Muster",
  company: null,
  department: null,
  street: "Musterstraße 1",
  additionalLine: null,
  postalCode: "12345",
  city: "Musterstadt",
  country: "DE",
  phone: "0123456789",
  ...overrides,
});

export const GUEST: GuestDetails = {
  email: "max@example.com",
  salutation: null,
  firstName: "Max",
  lastName: "Muster",
  business: false,
  billingAddress: address(),
  deliveryAddress: null,
};

export const STOREFRONT_URL = "https://shop.example.com";

/** 18:40 on the day the scenario's orders are placed. */
/** When the orders of the contract are placed (17:00 in Berlin). */
export const ORDERED_AT = Date.parse("2026-11-21T16:00:00Z");
export const WISHED = wishedTime("2026-11-21", "18:40");

export const command = (
  overrides: Partial<PlaceOrderCommand> = {},
): PlaceOrderCommand => ({
  wishedTime: WISHED,
  fulfillment: "delivery",
  note: null,
  ...overrides,
});

async function rejection(call: () => Promise<unknown>): Promise<unknown> {
  try {
    await call();
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to fail");
}

const euros = (value: { amountMinor: number }) => value.amountMinor / 100;

/** A guest with a cart: a configured Margherita, a large Salami, two colas. */
async function guestWithCart(backend: Backend, guest: GuestDetails = GUEST) {
  const session = testSession();
  await backend.cart.addLine(
    session,
    dishConfiguration({
      dishId: MARGHERITA,
      extraIds: [CHEESE],
      removedIngredientIds: [TOMATO],
    }),
    1,
  );
  await backend.cart.addLine(
    session,
    dishConfiguration({ dishId: SALAMI, variantId: LARGE }),
    1,
  );
  await backend.cart.addLine(session, dishConfiguration({ dishId: COLA }), 2);
  await backend.checkout.registerGuest(session, guest, STOREFRONT_URL);
  return session;
}

const lineSummary = (order: Order) =>
  order.lines.map((line) => ({
    dish: line.configuration.dishId,
    variant: line.configuration.variantId,
    extraIds: line.configuration.extraIds,
    removedIds: line.configuration.removedIngredientIds,
    number: line.dishNumber,
    name: line.name,
    extras: line.extras.map((extra) => [extra.name, euros(extra.unitPrice)]),
    removed: line.removedIngredients,
    quantity: line.quantity,
    unit: euros(line.unitPrice),
    total: euros(line.totalPrice),
  }));

export function runOrderingContract(
  fixtures: readonly BackendFixture<OrderingScenario>[],
): void {
  for (const fixture of fixtures) {
    describe(`ordering contract [${fixture.adapter}]`, () => {
      const given = async (scenario: OrderingScenario = RESTAURANT) =>
        fixture.create(scenario);
      orderingSuite(given);
    });
  }
}

function orderingSuite(
  given: (scenario?: OrderingScenario) => Promise<Backend>,
): void {
  describe("methods", () => {
    it("gives a new visitor the shop's default methods without a session", async () => {
      const backend = await given();
      const session = testSession();
      expect(await backend.checkout.getSelection(session)).toEqual({
        shippingMethodId: DELIVERY,
        paymentMethodId: CASH,
      });
      expect(await backend.checkout.getSelection()).toEqual({
        shippingMethodId: DELIVERY,
        paymentMethodId: CASH,
      });
      expect(session.state()).toBeUndefined();
    });

    it("selects shipping and payment methods for this visitor only", async () => {
      const backend = await given();
      const visitor = testSession();
      const other = testSession();
      await backend.cart.addLine(other, dishConfiguration({ dishId: COLA }), 1);
      expect(
        await backend.checkout.selectShippingMethod(visitor, PICKUP),
      ).toEqual({ shippingMethodId: PICKUP, paymentMethodId: CASH });
      expect(await backend.checkout.selectPaymentMethod(visitor, CARD)).toEqual(
        { shippingMethodId: PICKUP, paymentMethodId: CARD },
      );
      expect(await backend.checkout.getSelection(visitor)).toEqual({
        shippingMethodId: PICKUP,
        paymentMethodId: CARD,
      });
      expect(await backend.checkout.getSelection(other)).toEqual({
        shippingMethodId: DELIVERY,
        paymentMethodId: CASH,
      });
      // the cart follows the selection
      const cart = await backend.cart.addLine(
        visitor,
        dishConfiguration({ dishId: COLA }),
        1,
      );
      expect(cart.shippingMethodId).toBe(PICKUP);
      expect(cart.paymentMethodId).toBe(CARD);
    });

    it("refuses a method the shop does not have", async () => {
      const backend = await given();
      const error = await rejection(() =>
        backend.checkout.selectShippingMethod(
          testSession(),
          "00000000000000000000000000000000",
        ),
      );
      expect(isDomainError(error, "invalid_value")).toBe(true);
      const payment = await rejection(() =>
        backend.checkout.selectPaymentMethod(
          testSession(),
          "00000000000000000000000000000000",
        ),
      );
      expect(isDomainError(payment, "invalid_value")).toBe(true);
    });

    it("lists the payment methods in the shop's order with its default", async () => {
      const backend = await given();
      const methods = await backend.checkout.listPaymentMethods(testSession());
      expect(
        methods.map(({ id, name, description, preferred, redirects }) => ({
          id,
          name,
          description,
          preferred,
          redirects,
        })),
      ).toEqual([
        {
          id: CASH,
          name: "Barzahlung",
          description: "Bar bei Übergabe",
          preferred: true,
          redirects: false,
        },
        {
          id: CARD,
          name: "Kartenzahlung",
          description: null,
          preferred: false,
          redirects: false,
        },
      ]);
      expect(
        (await backend.checkout.listPaymentMethods()).map((m) => m.name),
      ).toEqual(["Barzahlung", "Kartenzahlung"]);
    });
  });

  describe("guest", () => {
    it("has no orderer before the guest's details are known", async () => {
      const backend = await given();
      expect(await backend.checkout.getOrderer(testSession())).toBeNull();
    });

    it("makes the visitor a guest who keeps the cart", async () => {
      const backend = await given();
      const session = testSession();
      await backend.cart.addLine(
        session,
        dishConfiguration({ dishId: COLA }),
        1,
      );
      const orderer = await backend.checkout.registerGuest(
        session,
        GUEST,
        STOREFRONT_URL,
      );
      expect(orderer.customer).toMatchObject({
        guest: true,
        email: "max@example.com",
        firstName: "Max",
        lastName: "Muster",
      });
      const { id, ...billing } = orderer.billingAddress;
      expect(id).toBeTruthy();
      expect(billing).toEqual(address());
      // one address for billing and delivery
      expect(orderer.deliveryAddress).toEqual(orderer.billingAddress);
      expect(await backend.checkout.getOrderer(session)).toEqual(orderer);
      expect((await backend.cart.getCart(session)).lines).toHaveLength(1);
      expect(await backend.checkout.getOrderer(testSession())).toBeNull();
    });

    it("keeps a business address and another delivery address", async () => {
      const backend = await given();
      const session = testSession();
      const orderer = await backend.checkout.registerGuest(
        session,
        {
          ...GUEST,
          business: true,
          billingAddress: address({
            company: "Muster GmbH",
            department: "Einkauf",
            additionalLine: "3. OG",
          }),
          deliveryAddress: address({
            firstName: "Erika",
            street: "Nebenweg 2",
            phone: "0987654321",
          }),
        },
        STOREFRONT_URL,
      );
      expect(orderer.billingAddress).toMatchObject({
        company: "Muster GmbH",
        department: "Einkauf",
        additionalLine: "3. OG",
      });
      expect(orderer.deliveryAddress).toMatchObject({
        firstName: "Erika",
        street: "Nebenweg 2",
        phone: "0987654321",
      });
      expect(orderer.deliveryAddress.id).not.toBe(orderer.billingAddress.id);
    });

    it("changes an address of the orderer, not one of another", async () => {
      const backend = await given();
      const session = testSession();
      const orderer = await backend.checkout.registerGuest(
        session,
        GUEST,
        STOREFRONT_URL,
      );
      const changed = await backend.checkout.updateAddress(session, {
        ...orderer.billingAddress,
        street: "Neue Straße 5",
        phone: "0111222333",
      });
      expect(changed.billingAddress.street).toBe("Neue Straße 5");
      expect(changed.billingAddress.phone).toBe("0111222333");
      expect(changed.billingAddress.id).toBe(orderer.billingAddress.id);

      const other = testSession();
      await backend.checkout.registerGuest(other, GUEST, STOREFRONT_URL);
      const error = await rejection(() =>
        backend.checkout.updateAddress(other, orderer.billingAddress),
      );
      expect(isDomainError(error, "not_found")).toBe(true);
    });
  });

  describe("addresses", () => {
    it("keeps a salutation that a change sets, and one it leaves out", async () => {
      const backend = await given();
      const session = testSession();
      const orderer = await backend.checkout.registerGuest(
        session,
        GUEST,
        STOREFRONT_URL,
      );
      const set = await backend.checkout.updateAddress(session, {
        ...orderer.billingAddress,
        salutation: "mr",
      });
      expect(set.billingAddress.salutation).toBe("mr");
      const kept = await backend.checkout.updateAddress(session, {
        ...set.billingAddress,
        salutation: null,
        street: "Neue Straße 5",
      });
      expect(kept.billingAddress.salutation).toBe("mr");
      expect(kept.billingAddress.street).toBe("Neue Straße 5");
    });

    it("puts an address without a country in the shop's country", async () => {
      const backend = await given();
      const orderer = await backend.checkout.registerGuest(
        testSession(),
        {
          ...GUEST,
          billingAddress: { ...GUEST.billingAddress, country: null },
        },
        STOREFRONT_URL,
      );
      expect(orderer.billingAddress.country).toBe("DE");
    });
  });

  describe("placing an order", () => {
    it("knows the day of an order for a later day (#694)", async () => {
      const backend = await given();
      const session = await guestWithCart(backend);
      const at = new Date(Date.now() + 3 * 86_400_000);
      at.setUTCHours(17, 30, 0, 0);
      const { date, time } = zonedDateTime(at, timeZone("Europe/Berlin"));
      const order = await backend.checkout.placeOrder(
        session,
        command({
          wishedTime: wishedTime(date, time),
          wishedAt: { at: at.toISOString(), isForLaterDay: true },
          note: "Bitte klingeln",
        }),
      );
      expect(order).toMatchObject({
        wishedTime: { date, time },
        isForLaterDay: true,
        note: "Bitte klingeln",
      });
      expect(await backend.orders.getOrder(session, order.id)).toEqual(order);
    });

    it("places the cart with its dish configurations, prices and wished time", async () => {
      const backend = await given();
      const session = await guestWithCart(backend);
      await backend.checkout.selectShippingMethod(session, PICKUP);
      await backend.cart.applyVoucher(session, "WILLKOMMEN");

      const order = await backend.checkout.placeOrder(
        session,
        command({ fulfillment: "pickup" }),
      );

      expect(order.number).toMatch(/\S/);
      expect(Number.isNaN(Date.parse(order.placedAt))).toBe(false);
      expect(order.status).toBe("open");
      expect(order.paymentStatus).toBe("open");
      expect(order.fulfillment).toBe("pickup");
      expect(order.wishedTime).toEqual(WISHED);
      expect(order.note).toBeNull();
      expect(order.shippingMethod).toEqual({ id: PICKUP, name: "Abholung" });
      expect(order.paymentMethod).toEqual({ id: CASH, name: "Barzahlung" });
      expect(order.email).toBe("max@example.com");
      expect(order.billingAddress).toMatchObject(address());
      expect(order.deliveryAddress).toBeNull();
      expect(lineSummary(order)).toEqual([
        {
          dish: MARGHERITA,
          variant: null,
          extraIds: [CHEESE],
          removedIds: [TOMATO],
          number: "21",
          name: "Pizza Margherita",
          extras: [["Extra Käse", 1.5]],
          removed: ["Tomaten"],
          quantity: 1,
          unit: 11,
          total: 11,
        },
        {
          dish: SALAMI,
          variant: LARGE,
          extraIds: [],
          removedIds: [],
          number: "22G",
          name: "Pizza Salami",
          extras: [],
          removed: [],
          quantity: 1,
          unit: 12.5,
          total: 12.5,
        },
        {
          dish: COLA,
          variant: null,
          extraIds: [],
          removedIds: [],
          number: "80",
          name: "Cola 0,33 l",
          extras: [],
          removed: [],
          quantity: 2,
          unit: 3,
          total: 6,
        },
      ]);
      expect(
        order.discounts.map((discount) => [
          discount.code,
          euros(discount.amount),
        ]),
      ).toEqual([["WILLKOMMEN", -2]]);
      expect(euros(order.subtotal)).toBe(27.5);
      expect(euros(order.total)).toBe(27.5 + euros(order.shippingCosts));
      expect(order.total.currency).toBe("EUR");
      expect(order.taxIncluded).toBe(true);

      // the cart is empty afterwards
      expect((await backend.cart.getCart(session)).lines).toEqual([]);
    });

    /** What an order of these dishes, added one after the other, holds. */
    const orderedDishes = async (
      extras: CartScenario["dishes"][number]["extras"],
      configurations: readonly DishConfiguration[],
    ) => {
      const backend = await given({
        ...RESTAURANT,
        cart: {
          ...PIZZERIA,
          dishes: PIZZERIA.dishes.map((dish) =>
            dish.id === COLA ? dish : { ...dish, extras },
          ),
        },
      });
      const session = testSession();
      for (const configuration of configurations) {
        await backend.cart.addLine(session, configuration, 1);
      }
      await backend.checkout.registerGuest(session, GUEST, STOREFRONT_URL);
      const order = await backend.checkout.placeOrder(session, command());
      return order.lines.map((line) => [
        line.name,
        line.extras.map((extra) => extra.name),
      ]);
    };

    it("keeps the extras two dishes share at both dishes", async () => {
      const [margherita] = PIZZERIA.dishes;
      expect(
        await orderedDishes(margherita!.extras, [
          dishConfiguration({
            dishId: MARGHERITA,
            extraIds: [CHEESE, OLIVES],
          }),
          dishConfiguration({
            dishId: SALAMI,
            variantId: LARGE,
            extraIds: [CHEESE, OLIVES],
          }),
        ]),
      ).toEqual([
        ["Pizza Margherita", ["Extra Käse", "Oliven"]],
        ["Pizza Salami", ["Extra Käse", "Oliven"]],
      ]);
    });

    const cola = { id: COLA, number: "80", name: "Cola 0,33 l", price: 3 };
    const single = dishConfiguration({ dishId: COLA });
    const withCola = dishConfiguration({
      dishId: MARGHERITA,
      extraIds: [COLA],
    });

    it("keeps an article ordered on its own first and then as an extra", async () => {
      expect(await orderedDishes([cola], [single, withCola])).toEqual([
        ["Cola 0,33 l", []],
        ["Pizza Margherita", ["Cola 0,33 l"]],
      ]);
    });

    it("keeps an article ordered as an extra first and then on its own", async () => {
      expect(await orderedDishes([cola], [withCola, single])).toEqual([
        ["Pizza Margherita", ["Cola 0,33 l"]],
        ["Cola 0,33 l", []],
      ]);
    });

    it("delivers to the guest's delivery address", async () => {
      const backend = await given();
      const session = await guestWithCart(backend, {
        ...GUEST,
        deliveryAddress: address({ street: "Nebenweg 2" }),
      });
      const order = await backend.checkout.placeOrder(session, command());
      expect(order.fulfillment).toBe("delivery");
      expect(order.shippingMethod.id).toBe(DELIVERY);
      expect(order.deliveryAddress?.street).toBe("Nebenweg 2");
      expect(order.billingAddress.street).toBe("Musterstraße 1");
    });

    it("keeps the guest's note apart from the wished time", async () => {
      const backend = await given();
      const session = await guestWithCart(backend);
      const order = await backend.checkout.placeOrder(
        session,
        command({ note: "Bitte klingeln" }),
      );
      expect(order.wishedTime).toEqual(WISHED);
      expect(order.note).toBe("Bitte klingeln");
    });

    it("refuses an empty cart", async () => {
      const backend = await given();
      const session = testSession();
      await backend.checkout.registerGuest(session, GUEST, STOREFRONT_URL);
      const error = await rejection(() =>
        backend.checkout.placeOrder(session, command()),
      );
      expect(isDomainError(error, "cart_empty")).toBe(true);
    });

    it("needs a guest or customer", async () => {
      const backend = await given();
      const session = testSession();
      await backend.cart.addLine(
        session,
        dishConfiguration({ dishId: COLA }),
        1,
      );
      const error = await rejection(() =>
        backend.checkout.placeOrder(session, command()),
      );
      expect(isDomainError(error, "unauthenticated")).toBe(true);
      expect((await backend.cart.getCart(session)).lines).toHaveLength(1);
    });

    it("reports that the restaurant does not take orders and keeps the cart", async () => {
      const backend = await given({ ...RESTAURANT, orderingClosed: true });
      const session = await guestWithCart(backend);
      const error = await rejection(() =>
        backend.checkout.placeOrder(session, command()),
      );
      expect(isDomainError(error, "ordering_closed")).toBe(true);
      expect((await backend.cart.getCart(session)).lines).toHaveLength(3);
      const orders = await backend.orders.listOrders(session);
      expect(orders.total).toBe(0);
    });

    it("starts the payment of a method without redirect", async () => {
      const backend = await given();
      const session = await guestWithCart(backend);
      const order = await backend.checkout.placeOrder(session, command());
      expect(
        await backend.checkout.startPayment(session, order.id, {
          success: `${STOREFRONT_URL}/bestellung/${order.id}/erfolg`,
          failure: `${STOREFRONT_URL}/bestellung/${order.id}/fehler`,
        }),
      ).toEqual({ redirectUrl: null });
    });

    it("switches the payment method of a placed order", async () => {
      const backend = await given();
      const session = await guestWithCart(backend);
      const order = await backend.checkout.placeOrder(session, command());
      const changed = await backend.checkout.changePaymentMethod(
        session,
        order.id,
        CARD,
      );
      expect(changed.paymentMethod).toEqual({
        id: CARD,
        name: "Kartenzahlung",
      });
      expect(changed.id).toBe(order.id);
    });

    it("answers values a caller cannot change", async () => {
      const backend = await given();
      const session = await guestWithCart(backend);
      const order = await backend.checkout.placeOrder(session, command());
      expect(Object.isFrozen(order)).toBe(true);
      expect(Object.isFrozen(order.lines[0])).toBe(true);
      expect(Object.isFrozen(order.lines[0]?.configuration)).toBe(true);
      const orderer = await backend.checkout.getOrderer(session);
      expect(Object.isFrozen(orderer)).toBe(true);
      expect(
        Object.isFrozen(await backend.checkout.listPaymentMethods(session)),
      ).toBe(true);
    });
  });

  // the storefront compares the cart it is about to order with what the
  // guest's page showed (#606)
  describe("an order as the guest saw it", () => {
    const gates: PlacementGates = {
      acceptsOrders: async () => true,
      schedule: async () => ({
        timeZone: timeZone("Europe/Berlin"),
        openingHours: {
          intervals: ([1, 2, 3, 4, 5, 6, 7] as Weekday[]).map((weekday) => ({
            weekday,
            interval: openingInterval("11:00", "22:00"),
          })),
        },
        holidays: [],
      }),
      shippingMethods: async () => [],
    };

    async function checkout() {
      const backend = await given();
      const session = await guestWithCart(backend);
      const { total, shippingMethodId, paymentMethodId } =
        await backend.cart.getCart(session);
      const placement = createOrderPlacement({
        // 17:00 in Berlin
        now: () => new Date("2026-11-21T16:00:00Z"),
      });
      let presses = 0;
      return {
        backend,
        session,
        shown: { total, shippingMethodId, paymentMethodId },
        orders: async () =>
          (await backend.orders.listOrders(session)).orders.length,
        press: (shown: ShownOrder | null) =>
          placement.place({
            backend,
            session,
            visitorKey: "visitor-1",
            gates,
            urls: () => ({ success: "s", failure: "f" }),
            input: {
              attemptId: `attempt-000${++presses}`,
              wishedTime: WISHED,
              note: null,
              shown,
            },
          }),
      };
    }

    it("is placed at the total and by the methods shown", async () => {
      const { shown, press } = await checkout();
      expect(shown.shippingMethodId).toBe(DELIVERY);
      expect(shown.paymentMethodId).toBe(CASH);
      const { order } = await press(shown);
      expect(order.total).toEqual(shown.total);
      expect(order.shippingMethod.id).toBe(DELIVERY);
      expect(order.paymentMethod.id).toBe(CASH);
    });

    it.each([
      [
        "shipping method",
        "shippingMethodId",
        (backend: Backend, session: ReturnType<typeof testSession>) =>
          backend.checkout.selectShippingMethod(session, PICKUP),
      ],
      [
        "payment method",
        "paymentMethodId",
        (backend: Backend, session: ReturnType<typeof testSession>) =>
          backend.checkout.selectPaymentMethod(session, CARD),
      ],
      [
        "total",
        "total",
        (backend: Backend, session: ReturnType<typeof testSession>) =>
          backend.cart.addLine(
            session,
            dishConfiguration({ dishId: SALAMI, variantId: LARGE }),
            1,
          ),
      ],
    ])(
      "is refused when the %s was changed elsewhere, and placed once shown",
      async (_, field, change) => {
        const { backend, session, shown, press, orders } = await checkout();
        await change(backend, session);
        const error = await rejection(() => press(shown));
        expect(isDomainError(error, "order_not_as_shown")).toBe(true);
        expect((error as { details?: unknown }).details).toEqual({
          differs: [field],
        });
        expect(await orders()).toBe(0);

        const now = await backend.cart.getCart(session);
        expect(now.lines.length).toBeGreaterThan(0);
        const { order } = await press({
          total: now.total,
          shippingMethodId: now.shippingMethodId,
          paymentMethodId: now.paymentMethodId,
        });
        expect(order.total).toEqual(now.total);
        expect(await orders()).toBe(1);
      },
    );

    it("is placed when the request does not say what was shown", async () => {
      const { backend, session, press } = await checkout();
      await backend.checkout.selectShippingMethod(session, PICKUP);
      expect((await press(null)).order.shippingMethod.id).toBe(PICKUP);
    });
  });

  describe("orders", () => {
    it("opens the session's order by id, never another visitor's", async () => {
      const backend = await given();
      const session = await guestWithCart(backend);
      const placed = await backend.checkout.placeOrder(session, command());

      const read = await backend.orders.getOrder(session, placed.id);
      expect(read).toEqual(placed);

      const stranger = await guestWithCart(backend, {
        ...GUEST,
        email: "erika@example.com",
      });
      const foreign = await rejection(() =>
        backend.orders.getOrder(stranger, placed.id),
      );
      expect(isDomainError(foreign, "not_found")).toBe(true);
      const visitor = await rejection(() =>
        backend.orders.getOrder(testSession(), placed.id),
      );
      expect(isDomainError(visitor, "not_found")).toBe(true);
      const unknown = await rejection(() =>
        backend.orders.getOrder(session, "0123456789abcdef0123456789abcdef"),
      );
      expect(isDomainError(unknown, "not_found")).toBe(true);
    });

    // a backend forgets a guest long before a later day (#700); the clock
    // stands at the day the fake orders are placed on
    describe("of a guest the backend has forgotten", () => {
      const DAY_MS = 86_400_000;
      beforeEach(() => {
        vi.useFakeTimers({ toFake: ["Date"], now: ORDERED_AT });
      });
      afterEach(() => {
        vi.useRealTimers();
      });

      /** Another visitor's session, or one the backend no longer knows. */
      const forget = (session: ReturnType<typeof testSession>) =>
        session.write("a-visitor-the-backend-does-not-know");
      const isHidden = async (
        backend: Backend,
        session: ReturnType<typeof testSession>,
        orderId: string,
      ) =>
        isDomainError(
          await rejection(() => backend.orders.getOrder(session, orderId)),
          "not_found",
        );

      async function placed(orderCommand = command()) {
        const backend = await given();
        const session = await guestWithCart(backend);
        const order = await backend.checkout.placeOrder(session, orderCommand);
        return { backend, session, order };
      }

      it("stays readable in the browser it was placed in, and only there", async () => {
        const { backend, session, order } = await placed();
        // while the backend knows the guest, it is an order like any other
        expect(await backend.orders.getOrder(session, order.id)).toEqual(order);
        await forget(session);
        expect(await backend.orders.getOrder(session, order.id)).toEqual({
          ...order,
          isKeptInBrowser: true,
        });
        // the id alone, with and without a session
        const other = testSession();
        expect(await isHidden(backend, other, order.id)).toBe(true);
        await forget(other);
        expect(await isHidden(backend, other, order.id)).toBe(true);
      });

      it("opens nothing else: no list, no guest, no payment", async () => {
        const { backend, session, order } = await placed();
        await forget(session);
        expect(await backend.checkout.getOrderer(session)).toBeNull();
        expect(await backend.customer.getCustomer(session)).toBeNull();
        const list = await rejection(() => backend.orders.listOrders(session));
        expect(isDomainError(list, "unauthenticated")).toBe(true);
        const payment = await rejection(() =>
          backend.checkout.startPayment(session, order.id, {
            success: STOREFRONT_URL,
            failure: STOREFRONT_URL,
          }),
        );
        expect(isDomainError(payment, "not_found")).toBe(true);
      });

      it("does not open another guest's order", async () => {
        const { backend, session, order } = await placed();
        const other = await guestWithCart(backend, {
          ...GUEST,
          email: "erika@example.com",
        });
        const theirs = await backend.checkout.placeOrder(other, command());
        await forget(session);
        await forget(other);
        expect(await isHidden(backend, session, theirs.id)).toBe(true);
        expect(await isHidden(backend, other, order.id)).toBe(true);
      });

      it("ends a day after the order was due, 14 days ahead at most", async () => {
        const later = ORDERED_AT + 14 * DAY_MS;
        const wished = zonedDateTime(
          new Date(later),
          timeZone("Europe/Berlin"),
        );
        const { backend, session, order } = await placed(
          command({
            wishedTime: wishedTime(wished.date, wished.time),
            wishedAt: {
              at: new Date(later).toISOString(),
              isForLaterDay: true,
            },
          }),
        );
        await forget(session);
        vi.setSystemTime(later + DAY_MS - 60_000);
        expect((await backend.orders.getOrder(session, order.id)).id).toBe(
          order.id,
        );
        vi.setSystemTime(later + DAY_MS + 60_000);
        expect(await isHidden(backend, session, order.id)).toBe(true);
      });

      it.each([
        ["at once", false],
        ["after the backend has forgotten the first guest", true],
      ])("ends when another guest orders here, %s", async (_, isLater) => {
        const { backend, session, order } = await placed();
        if (isLater) await forget(session);
        await backend.checkout.registerGuest(
          session,
          { ...GUEST, email: "erika@example.com" },
          STOREFRONT_URL,
        );
        expect(await isHidden(backend, session, order.id)).toBe(true);
        await forget(session);
        expect(await isHidden(backend, session, order.id)).toBe(true);
      });

      it("stays readable when the same guest orders again, however the address is written", async () => {
        const { backend, session, order } = await placed();
        await forget(session);
        await backend.checkout.registerGuest(
          session,
          { ...GUEST, email: ` ${GUEST.email.toUpperCase()} ` },
          STOREFRONT_URL,
        );
        expect((await backend.orders.getOrder(session, order.id)).id).toBe(
          order.id,
        );
      });

      it("a new order always has its proof; those wished the latest make room", async () => {
        const inDays = (days: number) => {
          const at = new Date(Date.now() + days * DAY_MS);
          const wished = zonedDateTime(at, timeZone("Europe/Berlin"));
          return command({
            wishedTime: wishedTime(wished.date, wished.time),
            wishedAt: { at: at.toISOString(), isForLaterDay: true },
          });
        };
        const { backend, session, order } = await placed(inDays(14));
        const ids = [order.id];
        const place = async (orderCommand: ReturnType<typeof command>) => {
          await backend.cart.addLine(
            session,
            dishConfiguration({ dishId: COLA }),
            1,
          );
          ids.push(
            (await backend.checkout.placeOrder(session, orderCommand)).id,
          );
        };
        // the cookie is full: the next due stay, those far ahead go
        for (let days = 13; days >= 2; days--) await place(inDays(days));
        await place(inDays(14));
        await forget(session);
        const shown = (id: string) =>
          backend.orders.getOrder(session, id).then(
            () => true,
            () => false,
          );
        expect(await shown(ids[13]!)).toBe(true); // the new one, due last
        expect(await shown(ids[12]!)).toBe(true); // due first
        expect(await shown(ids[0]!)).toBe(false);
        expect(await shown(ids[1]!)).toBe(false);
      });

      it("keeps what the cookie has room for: orders already over go first", async () => {
        const { backend, session, order } = await placed();
        const ids = [order.id];
        for (let i = 0; i < 20; i++) {
          // the first one is over by the second round, and still readable
          vi.setSystemTime(Date.now() + (i ? 60_000 : 1.5 * DAY_MS));
          await backend.cart.addLine(
            session,
            dishConfiguration({ dishId: COLA }),
            1,
          );
          ids.push((await backend.checkout.placeOrder(session, command())).id);
        }
        const kept = (await session.guestOrders.read())!;
        expect(JSON.stringify(kept).length).toBeLessThanOrEqual(1000);
        await forget(session);
        expect((await backend.orders.getOrder(session, ids.at(-1)!)).id).toBe(
          ids.at(-1),
        );
        expect(await isHidden(backend, session, ids[0]!)).toBe(true);
      });
    });

    it("orders the dishes of an earlier order again as they were (#674)", async () => {
      const backend = await given();
      const session = await guestWithCart(backend);
      const order = await backend.checkout.placeOrder(session, command());
      const [stored] = (await backend.orders.listOrders(session)).orders;
      expect(
        stored!.lines.map((line) => line.variant.map(({ option }) => option)),
      ).toEqual([[], ["Groß 40 cm"], []]);

      const offers = await backend.cart.checkReorder(stored!.lines);
      const cart = await backend.cart.addLines(
        session,
        offers.map((offer, index) => {
          if (offer.problem) throw new Error(offer.problem);
          return {
            configuration: offer.configuration,
            quantity: stored!.lines[index]!.quantity,
          };
        }),
      );

      const again = (lines: Order["lines"] | typeof cart.lines) =>
        lines.map((line) => ({
          configuration: line.configuration,
          extras: line.extras.map(({ name }) => name),
          removed: line.removedIngredients,
          variant: line.variant,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
        }));
      expect(again(cart.lines)).toEqual(again(order.lines));
    });

    it("lists the session's orders, newest first", async () => {
      const backend = await given();
      const session = await guestWithCart(backend);
      const first = await backend.checkout.placeOrder(session, command());
      await backend.cart.addLine(
        session,
        dishConfiguration({ dishId: COLA }),
        1,
      );
      const second = await backend.checkout.placeOrder(session, command());

      const page = await backend.orders.listOrders(session, 1, 10);
      expect(page.total).toBe(2);
      expect(page.orders.map((order) => order.id)).toEqual([
        second.id,
        first.id,
      ]);
      expect(first.number).not.toBe(second.number);
      const newest = await backend.orders.listOrders(session, 1, 1);
      expect(newest.orders.map((order) => order.id)).toEqual([second.id]);
    });

    it("lists no orders without a guest or customer", async () => {
      const backend = await given();
      const error = await rejection(() =>
        backend.orders.listOrders(testSession()),
      );
      expect(isDomainError(error, "unauthenticated")).toBe(true);
    });
  });
}
