/**
 * The memory adapter (ADR 0001): the whole backend in process memory,
 * seeded with the demo restaurant. It proves the ports can be served
 * without Shopware and backs the contract tests; `shopBite.backend:
 * "memory"` runs the storefront on it (ports not implemented yet answer
 * `not_implemented`).
 */
import {
  deepFreeze,
  sortOpeningHours,
  timeZone,
  type CheckoutSelection,
  type Orderer,
} from "../../../shared/domain";
import type { Backend, CheckoutPort, ShopPort } from "../../ports";
import { createMemoryCart } from "./cart";
import { createMemoryCatalog } from "./catalog";
import { createMemoryContact, type MemoryContactMessage } from "./contact";
import { memoryShopConfig, type MemoryDestination } from "./deliveryAreas";
import { createMemoryCustomer, type MemoryMail } from "./customer";
import { createMemoryNavigation } from "./navigation";
import { createMemoryOrdering, type MemoryAccountsView } from "./ordering";
import type { BackendRuntimeConfig } from "../runtimeConfig";
import { demoSeed, type MemorySeed } from "./seed";
import { createMemoryWishlist } from "./wishlist";
import { shopLocale } from "#shopbite-locale";
import type { PathTable } from "../../../i18n/shopLocale";

export { demoSeed, type MemorySeed } from "./seed";
export type { MemoryCatalog, MemoryDish, MemoryVariant } from "./catalog";
export type { MemoryVoucher } from "./cart";
export { memoryShopConfig, type MemoryDeliveryArea } from "./deliveryAreas";
export type { MemoryNavigation } from "./navigation";
export type { MemoryMail } from "./customer";
export type { MemoryContactMessage } from "./contact";

function createMemoryShop(seed: MemorySeed["shop"]): ShopPort {
  // a frozen copy: neither the seed's owner nor a caller can change it
  const state = deepFreeze({
    ...structuredClone(seed),
    openingHours: sortOpeningHours(
      structuredClone(seed.openingHours.intervals),
    ),
  });
  const config = deepFreeze(memoryShopConfig(state));
  return {
    getConfig: async () => config,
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
  const selection: {
    of?: (token: string) => CheckoutSelection;
    destinationOf?: (token: string) => MemoryDestination | null;
    ordererOf?: (token: string) => Orderer | null;
  } = {};
  const cart = createMemoryCart(seed.catalog, seed.cart?.vouchers ?? [], {
    selectionOf: (token) => selection.of!(token),
    destinationOf: (token) => selection.destinationOf!(token),
    ordererOf: (token) => selection.ordererOf!(token),
    // read on every cart: a behaviour scenario changes it while it runs
    shippingCostsOf: (methodId) => seed.checkout.shippingCosts?.[methodId],
    unknownVoucher: seed.cart?.unknownVoucher,
  });
  const accounts: { view?: MemoryAccountsView } = {};
  const ordering = createMemoryOrdering({
    shippingMethods,
    paymentMethods: seed.checkout.paymentMethods ?? [],
    cart,
    acceptsOrders: () => seed.shop.config.acceptsOrders,
    deliveryAreas: () => seed.shop.deliveryAreas ?? [],
    accounts: () => accounts.view,
  });
  selection.of = ordering.selectionOf;
  selection.destinationOf = ordering.destinationOf;
  selection.ordererOf = ordering.ordererOf;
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
  return {
    name,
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
          timeZone: timeZone(config.shopBite.timeZone),
        },
      },
    },
    { pagePaths: shopLocale.pagePaths },
  );
}
