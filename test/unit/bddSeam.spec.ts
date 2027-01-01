import { describe, expect, it } from "vitest";
import { demoSeed } from "../../server/adapters/memory";
import { earliestWishedTime, leadTime } from "../../shared/domain";
import { wantsTestSeams } from "../../modules/test-seams";
import {
  middayTimeZone,
  parseOrderStatus,
  parseScenario,
  parseTableAnswer,
  scenarioCart,
  scenarioCatalog,
  scenarioCheckout,
  scenarioPaymentMethods,
  scenarioShop,
  scenarioTables,
} from "../bdd/seam/scenario";
import { cart } from "../support/cart";

const localTime = (zone: string, at: Date) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(at);

describe("behaviour test seam: the scenario's restaurant", () => {
  it("begins at 12:41 in its time zone at every minute of the day (#740)", () => {
    for (let minute = 0; minute < 24 * 60; minute++) {
      const at = new Date(Date.UTC(2026, 10, 24, 0, minute, 59));
      expect(localTime(middayTimeZone(at), at), at.toISOString()).toBe("12:41");
    }
  });

  it.each([15, 30])(
    "keeps its earliest time with %i minutes of lead time for 4 minutes (#740)",
    (minutes) => {
      const begin = new Date("2026-11-24T10:30:59Z");
      const shop = scenarioShop(demoSeed().shop, {}, middayTimeZone(begin));
      const earliest = (at: Date) =>
        earliestWishedTime(at, leadTime(minutes), {
          timeZone: shop.config.timeZone,
          openingHours: shop.openingHours,
          holidays: shop.holidays,
        });
      for (let passed = 1; passed <= 4; passed++) {
        expect(
          earliest(new Date(begin.getTime() + passed * 60_000)),
          `after ${passed} minutes`,
        ).toEqual(earliest(begin));
      }
    },
  );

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

  it("takes orders for later days and has days off when asked (#694)", () => {
    const scenario = parseScenario({ preorderDays: 3, daysOff: [0, 2] });
    // 12:30 of the 31st at +02:00
    const shop = scenarioShop(
      demoSeed().shop,
      scenario,
      "Etc/GMT-2",
      new Date("2026-12-31T10:30:00Z"),
    );
    expect(shop.config.preorderDays).toBe(3);
    expect(shop.holidays.map(({ firstDay, lastDay }) => [firstDay, lastDay]))
      // prettier-ignore
      .toEqual([
        ["2026-12-31", "2026-12-31"],
        ["2027-01-02", "2027-01-02"],
      ]);
    expect(() => parseScenario({ preorderDays: "3" })).toThrow(/preorderDays/);
    expect(() => parseScenario({ daysOff: ["today"] })).toThrow(/daysOff/);
  });

  it("opens several times a day when asked", () => {
    const hours = [
      { from: "10:00", to: "14:30" },
      { from: "17:30", to: "22:00" },
    ];
    expect(parseScenario({ openingHours: hours }).openingHours).toEqual(hours);
    expect(() =>
      parseScenario({ openingHours: [hours[0], { from: "17:30" }] }),
    ).toThrow(/openingHours/);
    const { intervals } = scenarioShop(
      demoSeed().shop,
      { openingHours: hours },
      "Etc/GMT",
    ).openingHours;
    expect(intervals).toHaveLength(14);
    expect(intervals[1]).toMatchObject({
      weekday: 1,
      interval: { opens: { minutes: 1050 }, closes: { minutes: 1320 } },
    });
  });

  it("changes the menu: a dish, a size or an extra, also twice", () => {
    const { catalog } = demoSeed();
    const { menu } = parseScenario({
      menu: [
        { name: "Tiramisu", to: "gone" },
        { name: "Pizza Salami", option: "Groß 40 cm", to: "gone" },
        { name: "Extra Salami", to: "sold out" },
        { name: "Spaghetti Bolognese", to: 9.5 },
        { name: "Spaghetti Bolognese", to: "sold out" },
      ],
    });
    const { dishes } = scenarioCatalog(catalog, { menu });
    const dish = (name: string) => dishes.find((entry) => entry.name === name);
    expect(dish("Tiramisu")).toBeUndefined();
    expect(dish("Pizza Salami")!.variants).toHaveLength(1);
    expect(
      dish("Pizza Salami")!
        .extraGroups.flatMap(({ extras }) => extras)
        .filter(({ available }) => !available)
        .map(({ name }) => name),
    ).toEqual(["Extra Salami"]);
    expect(dish("Spaghetti Bolognese")).toMatchObject({
      available: false,
      price: { amountMinor: 950 },
    });
    expect(() =>
      scenarioCatalog(catalog, { menu: [{ name: "Burger", to: "gone" }] }),
    ).toThrow(/Burger/);
    for (const wrong of [{}, [{ name: "x" }], [{ to: "gone" }]]) {
      expect(() => parseScenario({ menu: wrong })).toThrow(/menu/);
    }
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

  it("has the scenario's contact details, else the demo's", () => {
    const contact = {
      address: {
        street: "Marktplatz 5",
        postalCode: "54321",
        city: "Neustadt",
      },
      telephone: "+49 987 654321",
    };
    const scenario = parseScenario({ contact });
    const { shop } = demoSeed();
    expect(scenarioShop(shop, scenario, "Etc/GMT").config).toMatchObject(
      contact,
    );
    expect(scenarioShop(shop, {}, "Etc/GMT").config.telephone).toBe(
      shop.config.telephone,
    );
    expect(() => parseScenario({ contact: { telephone: "1" } })).toThrow();
  });

  it("takes only a yes or no for a payment method that is held", () => {
    expect(parseScenario({ holdsPaymentMethod: true })).toMatchObject({
      holdsPaymentMethod: true,
    });
    expect(() => parseScenario({ holdsPaymentMethod: 1 })).toThrow();
  });

  it("blocks cash for a delivery when it is for a pickup only", () => {
    const rule = parseScenario({ cashForPickupOnly: true });
    expect(() => parseScenario({ cashForPickupOnly: 1 })).toThrow();
    const byCash = (shippingMethodId: string) =>
      cart({ shippingMethodId, paymentMethodId: "cash" });
    expect(scenarioCart(byCash("delivery"), rule).messages).toMatchObject([
      { code: "payment_method_blocked" },
    ]);
    expect(scenarioCart(byCash("pickup"), rule).messages).toEqual([]);
    expect(scenarioCart(byCash("delivery"), {}).messages).toEqual([]);

    const offered = (scenario: typeof rule, shippingMethodId: string) =>
      scenarioPaymentMethods(
        demoSeed().checkout.paymentMethods!,
        scenario,
        shippingMethodId,
      ).map((method) => method.id);
    expect(offered(rule, "delivery")).not.toContain("cash");
    expect(offered(rule, "pickup")).toContain("cash");
    expect(offered({}, "delivery")).toContain("cash");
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

  it("sells out the dish the scenario names, with its variants", () => {
    const { catalog } = demoSeed();
    const soldOut = "Pizza Margherita";
    expect(parseScenario({ soldOut })).toMatchObject({ soldOut });
    const { dishes } = scenarioCatalog(catalog, { soldOut });
    for (const { name, available, variants } of dishes) {
      expect(available).toBe(name !== soldOut);
      expect(variants.every((entry) => entry.available === available)).toBe(
        true,
      );
    }
    expect(() => scenarioCatalog(catalog, { soldOut: "x" })).toThrow(/no "x"/);
    expect(() => parseScenario({ soldOut: 1 })).toThrow(/soldOut/);
  });

  it("delivers to and takes cash in the scenario's postal code only", () => {
    const rule = parseScenario({ deliversTo: "12347", cashIn: "12345" });
    expect(() => parseScenario({ deliversTo: 12347 })).toThrow(/deliversTo/);
    const blocked = (shippingMethodId: string, postalCode?: string) =>
      scenarioCart(
        cart({ shippingMethodId, paymentMethodId: "cash" }),
        rule,
        postalCode,
      ).messages.map(({ code }) => code);
    expect(blocked("delivery", "12345")).toEqual(["shipping_method_blocked"]);
    expect(blocked("delivery", "12347")).toEqual(["payment_method_blocked"]);
    // without an address no rule about it is met
    expect(blocked("delivery")).toHaveLength(2);
    expect(blocked("pickup", "12345")).toEqual([]);
    const { paymentMethods = [] } = demoSeed().checkout;
    const offered = (postalCode: string) =>
      scenarioPaymentMethods(paymentMethods, rule, "delivery", postalCode);
    expect(offered("12345")).toBe(paymentMethods);
    expect(offered("12347").map(({ id }) => id)).not.toContain("cash");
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

  it("takes only the domain's statuses for an order", () => {
    const change = { number: "10000", status: "in_progress" };
    expect(parseOrderStatus(change)).toEqual(change);
    expect(() => parseOrderStatus({ ...change, status: "done" })).toThrow(
      /in_progress/,
    );
    expect(() => parseOrderStatus({ status: "open" })).toThrow(/number/);
    expect(() => parseOrderStatus(undefined)).toThrow();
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

describe("behaviour test seam: tables (#714)", () => {
  it("offers the scenario's tables, and none by itself", () => {
    const scenario = parseScenario({ tables: [2, 4] });
    const shop = scenarioShop(demoSeed().shop, scenario, "Etc/GMT-2");
    expect(shop.config.reservations).toEqual({
      largestGroup: 4,
      daysAhead: 14,
    });
    expect(scenarioTables(scenario).map(({ seats }) => seats)).toEqual([2, 4]);
    const other = scenarioShop(demoSeed().shop, {}, "Etc/GMT-2");
    expect(other.config.reservations).toBeUndefined();
    expect(() => parseScenario({ tables: ["2"] })).toThrow(TypeError);
  });

  it("knows the restaurant's answers", () => {
    expect(parseTableAnswer({ answer: "declined" })).toBe("declined");
    expect(() => parseTableAnswer({ answer: "maybe" })).toThrow(TypeError);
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
