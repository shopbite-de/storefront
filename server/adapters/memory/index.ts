/**
 * The memory adapter (ADR 0001): the whole backend in process memory,
 * seeded with the demo restaurant. It proves the ports can be served
 * without Shopware and backs the contract tests; `shopBite.backend:
 * "memory"` runs the storefront on it (ports not implemented yet answer
 * `not_implemented`).
 */
import {
  deepFreeze,
  DomainError,
  sortOpeningHours,
  timeZone,
  zonedDateTime,
  type CheckoutSelection,
} from "../../../shared/domain";
import { kitchenMinutes } from "../../../app/utils/leadTime";
import { decideWish } from "../../../app/utils/orderDays";
import type { Backend, CheckoutPort, ShopPort } from "../../ports";
import { createMemoryCart } from "./cart";
import { createMemoryCatalog } from "./catalog";
import { createMemoryContact, type MemoryContactMessage } from "./contact";
import { createMemoryCustomer, type MemoryMail } from "./customer";
import { createMemoryNavigation } from "./navigation";
import { createMemoryOrdering, type MemoryAccountsView } from "./ordering";
import {
  createMemoryReservations,
  type MemoryReservationDesk,
} from "./reservations";
import type { BackendRuntimeConfig } from "../runtimeConfig";
import { demoSeed, type MemorySeed } from "./seed";
import { createMemoryWishlist } from "./wishlist";
import { shopLocale } from "#shopbite-locale";
import type { PathTable } from "../../../i18n/shopLocale";

export { demoSeed, type MemorySeed } from "./seed";
export type { MemoryCatalog, MemoryDish, MemoryVariant } from "./catalog";
export type { MemoryVoucher } from "./cart";
export type { MemoryNavigation } from "./navigation";
export type { MemoryMail } from "./customer";
export type { MemoryContactMessage } from "./contact";
export type { MemoryReservationDesk, MemoryTable } from "./reservations";

function createMemoryShop(seed: MemorySeed["shop"]): ShopPort {
  // a frozen copy: neither the seed's owner nor a caller can change it
  const state = deepFreeze({
    ...structuredClone(seed),
    openingHours: sortOpeningHours(
      structuredClone(seed.openingHours.intervals),
    ),
  });
  return {
    getConfig: async () => state.config,
    getOpeningHours: async () => state.openingHours,
    getHolidays: async () => state.holidays,
    listBranches: async () => state.branches,
  };
}

export function createMemoryBackend(
  seed: MemorySeed = demoSeed(),
  options: {
    /** What the backend would send by e-mail (default: nothing). */
    mail?: (mail: MemoryMail) => void;
    /** Where contact messages go (default: nowhere, the demo sends none). */
    contact?: (message: MemoryContactMessage) => void;
    /** Takes the restaurant's side of the reservations (tests). */
    desk?: (desk: MemoryReservationDesk) => void;
    /** The clock of the reservations (tests). */
    now?: () => number;
    /** The storefront's page paths the mails link to (German default). */
    pagePaths?: PathTable;
  } = {},
): Backend {
  const name = "memory";
  const shippingMethods = deepFreeze(
    structuredClone(seed.checkout.shippingMethods),
  );
  const shop = createMemoryShop(seed.shop);
  // the cart reports the checkout's methods, the checkout orders the cart
  const selection: { of?: (token: string) => CheckoutSelection } = {};
  const cart = createMemoryCart(seed.catalog, seed.cart?.vouchers ?? [], {
    selectionOf: (token) => selection.of!(token),
    // read on every cart: a behaviour scenario changes it while it runs
    shippingCostsOf: (methodId) => seed.checkout.shippingCosts?.[methodId],
    stockOf: seed.cart?.stockOf,
    unknownVoucher: seed.cart?.unknownVoucher,
    menuNow: seed.cart?.menuNow,
  });
  const accounts: { view?: MemoryAccountsView } = {};
  const ordering = createMemoryOrdering({
    shippingMethods,
    paymentMethods: seed.checkout.paymentMethods ?? [],
    cart,
    acceptsOrders: () => seed.shop.config.acceptsOrders,
    checkMoment: (at, methodId) => {
      const { config, openingHours, holidays } = seed.shop;
      const decision = decideWish(
        zonedDateTime(at, config.timeZone),
        new Date(),
        { timeZone: config.timeZone, openingHours, holidays },
        kitchenMinutes(shippingMethods, methodId),
        config.preorderDays ?? 0,
      );
      const reason =
        "refusal" in decision
          ? decision.refusal
          : // the other pass of an hour that comes twice
            Date.parse(decision.at) !== at.getTime() && "closed";
      if (reason) {
        throw new DomainError(
          "outside_ordering_window",
          "The restaurant takes no order for this moment.",
          { reason },
        );
      }
    },
    accounts: () => accounts.view,
  });
  selection.of = ordering.selectionOf;
  const customer = createMemoryCustomer({
    cart,
    guestOf: ordering.guestOf,
    moveSession: ordering.moveSelection,
    doubleOptIn: seed.customer?.doubleOptIn,
    countries: seed.customer?.countries,
    mail: options.mail,
    pagePaths: options.pagePaths,
  });
  accounts.view = customer.accounts;
  const checkout: CheckoutPort = {
    listShippingMethods: async () => shippingMethods,
    ...ordering.checkout,
  };
  const desk = createMemoryReservations({
    offer: () => seed.shop.config.reservations,
    messages: () => seed.shop.config.tableMessages,
    schedule: () => ({
      timeZone: seed.shop.config.timeZone,
      openingHours: seed.shop.openingHours,
      holidays: seed.shop.holidays,
    }),
    tables: () => seed.tables ?? [],
    customerOf: (token) => customer.accounts.customerOf(token),
    now: options.now,
  });
  options.desk?.(desk);
  return {
    name,
    reservations: desk.port,
    catalog: createMemoryCatalog(seed.catalog),
    navigation: createMemoryNavigation(seed.catalog, seed.navigation),
    cart,
    checkout,
    customer: customer.customer,
    orders: ordering.orders,
    shop,
    wishlist: createMemoryWishlist({
      catalog: seed.catalog,
      customerOf: (token) => customer.accounts.customerOf(token),
    }),
    contact: createMemoryContact({
      confirmation: seed.contact?.confirmation,
      required: seed.contact?.required,
      received: options.contact,
    }),
  };
}

/** The demo restaurant in the storefront's time zone (`shopBite.timeZone`). */
export function memoryFromRuntimeConfig(config: BackendRuntimeConfig): Backend {
  const demo = demoSeed(shopLocale);
  return createMemoryBackend(
    {
      ...demo,
      shop: {
        ...demo.shop,
        config: {
          ...demo.shop.config,
          reservations: { largestGroup: 6, daysAhead: 60 },
          timeZone: timeZone(config.shopBite.timeZone),
        },
      },
    },
    { pagePaths: shopLocale.pagePaths },
  );
}
