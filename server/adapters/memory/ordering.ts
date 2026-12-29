import {
  deepFreeze,
  DomainError,
  type Address,
  type Cart,
  type CheckoutSelection,
  type Id,
  type Order,
  type Orderer,
  type PaymentMethod,
  type ShippingMethod,
} from "../../../shared/domain";
import type { BackendSession, CheckoutPort, OrderPort } from "../../ports";
import { guestOrders } from "../guestOrders";
import type { MemoryCart } from "./cart";

export type StoredOrderer = {
  customer: Orderer["customer"];
  billing: Address;
  delivery: Address;
};
/** `code` opens the order for the browser its guest ordered in. */
type StoredOrder = { owner: string; order: Order; code: string };

/**
 * The logged-in customers of the memory accounts (`customer.ts`), as the
 * checkout needs them: who orders for a session token (orders belong to
 * `owner`, so they outlive the session), and their addresses.
 */
export type MemoryAccountsView = Readonly<{
  ordererOf(
    token: string,
  ): (StoredOrderer & Readonly<{ owner: string }>) | undefined;
  /** Changes an address of the account; false when it is not the account's. */
  updateAddress(token: string, address: Address): boolean;
  /** The account id of a logged-in session token (the wishlist's owner). */
  customerOf(token: string): Id | undefined;
}>;

const notFound = (what: string, id: Id) =>
  new DomainError("not_found", `There is no such ${what}.`, { id });

const unauthenticated = () =>
  new DomainError("unauthenticated", "Ordering needs a guest or a customer.");

/**
 * The memory checkout and orders (ADR 0001, step 5): per session token
 * the selected methods, the guest and the placed orders, so the whole
 * guest flow (menu, cart, checkout, confirmation) runs without a shop
 * backend. Orders are made from the memory cart of the same token.
 */
