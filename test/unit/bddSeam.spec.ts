import { describe, expect, it } from "vitest";
import { demoSeed } from "../../server/adapters/memory";
import { wantsTestSeams } from "../../modules/test-seams";
import {
  middayTimeZone,
  parseScenario,
  scenarioCatalog,
  scenarioCheckout,
  scenarioShop,
} from "../bdd/seam/scenario";

const localHour = (zone: string, at: Date) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hour: "2-digit",
    hourCycle: "h23",
  }).format(at);

describe("behaviour test seam: the scenario's restaurant", () => {
  it("reads 12:xx in its time zone at every hour of the day", () => {
    for (let hour = 0; hour < 24; hour++) {
      const at = new Date(Date.UTC(2026, 10, 24, hour, 42));
      expect(localHour(middayTimeZone(at), at), `UTC ${hour}:42`).toBe("12");
    }
  });

  it("is open 10:00–22:00 and takes orders unless the scenario says otherwise", () => {
    const shop = scenarioShop(demoSeed().shop, {}, "Etc/GMT-2");
    expect(shop.config).toMatchObject({
      acceptsOrders: true,
      timeZone: "Etc/GMT-2",
    });
    expect(shop.openingHours.intervals).toHaveLength(7);
    expect(shop.openingHours.intervals[0]!.interval).toMatchObject({
      opens: { minutes: 600 },
      closes: { minutes: 1320 },
    });
    expect(shop.holidays).toEqual([]);
  });

  it("closes all week or pauses ordering when asked", () => {
    const shop = scenarioShop(
      demoSeed().shop,
      { openingHours: null, acceptsOrders: false },
      "Etc/GMT",
    );
    expect(shop.openingHours.intervals).toEqual([]);
    expect(shop.config.acceptsOrders).toBe(false);
  });

  it("gives a dish the main variant the scenario names", () => {
    const { catalog } = demoSeed();
    const mainVariant = { dish: "Pizza Margherita", option: "Groß 40 cm" };
    expect(parseScenario({ mainVariant })).toMatchObject({ mainVariant });
    const changed = scenarioCatalog(catalog, { mainVariant });
    const dish = changed.dishes.find(
      (entry) => entry.name === mainVariant.dish,
    );
    expect(dish?.mainVariantId).toBe(dish?.variants[1]?.id);
    expect(scenarioCatalog(catalog, {})).toBe(catalog);
    expect(() =>
      scenarioCatalog(catalog, { mainVariant: { dish: "x", option: "y" } }),
    ).toThrow(/no variant/);
    expect(() => parseScenario({ mainVariant: "Groß" })).toThrow(/mainVariant/);
  });

  it("delivers only to the scenario's areas", () => {
    const deliveryAreas = [
      { name: "Musterdorf", postalCode: "12346", minimum: 15.5, fee: 2 },
    ];
    const shop = scenarioShop(
      demoSeed().shop,
      parseScenario({ deliveryAreas }),
      "Etc/GMT",
    );
    expect(shop.deliveryAreas).toEqual([
      {
        id: "Musterdorf",
        name: "Musterdorf",
        minimumOrderValue: { amountMinor: 1550, currency: "EUR" },
        deliveryFee: { amountMinor: 200, currency: "EUR" },
        postalCodes: [{ postalCode: "12346" }],
      },
    ]);
    expect(
      scenarioShop(demoSeed().shop, {}, "Etc/GMT").deliveryAreas,
    ).toBeUndefined();
    expect(() => parseScenario({ deliveryAreas: [{ name: "x" }] })).toThrow(
      /deliveryAreas/,
    );
  });

  it("charges the scenario's costs for a delivery, none for a pickup", () => {
    const { checkout } = demoSeed();
    expect(
      scenarioCheckout(checkout, parseScenario({ deliveryCosts: 2.5 }), "EUR"),
    ).toEqual({
      ...checkout,
      shippingCosts: { delivery: { amountMinor: 250, currency: "EUR" } },
    });
    expect(scenarioCheckout(checkout, {}, "EUR")).toBe(checkout);
    expect(() => parseScenario({ deliveryCosts: "2,50" })).toThrow(
      /deliveryCosts/,
    );
  });

  it("refuses scenarios it does not understand", () => {
    expect(parseScenario(undefined)).toEqual({});
    expect(
      parseScenario({ openingHours: { from: "06:00", to: "11:00" } }),
    ).toEqual({
      openingHours: { from: "06:00", to: "11:00" },
      acceptsOrders: undefined,
    });
    expect(() => parseScenario({ clock: "12:00" })).toThrow(
      /Unknown scenario keys: clock/,
    );
    expect(() => parseScenario({ acceptsOrders: "no" })).toThrow(/boolean/);
    expect(() =>
      parseScenario({ openingHours: { from: "6", to: "11:00" } }),
    ).toThrow(/HH:MM/);
    expect(() => parseScenario([])).toThrow(/object/);
  });
});

describe("behaviour test seam: build switch", () => {
  it("is built in only with SHOPBITE_TEST_SEAMS=1", () => {
    expect(wantsTestSeams({})).toBe(false);
    expect(wantsTestSeams({ SHOPBITE_TEST_SEAMS: "" })).toBe(false);
    expect(wantsTestSeams({ SHOPBITE_TEST_SEAMS: "true" })).toBe(false);
    expect(wantsTestSeams({ SHOPBITE_TEST_SEAMS: "1" })).toBe(true);
  });
});
