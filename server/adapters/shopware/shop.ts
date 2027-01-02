import type { components } from "../../../api-types/storeApiTypes";
import {
  closingTime,
  deepFreeze,
  DomainError,
  holiday,
  MINUTES_PER_DAY,
  openingInterval,
  sortOpeningHours,
  timeOfDay,
  zonedDateTime,
  type Branch,
  type Holiday,
  type OpeningHours,
  type ReservationOffer,
  type TableMessageOffer,
  type ShopConfig,
  type TimeZone,
  type Weekday,
  type WeeklyOpeningInterval,
} from "../../../shared/domain";
import { MAX_PREORDER_DAYS } from "../../../app/utils/orderDays";
import type { ShopPort } from "../../ports";
import { priceFormatReader, type PriceFormat } from "./catalog";
import type { StoreApi } from "./storeApi";

type Schemas = components["schemas"];

/** Reports data the adapter drops because the domain cannot express it. */
export type AdapterLog = (message: string, details: unknown) => void;

/** Any failure of the Store API becomes `backend_unavailable`. */
export async function call<T>(
  what: string,
  request: () => Promise<T>,
): Promise<T> {
  try {
    return await request();
  } catch (cause) {
    throw new DomainError(
      "backend_unavailable",
      `Shopware did not answer ${what}.`,
      {},
      { cause },
    );
  }
}

/** A trimmed text, `null` for anything empty or not a string. */
export const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;

const isWeekday = (value: unknown): value is Weekday =>
  Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 7;

const nextWeekday = (weekday: Weekday) => ((weekday % 7) + 1) as Weekday;

/** The storefront's price format when the backend names none. */
export const DEFAULT_PRICE_FORMAT: PriceFormat = {
  currency: "EUR",
  locale: "de-DE",
};

/**
 * For how many days after today the restaurant takes orders (#694): 1 to 14,
 * as the ShopBite plugin's setting allows. None from a plugin before 1.17,
 * and none for any other value: the plugin counts that as 0 too and would
 * refuse the order.
 */
export function daysAheadOf(
  config: Partial<Schemas["ShopBiteConfig"]>,
): number | null {
  const days: unknown = config.preorderDays;
  return Number.isInteger(days) &&
    (days as number) >= 1 &&
    (days as number) <= MAX_PREORDER_DAYS
    ? (days as number)
    : null;
}

/** The plugin names the form's limits only while guests can ask online. */
function reservationsOf(
  config: Partial<Schemas["ShopBiteConfig"]>,
): ReservationOffer | null {
  const { largestGroup, daysAhead } = Object(
    (config as { reservations?: unknown }).reservations,
  ) as Record<string, unknown>;
  return Number.isInteger(largestGroup) &&
    (largestGroup as number) >= 1 &&
    Number.isInteger(daysAhead) &&
    (daysAhead as number) >= 0
    ? {
        largestGroup: largestGroup as number,
        daysAhead: daysAhead as number,
      }
    : null;
}

/** The plugin names its key only while the restaurant sends messages (#748). */
function tableMessagesOf(
  config: Partial<Schemas["ShopBiteConfig"]>,
): TableMessageOffer | null {
  const { publicKey } = Object(
    (config as { reservationPush?: unknown }).reservationPush,
  ) as Record<string, unknown>;
  return typeof publicKey === "string" && /^[\w-]{1,100}$/.test(publicKey)
    ? { key: publicKey }
    : null;
}

export function toShopConfig(
  config: Schemas["ShopBiteConfig"],
  timeZone: TimeZone,
  priceFormat: PriceFormat = DEFAULT_PRICE_FORMAT,
): ShopConfig {
  const street = text(config.addressStreet);
  const postalCode = text(config.addressPostalCode);
  const city = text(config.addressCity);
  const preorderDays = daysAheadOf(config);
  const reservations = reservationsOf(config);
  const tableMessages = tableMessagesOf(config);
  return {
    acceptsOrders: config.isCheckoutEnabled === true,
    ...(preorderDays && { preorderDays }),
    ...(reservations && { reservations }),
    ...(tableMessages && { tableMessages }),
    timeZone,
    telephone: text(config.telephone),
    address: street && postalCode && city ? { street, postalCode, city } : null,
    googleBusinessProfileUrl: text(config.googleBusinessProfileUrl),
    currency: priceFormat.currency,
    locale: priceFormat.locale,
  };
}

/**
 * One plugin row as domain intervals, by the plugin's rule
 * (OrderingWindow): a closing time at or before the opening time runs into
 * the next day, so the row is split at midnight; closing at 00:00 or 24:00
 * is the end of the day, equal times are open around the clock.
 */