export function createMemoryOrdering(options: {
  shippingMethods: readonly ShippingMethod[];
  paymentMethods: readonly PaymentMethod[];
  cart: MemoryCart;
  /** The checkout switch of the shop. */
  acceptsOrders: () => boolean;
  /** Refuses a wished moment (#694) by the shop's rules as they are now. */
  checkMoment?: (at: Date, shippingMethodId: Id | null) => void;
  /** At most this many sessions keep their checkout (oldest first out). */
  maxSessions?: number;
  /** The shop's country, for an address entered without one. */
  country?: string;
  /** The logged-in customers (read when asked: built after the checkout). */
  accounts?: () => MemoryAccountsView | undefined;
}): {
  checkout: Omit<CheckoutPort, "listShippingMethods">;
  orders: OrderPort;
  selectionOf: (token: string) => CheckoutSelection;
  /** Moves a session's selection to its new token (login, logout). */
  moveSelection: (from: string, to: string) => void;
  /** The guest of a session token, null without. */
  guestOf: (token: string) => Orderer["customer"] | null;
} {
  const maxSessions = options.maxSessions ?? 10_000;
  const shippingMethods = options.shippingMethods;
  const paymentMethods = deepFreeze(
    structuredClone([...options.paymentMethods]),
  );
  const defaults: CheckoutSelection = deepFreeze({
    shippingMethodId: shippingMethods[0]?.id ?? null,
    paymentMethodId:
      (paymentMethods.find((method) => method.preferred) ?? paymentMethods[0])
        ?.id ?? null,
  });
  const selections = new Map<string, CheckoutSelection>();
  const orderers = new Map<string, StoredOrderer>();
  const orders: StoredOrder[] = [];
  let nextNumber = 10000;

  const remember = <T>(map: Map<string, T>, token: string, value: T) => {
    map.delete(token);
    map.set(token, value);
    while (map.size > maxSessions) map.delete(map.keys().next().value!);
  };

  const selectionOf = (token: string) => selections.get(token) ?? defaults;

  /** The session's token, a new one for a visitor without. */
  async function tokenOf(session: BackendSession): Promise<string> {
    const token = await session.read();
    if (token) return token;
    const created = crypto.randomUUID();
    await session.write(created);
    return created;
  }

  const accountOf = (token: string | undefined) =>
    token ? options.accounts?.()?.ordererOf(token) : undefined;

  /**
   * Whose orders a session sees: the customer's, else its guest's. Who gives
   * their details again is a new guest, as in Shopware.
   */
  const ownerOf = (token: string | undefined) =>
    token
      ? (accountOf(token)?.owner ?? orderers.get(token)?.customer.id ?? token)
      : undefined;

  /** The session's customer, else its guest. */
  const storedOrdererOf = (token: string | undefined) =>
    accountOf(token) ?? (token ? orderers.get(token) : undefined);

  function ordererOf(token: string | undefined): Orderer | null {
    const stored = storedOrdererOf(token);
    return stored
      ? deepFreeze({
          customer: stored.customer,
          billingAddress: stored.billing,
          deliveryAddress: stored.delivery,
        })
      : null;
  }

  async function select(
    session: BackendSession,
    change: Partial<CheckoutSelection>,
  ): Promise<CheckoutSelection> {
    const token = await tokenOf(session);
    const next = deepFreeze({ ...selectionOf(token), ...change });
    remember(selections, token, next);
    return next;
  }

  function orderOf(token: string | undefined, orderId: Id): StoredOrder {
    const owner = ownerOf(token);
    const stored = orders.find(
      (entry) => entry.order.id === orderId && entry.owner === owner,
    );
    if (!owner || !stored) throw notFound("order", orderId);
    return stored;
  }

  function toOrder(
    cart: Cart,
    orderer: StoredOrderer,
    selection: CheckoutSelection,
    command: Parameters<CheckoutPort["placeOrder"]>[1],
  ): Order {
    const shipping = shippingMethods.find(
      (method) => method.id === selection.shippingMethodId,
    );
    const payment = paymentMethods.find(
      (method) => method.id === selection.paymentMethodId,
    );
    if (!shipping) {
      throw new DomainError(
        "shipping_method_blocked",
        "The shipping method cannot be used.",
      );
    }
    if (!payment) {
      throw new DomainError(
        "payment_method_blocked",
        "The payment method cannot be used.",
      );
    }
    const id = crypto.randomUUID().replaceAll("-", "");
    return deepFreeze({
      id,
      number: String(nextNumber++),
      placedAt: new Date().toISOString(),
      status: "open",
      paymentStatus: "open",
      fulfillment: shipping.fulfillment,
      wishedTime: command.wishedTime,
      ...(command.wishedAt?.isForLaterDay && { isForLaterDay: true as const }),
      shippingMethod: { id: shipping.id, name: shipping.name },
      paymentMethod: { id: payment.id, name: payment.name },
      lines: cart.lines.map((line, index) => ({
        id: `${id}-${index + 1}`,
        configuration: line.configuration,
        dishNumber: line.dishNumber,
        name: line.name,
        variant: line.variant,
        extras: line.extras.map(({ name, unitPrice }) => ({ name, unitPrice })),
        removedIngredients: line.removedIngredients,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        totalPrice: line.totalPrice,
      })),
      discounts: cart.discounts,
      subtotal: cart.subtotal,
      shippingCosts: cart.shippingCosts,
      total: cart.total,
      taxes: cart.taxes,
      taxIncluded: true,
      billingAddress: orderer.billing,
      deliveryAddress:
        shipping.fulfillment === "pickup" ? null : orderer.delivery,
      email: orderer.customer.email,
      note: command.note,
    });
  }

  const checkout: Omit<CheckoutPort, "listShippingMethods"> = {
    listPaymentMethods: async () => paymentMethods,

    getSelection: async (session) => {
      const token = await session?.read();
      return token ? selectionOf(token) : defaults;
    },

    selectShippingMethod: async (session, methodId) => {
      if (!shippingMethods.some((method) => method.id === methodId)) {
        throw new DomainError("invalid_value", "No such shipping method.", {
          value: methodId,
        });
      }
      return select(session, { shippingMethodId: methodId });
    },

    selectPaymentMethod: async (session, methodId) => {
      if (!paymentMethods.some((method) => method.id === methodId)) {
        throw new DomainError("invalid_value", "No such payment method.", {
          value: methodId,
        });
      }
      return select(session, { paymentMethodId: methodId });
    },

    getOrderer: async (session) => ordererOf(await session.read()),

    registerGuest: async (session, guest) => {
      const token = await tokenOf(session);
      const country = options.country ?? "DE";
      const billing: Address = deepFreeze({
        id: crypto.randomUUID(),
        ...structuredClone(guest.billingAddress),
        country: guest.billingAddress.country ?? country,
      });
      const delivery: Address = guest.deliveryAddress
        ? deepFreeze({
            id: crypto.randomUUID(),
            ...structuredClone(guest.deliveryAddress),
            country: guest.deliveryAddress.country ?? country,
          })
        : billing;
      remember(orderers, token, {
        customer: deepFreeze({
          id: crypto.randomUUID(),
          guest: true,
          email: guest.email,
          salutation: guest.salutation,
          firstName: guest.firstName,
          lastName: guest.lastName,
          phone: guest.billingAddress.phone,
          defaultBillingAddressId: billing.id,
          defaultDeliveryAddressId: delivery.id,
        }),
        billing,
        delivery,
      });
      await guestOrders.begin(session, guest.email);
      return ordererOf(token)!;
    },

    updateAddress: async (session, address) => {
      const token = await session.read();
      if (token && accountOf(token)) {
        if (
          !address.id ||
          !options.accounts?.()?.updateAddress(token, address)
        ) {
          throw notFound("address", address.id ?? "");
        }
        return ordererOf(token)!;
      }
      const stored = token ? orderers.get(token) : undefined;
      if (
        !token ||
        !stored ||
        !address.id ||
        (address.id !== stored.billing.id && address.id !== stored.delivery.id)
      ) {
        throw notFound("address", address.id ?? "");
      }
      const before =
        stored.billing.id === address.id ? stored.billing : stored.delivery;
      // a change without a salutation keeps the address's
      const changed = deepFreeze(
        structuredClone({
          ...address,
          salutation: address.salutation ?? before.salutation,
          country: address.country || before.country,
        }),
      );
      if (stored.billing.id === address.id) stored.billing = changed;
      if (stored.delivery.id === address.id) stored.delivery = changed;
      return ordererOf(token)!;
    },

    placeOrder: async (session, command) => {
      const token = await session.read();
      const orderer = storedOrdererOf(token);
      if (!token || !orderer) throw unauthenticated();
      const cart = options.cart.cartOf(token);
      if (!cart.lines.length) {
        throw new DomainError("cart_empty", "The cart holds nothing to order.");
      }
      if (!options.acceptsOrders()) {
        throw new DomainError(
          "ordering_closed",
          "The restaurant does not take orders now.",
        );
      }
      const selection = selectionOf(token);
      if (command.wishedAt) {
        options.checkMoment?.(
          new Date(command.wishedAt.at),
          selection.shippingMethodId,
        );
      }
      // changed by this very request: the guest has not seen it
      if (cart.messages.length) {
        throw new DomainError("dish_unavailable", "The cart has changed.");
      }
      const order = toOrder(cart, orderer, selection, command);
      const code = crypto.randomUUID();
      orders.push({ owner: ownerOf(token)!, order, code });
      options.cart.clear(token);
      const { wishedAt } = command;
      await guestOrders.keep(
        session,
        {
          id: order.id,
          placedAt: new Date(order.placedAt),
          dueAt: wishedAt?.isForLaterDay ? new Date(wishedAt.at) : null,
        },
        [code],
      );
      return order;
    },

    changePaymentMethod: async (session, orderId, paymentMethodId) => {
      const stored = orderOf(await session.read(), orderId);
      const payment = paymentMethods.find(
        (method) => method.id === paymentMethodId,
      );
      if (!payment) {
        throw new DomainError(
          "payment_method_blocked",
          "The payment method cannot be used.",
        );
      }
      stored.order = deepFreeze({
        ...stored.order,
        paymentMethod: { id: payment.id, name: payment.name },
      });
      return stored.order;
    },

    startPayment: async (session, orderId) => {
      orderOf(await session.read(), orderId);
      return deepFreeze({ redirectUrl: null });
    },
  };

  const orderPort: OrderPort = {
    getOrder: async (session, orderId) => {
      const owner = ownerOf(await session.read());
      const secret = await guestOrders.secretOf(session, orderId);
      const found = orders.find(({ order }) => order.id === orderId);
      if (found && found.owner === owner) return found.order;
      if (found && secret && found.code === secret[0]) {
        return deepFreeze({ ...found.order, isKeptInBrowser: true as const });
      }
      throw notFound("order", orderId);
    },

    listOrders: async (session, page = 1, limit = 10) => {
      const token = await session.read();
      if (!token || !storedOrdererOf(token)) throw unauthenticated();
      const owner = ownerOf(token);
      const own = orders
        .filter((entry) => entry.owner === owner)
        .map((entry) => entry.order)
        .reverse();
      return deepFreeze({
        orders: own.slice((page - 1) * limit, page * limit),
        total: own.length,
        page,
        limit,
      });
    },
  };

  const moveSelection = (from: string, to: string) => {
    const selection = selections.get(from);
    selections.delete(from);
    if (selection) remember(selections, to, selection);
  };

  return {
    checkout,
    orders: orderPort,
    selectionOf,
    moveSelection,
    guestOf: (token) => orderers.get(token)?.customer ?? null,
  };
}
