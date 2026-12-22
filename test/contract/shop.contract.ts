import { expect, it } from "vitest";
import {
  formatTimeOfDay,
  type Branch,
  type DeliveryArea,
  type Holiday,
  type ShopConfig,
} from "../../shared/domain";
import { defineContract } from "./harness";

/** A restaurant as the ShopPort suite describes it, in domain terms. */
export type ShopScenario = Readonly<{
  config: ShopConfig;
  /** Weekday → intervals as `HH:MM–HH:MM`, any order. */
  /**
   * Weekday → intervals as `HH:MM–HH:MM`, any order. `24:00` is the end of
   * the day; a late-night opening is `…–24:00` plus `00:00–…` next day.
   */
  hours: Readonly<Partial<Record<1 | 2 | 3 | 4 | 5 | 6 | 7, string[]>>>;
  holidays: readonly Holiday[];
  /** This storefront's URL, for `Branch.current`. */
  storeUrl: string;
  branches: readonly Omit<Branch, "current">[];
  /** Where the restaurant delivers to; none: everywhere. */
  deliveryAreas?: readonly DeliveryAreaScenario[];
  /** The backend knows areas, but they are switched off. */
  deliveryAreasOff?: boolean;
}>;

/** A delivery area with the addresses it covers. */
export type DeliveryAreaScenario = DeliveryArea &
  Readonly<{
    postalCodes: readonly Readonly<{ postalCode: string; city?: string }>[];
  }>;

export const TOWN: DeliveryAreaScenario = {
  id: "0a1b2c3d4e5f40718293a4b5c6d7e8f9",
  name: "Stadtgebiet",
  minimumOrderValue: { amountMinor: 1500, currency: "EUR" },
  deliveryFee: { amountMinor: 250, currency: "EUR" },
  postalCodes: [{ postalCode: "12345" }],
};

/** One town of a postal code beside `TOWN`'s. */
export const VILLAGE: DeliveryAreaScenario = {
  id: "1b2c3d4e5f604718a3b4c5d6e7f8091a",
  name: "Musterdorf",
  minimumOrderValue: { amountMinor: 4000, currency: "EUR" },
  deliveryFee: { amountMinor: 0, currency: "EUR" },
  postalCodes: [{ postalCode: "12346", city: "Musterdorf" }],
};

export const RESTAURANT: ShopScenario = {
  config: {
    acceptsOrders: true,
    timeZone: "Europe/Berlin",
    telephone: "+49 123 456789",
    address: {
      street: "Musterstraße 1",
      postalCode: "12345",
      city: "Musterstadt",
    },
    googleBusinessProfileUrl: null,
    currency: "EUR",
    locale: "de-DE",
  },
  hours: {
    1: [],
    2: ["17:30–23:00", "11:30–14:30"],
    3: ["11:30–14:30", "17:30–23:00"],
    // Friday evening runs into Saturday (one overnight row in Shopware)
    5: ["11:30–14:30", "17:00–24:00"],
    6: ["00:00–01:30", "17:00–23:59"],
    // up to the end of the day, nothing after midnight
    7: ["12:00–24:00"],
  },
  holidays: [
    { id: "summer-break", firstDay: "2026-07-20", lastDay: "2026-08-02" },
    { id: "christmas", firstDay: "2026-12-24", lastDay: "2026-12-26" },
  ],
  storeUrl: "https://nord.example.com",
  branches: [
    { id: "north", name: "Musterstadt Nord", url: "https://nord.example.com" },
    { id: "south", name: "Musterstadt Süd", url: "https://sued.example.com" },
  ],
};

