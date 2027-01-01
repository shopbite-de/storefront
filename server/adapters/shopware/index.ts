/**
 * The Shopware adapter (ADR 0001): the anti-corruption layer between the
 * storefront's domain and the Shopware Store API with the ShopBite plugin.
 * The only place outside the generated types that may import `@shopware/*`
 * or `api-types` (there is no `#shopware` module since 3.0). Without a
 * visitor transport (`visitorApi`) the visitor's ports answer
 * `not_implemented`.
 */
import {
  timeZone as checkTimeZone,
  type TimeZone,
} from "../../../shared/domain";
import type { Backend } from "../../ports";
import { notImplemented } from "../notImplemented";
import type { BackendRuntimeConfig } from "../runtimeConfig";
import { createShopwareCart } from "./cart";
import { resolveShopwareConnection, shopwareConnection } from "./connection";
import {
  createShopwareCatalog,
  currencyOf,
  priceFormatReader,
} from "./catalog";
import { createShopwareCheckout } from "./checkout";
import {
  contactOverStoreApi,
  contactOverVisitorApi,
  createShopwareContact,
} from "./contact";
import { createShopwareCustomer } from "./customer";
import { createShopwareNavigation } from "./navigation";
import { createShopwareOrdering } from "./ordering";
import { createShopwareReservations } from "./reservations";
import { createShopwareShop, type AdapterLog } from "./shop";
import { createShopwareWishlist } from "./wishlist";
import {
  sharingRequestsInFlight,
  type StoreApi,
  type VisitorStoreApi,
} from "./storeApi";
import { createShopwareTransport } from "./transport";

export type { StoreApi, VisitorStoreApi } from "./storeApi";
export type { AdapterLog } from "./shop";

export type ShopwareBackendOptions = Readonly<{
  storeApi: StoreApi;
  /**
   * The Store API with a visitor's context token (cart, checkout, orders);
   * without it these ports are not implemented (only the shop's shipping
   * methods are).
   */
  visitorApi?: VisitorStoreApi;
  /** `public.storeUrl`: picks this storefront's branch. */
  storeUrl: string;
  /** `shopBite.timeZone`: the plugin does not report one. */
  timeZone: TimeZone;
  /** Where dropped backend data is reported; console.warn by default. */
  log?: AdapterLog;
  /** `public.shopBite.menuCategoryId`: overrides the plugin's menu root. */
  menuCategoryId?: string;
  /** ms a visitor's Store API request may take (default 10 s; tests). */
  requestTimeoutMs?: number;
  /** ms the order request may take (default 60 s; tests). */
  orderTimeoutMs?: number;
  /**
   * `public.site.countryId`: the country of an address the guest enters
   * without one, as the checkout form of 2.x sent it.
   */
  countryId?: string;
}>;

export function createShopwareBackend(
  options: ShopwareBackendOptions,
): Backend {
  const name = "shopware";
  const log: AdapterLog =
    options.log ?? ((message, details) => console.warn(message, details));
  // ShopPort, CheckoutPort and the menu root read the plugin
  // configuration, every catalog answer the currency of the context
  const storeApi = sharingRequestsInFlight(options.storeApi, [
    "/shopbite/config",
    "/context",
  ]);
  // one read of the context per 10 minutes for the shop's price format
  // and the currency of every price
  const priceFormat = priceFormatReader(storeApi);
  const shop = createShopwareShop(storeApi, {
    storeUrl: options.storeUrl,
    timeZone: checkTimeZone(options.timeZone),
    log,
    priceFormat,
  });
  const currency = currencyOf(priceFormat);
  const timeZone = checkTimeZone(options.timeZone);
  const shippingMethods = createShopwareCheckout(storeApi, { name, log });
  const ordering = options.visitorApi
    ? createShopwareOrdering(storeApi, options.visitorApi, {
        currency,
        timeZone,
        log,
        requestTimeoutMs: options.requestTimeoutMs,
        orderTimeoutMs: options.orderTimeoutMs,
        countryId: options.countryId,
      })
    : undefined;
  // no session, but the visitor's address for the backend's limits
  const guestTransport = options.visitorApi
    ? contactOverVisitorApi(options.visitorApi)
    : contactOverStoreApi(storeApi);
  return {
    name,
    catalog: createShopwareCatalog(storeApi, {
      menuCategoryId: options.menuCategoryId,
      log,
    }),
    navigation: createShopwareNavigation(storeApi, {
      menuCategoryId: options.menuCategoryId,
      log,
    }),
    cart: options.visitorApi
      ? createShopwareCart(storeApi, options.visitorApi, {
          currency,
          log,
          requestTimeoutMs: options.requestTimeoutMs,
        })
      : notImplemented("cart", name),
    checkout: ordering
      ? {
          listShippingMethods: shippingMethods.listShippingMethods,
          ...ordering.checkout,
        }
      : shippingMethods,
    customer: ordering
      ? createShopwareCustomer(ordering.visitor, log)
      : notImplemented("customer", name),
    orders: ordering?.orders ?? notImplemented("orders", name),
    shop,
    wishlist: ordering
      ? createShopwareWishlist(ordering.visitor, { log })
      : notImplemented("wishlist", name),
    reservations: createShopwareReservations(guestTransport, {
      requestTimeoutMs: options.requestTimeoutMs,
      visitorApi: options.visitorApi,
      visitor: ordering?.visitor,
      log,
    }),
    contact: createShopwareContact(guestTransport, {
      requestTimeoutMs: options.requestTimeoutMs,
      log,
      pluginConfig: () =>
        storeApi.get<Record<string, unknown>>("/shopbite/config"),
    }),
  };
}

/**
 * The Shopware adapter of the running storefront: the Store API at the
 * private endpoint with the private access key (`shopware.endpoint`,
 * `shopware.accessToken`; the public names of 2.x from `env` as a
 * fallback, `connection.ts`). The startup check is `checkShopwareConfig`.
 */
export function shopwareFromRuntimeConfig(
  config: BackendRuntimeConfig,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Backend {
  const { endpoint, accessToken } = resolveShopwareConnection(
    config.shopware,
    env,
  );
  const { storeApi, visitorApi } = createShopwareTransport({
    endpoint,
    accessToken,
  });
  return createShopwareBackend({
    storeApi,
    visitorApi,
    storeUrl: config.public.storeUrl,
    timeZone: config.shopBite.timeZone,
    menuCategoryId: config.public.shopBite?.menuCategoryId || undefined,
    countryId: config.public.site?.countryId || undefined,
  });
}

/**
 * Checked once at startup (`server/plugins/backend-config.ts`): warns
 * about the names of 2.x, throws in production without a connection.
 */
export function checkShopwareConfig(
  config: BackendRuntimeConfig,
  env: Readonly<Record<string, string | undefined>>,
  options: { production: boolean; warn: (message: string) => void },
): void {
  shopwareConnection(config.shopware, env, options);
}
