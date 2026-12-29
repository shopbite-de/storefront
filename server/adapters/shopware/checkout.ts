import type { components } from "../../../api-types/storeApiTypes";
import {
  deepFreeze,
  leadTime,
  MINUTES_PER_DAY,
  type Fulfillment,
  type LeadTime,
  type Media,
  type ShippingMethod,
} from "../../../shared/domain";
import type { CheckoutPort } from "../../ports";
import { partlyImplemented } from "../notImplemented";
import { call, daysAheadOf, text, type AdapterLog } from "./shop";
import type { StoreApi } from "./storeApi";

type Schemas = components["schemas"];
type PluginMethod = Partial<
  Schemas["ShopBiteConfig"]["shippingMethods"][number]
>;

/** Only the fields the domain needs (Store API includes). */
export const SHIPPING_METHOD_CRITERIA = {
  associations: { media: {} },
  includes: {
    shipping_method: ["id", "name", "description", "translated", "media"],
    media: ["url", "alt", "translated", "metaData", "thumbnails"],
    media_thumbnail: ["url", "width"],
  },
};

const isFulfillment = (value: unknown): value is Fulfillment =>
  value === "delivery" || value === "pickup";

export function toMedia(
  media: Schemas["Media"] | null | undefined,
): Media | null {
  if (!media?.url) return null;
  const meta = (media.metaData ?? {}) as { width?: unknown; height?: unknown };
  const size = (value: unknown) =>
    typeof value === "number" && value > 0 ? value : null;
  return {
    url: media.url,
    alt: text(media.translated?.alt ?? media.alt),
    width: size(meta.width),
    height: size(meta.height),
    sources: (media.thumbnails ?? []).flatMap((thumbnail) =>
      thumbnail.url && size(thumbnail.width)
        ? [{ url: thumbnail.url, width: thumbnail.width as number }]
        : [],
    ),
  };
}

/**
 * The shop's shipping methods: the Store API names them in the shop's
 * order, the ShopBite plugin's configuration adds fulfillment and lead
 * time per method. A method the plugin does not list is a delivery without
 * a lead time (as the storefront always read it); a lead time the domain
 * cannot express is logged and left unknown. Both requests are needed: if
 * either fails, the list fails (`backend_unavailable`) rather than
 * answering methods without names or without lead times. Only orders for
 * later days (#694) go by a lead time of a whole day, so it is said only
 * while the restaurant takes them (`takesLaterDays`).
 */
export function toShippingMethods(
  methods: readonly Schemas["ShippingMethod"][],
  pluginMethods: readonly PluginMethod[],
  log: AdapterLog,
  takesLaterDays: boolean,
): ShippingMethod[] {
  return methods.flatMap((method) => {
    if (!method.id) return [];
    const entry = pluginMethods.find((candidate) => candidate.id === method.id);
    let lead: LeadTime | null = null;
    // a missing lead time is unknown, not unreadable
    if (
      entry?.leadTimeMinutes !== undefined &&
      entry.leadTimeMinutes !== null
    ) {
      try {
        lead = leadTime(entry.leadTimeMinutes);
      } catch {
        log("Shopware: dropped a lead time it cannot read.", entry);
      }
    }
    return [
      {
        id: method.id,
        name: text(method.translated?.name) ?? text(method.name) ?? "",
        description:
          text(method.translated?.description) ?? text(method.description),
        fulfillment: isFulfillment(entry?.fulfillment)
          ? entry.fulfillment
          : "delivery",
        leadTime: lead,
        ...(takesLaterDays &&
          entry?.leadTimeMinutes === MINUTES_PER_DAY && {
            needsWholeDay: true as const,
          }),
        media: toMedia(method.media),
      },
    ];
  });
}

/**
 * CheckoutPort over the Store API and the ShopBite plugin. Step 1 of ADR
 * 0001 needs the shipping methods only (lead times for the home page,
 * llms.txt and the wished time); the rest follows in step 5.
 */
export function createShopwareCheckout(
  storeApi: StoreApi,
  options: Readonly<{ name: string; log: AdapterLog }>,
): CheckoutPort {
  // the browser asks for live lead times often: report each unreadable
  // value once per process, not on every request
  const reported = new Set<string>();
  const logOnce: AdapterLog = (message, details) => {
    const key = `${message} ${JSON.stringify(details)}`;
    if (reported.has(key) || reported.size >= 100) return;
    reported.add(key);
    options.log(message, details);
  };
  return partlyImplemented("checkout", options.name, {
    listShippingMethods: async () => {
      const [config, methods] = await Promise.all([
        call("/shopbite/config", () =>
          storeApi.get<Partial<Schemas["ShopBiteConfig"]>>("/shopbite/config"),
        ),
        call("/shipping-method", () =>
          storeApi.post<{ elements?: Schemas["ShippingMethod"][] }>(
            "/shipping-method",
            SHIPPING_METHOD_CRITERIA,
          ),
        ),
      ]);
      return deepFreeze(
        toShippingMethods(
          methods.elements ?? [],
          config.shippingMethods ?? [],
          logOnce,
          daysAheadOf(config) !== null,
        ),
      );
    },
  });
}