export const shopContract = defineContract<"shop", ShopScenario>(
  "shop",
  (given) => {
    it("answers the restaurant's configuration", async () => {
      const shop = await given(RESTAURANT);
      expect(await shop.getConfig()).toEqual(RESTAURANT.config);
    });

    it("says when the restaurant does not accept orders", async () => {
      const shop = await given({
        ...RESTAURANT,
        config: { ...RESTAURANT.config, acceptsOrders: false },
      });
      expect((await shop.getConfig()).acceptsOrders).toBe(false);
    });

    it("leaves out contact data the restaurant has not configured", async () => {
      const shop = await given({
        ...RESTAURANT,
        config: {
          acceptsOrders: true,
          timeZone: "Europe/Berlin",
          telephone: null,
          address: null,
          googleBusinessProfileUrl: null,
          currency: "EUR",
          locale: "de-DE",
        },
      });
      expect(await shop.getConfig()).toEqual({
        acceptsOrders: true,
        timeZone: "Europe/Berlin",
        telephone: null,
        address: null,
        googleBusinessProfileUrl: null,
        currency: "EUR",
        locale: "de-DE",
      });
    });

    it("answers the currency and locale prices are written in", async () => {
      const shop = await given({
        ...RESTAURANT,
        config: { ...RESTAURANT.config, currency: "CHF", locale: "de-CH" },
      });
      const config = await shop.getConfig();
      expect([config.currency, config.locale]).toEqual(["CHF", "de-CH"]);
    });

    it("names the areas the restaurant delivers to, in its order", async () => {
      const shop = await given({
        ...RESTAURANT,
        deliveryAreas: [VILLAGE, TOWN],
      });
      const { deliveryAreas } = await shop.getConfig();
      expect(deliveryAreas).toEqual([
        {
          id: VILLAGE.id,
          name: "Musterdorf",
          minimumOrderValue: { amountMinor: 4000, currency: "EUR" },
          deliveryFee: { amountMinor: 0, currency: "EUR" },
        },
        {
          id: TOWN.id,
          name: "Stadtgebiet",
          minimumOrderValue: { amountMinor: 1500, currency: "EUR" },
          deliveryFee: { amountMinor: 250, currency: "EUR" },
        },
      ]);
    });

    it("names no areas when the restaurant delivers everywhere", async () => {
      const without = await given(RESTAURANT);
      expect(await without.getConfig()).not.toHaveProperty("deliveryAreas");
      const off = await given({
        ...RESTAURANT,
        deliveryAreas: [TOWN],
        deliveryAreasOff: true,
      });
      expect(await off.getConfig()).not.toHaveProperty("deliveryAreas");
    });

    it("answers the opening hours by weekday, intervals in time order", async () => {
      const shop = await given(RESTAURANT);
      const { intervals } = await shop.getOpeningHours();
      const written = intervals.map(
        ({ weekday, interval }) =>
          `${weekday} ${formatTimeOfDay(interval.opens)}–${formatTimeOfDay(interval.closes)}`,
      );
      expect(written).toEqual([
        "2 11:30–14:30",
        "2 17:30–23:00",
        "3 11:30–14:30",
        "3 17:30–23:00",
        "5 11:30–14:30",
        "5 17:00–24:00",
        "6 00:00–01:30",
        "6 17:00–23:59",
        "7 12:00–24:00",
      ]);
    });

    it("has no intervals on a weekly closing day", async () => {
      const shop = await given(RESTAURANT);
      const { intervals } = await shop.getOpeningHours();
      expect(intervals.filter(({ weekday }) => weekday === 1)).toEqual([]);
      expect(intervals.filter(({ weekday }) => weekday === 4)).toEqual([]);
    });

    it("answers the holidays as whole days", async () => {
      const shop = await given(RESTAURANT);
      expect(await shop.getHolidays()).toEqual(RESTAURANT.holidays);
    });

    it("answers the branches and marks this storefront's", async () => {
      const shop = await given(RESTAURANT);
      expect(await shop.listBranches()).toEqual([
        { ...RESTAURANT.branches[0], current: true },
        { ...RESTAURANT.branches[1], current: false },
      ]);
    });

    it("answers values a caller cannot change", async () => {
      const shop = await given(RESTAURANT);
      expect(Object.isFrozen(await shop.getConfig())).toBe(true);
      expect(Object.isFrozen((await shop.getOpeningHours()).intervals)).toBe(
        true,
      );
      expect(Object.isFrozen((await shop.getHolidays())[0])).toBe(true);
      expect(Object.isFrozen(await shop.listBranches())).toBe(true);
    });

    it("has no branches for a single location", async () => {
      const shop = await given({ ...RESTAURANT, branches: [] });
      expect(await shop.listBranches()).toEqual([]);
    });
  },
);