function rowIntervals(
  row: Schemas["BusinessHour"],
): WeeklyOpeningInterval[] | null {
  if (!isWeekday(row.dayOfWeek) || !row.openingTime || !row.closingTime) {
    return null;
  }
  try {
    const opens = timeOfDay(row.openingTime);
    const closes = closingTime(row.closingTime);
    if (closes.minutes > opens.minutes) {
      return [
        { weekday: row.dayOfWeek, interval: openingInterval(opens, closes) },
      ];
    }
    const intervals: WeeklyOpeningInterval[] = [
      {
        weekday: row.dayOfWeek,
        interval: openingInterval(opens, closingTime(MINUTES_PER_DAY)),
      },
    ];
    const tomorrow = closes.minutes % MINUTES_PER_DAY;
    if (tomorrow > 0) {
      intervals.push({
        weekday: nextWeekday(row.dayOfWeek),
        interval: openingInterval(timeOfDay(0), closingTime(tomorrow)),
        isAfterMidnight: true,
      });
    }
    return intervals;
  } catch {
    return null;
  }
}

export function toOpeningHours(
  hours: Schemas["BusinessHourStruct"],
  log: AdapterLog,
): OpeningHours {
  return sortOpeningHours(
    (hours.businessHours ?? []).flatMap((row) => {
      const intervals = rowIntervals(row);
      if (!intervals) {
        log("Shopware: dropped an opening hours row it cannot read.", row);
      }
      return intervals ?? [];
    }),
  );
}

/**
 * Holidays as whole days in the restaurant's time zone, like the plugin
 * reads them (the date of start and end there, both included).
 */
export function toHolidays(
  holidays: Schemas["HolidayStruct"],
  timeZone: TimeZone,
  log: AdapterLog,
): Holiday[] {
  return (holidays.holidays ?? []).flatMap((entry) => {
    const start = Date.parse(entry.start ?? "");
    const end = Date.parse(entry.end ?? "");
    try {
      if (!entry.id || Number.isNaN(start) || Number.isNaN(end)) {
        throw new Error("incomplete");
      }
      return [
        holiday({
          id: entry.id,
          firstDay: zonedDateTime(new Date(start), timeZone).date,
          lastDay: zonedDateTime(new Date(end), timeZone).date,
        }),
      ];
    } catch {
      log("Shopware: dropped a holiday it cannot read.", entry);
      return [];
    }
  });
}

/**
 * The sales channels of the multi-channel group are the branches; each
 * one's URL is its domain equal to this storefront's URL, else its first
 * (like `SalesChannelSwitch`). Channels without a domain are left out.
 */
export function toBranches(
  groups: Schemas["MultiChannelGroupStruct"],
  storeUrl: string,
): Branch[] {
  const channels = groups.multiChannelGroup?.[0]?.salesChannels ?? [];
  return channels.flatMap((channel) => {
    const urls = (channel.domains ?? [])
      .map((domain) => domain?.url)
      .filter((url): url is string => Boolean(url));
    const url = urls.find((candidate) => candidate === storeUrl) ?? urls[0];
    if (!channel.id || !url) return [];
    return [
      {
        id: channel.id,
        name: channel.name ?? "",
        url,
        current: url === storeUrl,
      },
    ];
  });
}

/**
 * ShopPort over the ShopBite plugin. No caching or backoff here: that
 * stays in the server routes around the port (ADR 0001). The plugin does
 * not report a time zone; it comes from the storefront's configuration.
 */
export function createShopwareShop(
  storeApi: StoreApi,
  options: Readonly<{
    storeUrl: string;
    timeZone: TimeZone;
    log: AdapterLog;
    /** The sales channel's currency and locale (`/context`, kept a while). */
    priceFormat?: () => Promise<PriceFormat>;
  }>,
): ShopPort {
  const { storeUrl, timeZone, log } = options;
  const priceFormat = options.priceFormat ?? priceFormatReader(storeApi);
  const get = <T>(path: string) => call(path, () => storeApi.get<T>(path));
  return {
    getConfig: async () => {
      const [config, format] = await Promise.all([
        get<Schemas["ShopBiteConfig"]>("/shopbite/config"),
        // the price format must not take the switch that accepts orders
        // down with it: the storefront's default, asked again next time
        priceFormat().catch((error: unknown) => {
          log("[shopware][shop] the price format could not be read", {
            error: (error as Error | null)?.message,
          });
          return DEFAULT_PRICE_FORMAT;
        }),
      ]);
      return deepFreeze(toShopConfig(config, timeZone, format));
    },
    getOpeningHours: async () =>
      deepFreeze(
        toOpeningHours(
          await get<Schemas["BusinessHourStruct"]>("/shopbite/business-hour"),
          log,
        ),
      ),
    getHolidays: async () =>
      deepFreeze(
        toHolidays(
          await get<Schemas["HolidayStruct"]>("/shopbite/holiday"),
          timeZone,
          log,
        ),
      ),
    listBranches: async () =>
      deepFreeze(
        toBranches(
          await get<Schemas["MultiChannelGroupStruct"]>(
            "/shopbite/multi-channel-group",
          ),
          storeUrl,
        ),
      ),
  };
}
