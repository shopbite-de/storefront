/**
 * The restaurant of one behaviour scenario on the memory adapter (test
 * seam, never in a production build: see `modules/test-seams.ts`).
 *
 * Time is made deterministic without a fake clock: the restaurant's time
 * zone is chosen so that its local time reads 12:41 as the scenario begins
 * (an offset such as `+02:17`), and the opening hours are set around that.
 * Server (ordering window, order placement) and browser (wished time, status
 * pill) both compute in the restaurant's time zone, so they agree, and a
 * scenario behaves the same at any minute of the day the suite runs.
 */
import {
  money,
  openingInterval,
  timeZone,
  type Cart,
  type CartMessage,
  type CurrencyCode,
  type Money,
  type OpeningHours,
  type OrderStatus,
  type PaymentMethod,
  type ShopConfig,
  type TimeZone,
  type Weekday,
} from "../../../shared/domain";
import type { MemorySeed } from "../../../server/adapters/memory";

export type ScenarioHours = Readonly<{ from: string; to: string }>;

const SECTION_DISHES = ["never", "error", "usual"] as const;
export type SectionDishes = (typeof SECTION_DISHES)[number];

/** A change of the menu while the shop runs. */
export type MenuChange = Readonly<{
  /** The name of a dish or of an extra. */
  name: string;
  /** Only this variant of the dish, by the name of its option. */
  option?: string;
  /** Off the menu, sold out, or a new price (also of all its variants). */
  to: "gone" | "sold out" | number;
}>;

export type RestaurantScenario = Readonly<{
  /** Changes of the menu, one after the other; the carts follow at once. */
  menu?: readonly MenuChange[];
  /**
   * Every day the same hours (restaurant time), several openings as a list;
   * `null`: closed all week.
   */
  openingHours?: ScenarioHours | readonly ScenarioHours[] | null;
  /** The restaurant's checkout switch (false: ordering paused). */
  acceptsOrders?: boolean;
  /** How many days ahead it takes orders; none: only for today. */
  preorderDays?: number;
  /** Holidays, in days from the restaurant's today (0: today). */
  daysOff?: readonly number[];
  /** The variant (by the name of its option) a dish's sheet starts with. */
  mainVariant?: Readonly<{ dish: string; option: string }>;
  /** A dish of the menu that is sold out, with all its variants. */
  soldOut?: string;
  /** What is left of a dish (each variant) or an extra, by its name. */
  stock?: Readonly<Record<string, number>>;
  /** An extra that costs nothing, by its name (only as a start). */
  freeExtra?: string;
  /** What a delivery costs (a pickup is free); none: nothing. */
  deliveryCosts?: number;
  /** The backend does not finish saving a payment method while this is on. */
  holdsPaymentMethod?: boolean;
  /** So many days pass; it forgets a visitor after 30 (only as a change). */
  daysPass?: number;
  /** The backend answers no search while this is on. */
  searchFails?: boolean;
  /**
   * How the backend answers the dishes of a section: not while this is
   * "never", with an error, or as usual.
   */
  sectionDishes?: SectionDishes;
  /** Cash is ruled out for a delivery: not offered, the cart blocks it. */
  cashForPickupOnly?: boolean;
  /** A delivery goes to this postal code only: elsewhere the cart blocks it. */
  deliversTo?: string;
  /** Cash is taken in this postal code only: elsewhere like above. */
  cashIn?: string;
  /** The address and telephone in the backend; none: the demo's. */
  contact?: Pick<ShopConfig, "address" | "telephone">;
  /**
   * The tables guests can ask for online (#714), by the seats of each: "1",
   * "2" … in the "Gastraum"; none: guests cannot ask.
   */
  tables?: readonly number[];
  /** It sends messages about them to the guest's device (#748). */
  sendsMessages?: boolean;
}>;

/** The key it sends them with; a browser takes a point of P-256 only. */
export const MESSAGE_KEY =
  "BJ5qDGVkHBpRegNsRlcqHABYpbk1pOhgzY1wGzLLvdaH7siPPylKpFe67bR-aOCcyHkoefmTFGZfXMnLVxL_ZAw";

/** Open 10:00–22:00, around the restaurant's 12:41. */
export const OPEN_HOURS: ScenarioHours = { from: "10:00", to: "22:00" };

const WEEK: Weekday[] = [1, 2, 3, 4, 5, 6, 7];
const HH_MM = /^([01]\d|2[0-4]):[0-5]\d$/;

/**
 * When every scenario begins, in minutes of the restaurant's day: 12:41. Far
 * enough from 13:00, when one restaurant opens (`opens-soon`), that it is
 * still closed after the steps before that (#740). And after 12:15: by the
 * wished time alone the kitchen would start then with a pickup for that
 * opening, so an earlier scenario does not see that it waits (#707).
 *
 * Not at 12:40: wished times are 5 minutes apart, and with 15 or 30 minutes
 * of lead time the earliest one would be 12:55 or 13:10 to the minute, so
 * too early as soon as the minute turns. From 12:41 on it stays the same
 * (13:00 and 13:15) until the end of 12:45, longer than a scenario takes.
 */
const BEGINS_AT = 12 * 60 + 41;

/** The zone, as an offset from UTC, in which `now` reads 12:41. */
export function middayTimeZone(now: Date): TimeZone {
  // -11:18 … +12:41
  const offset = BEGINS_AT - (now.getUTCHours() * 60 + now.getUTCMinutes());
  const two = (part: number) => String(Math.floor(part)).padStart(2, "0");
  const size = Math.abs(offset);
  return timeZone(
    `${offset < 0 ? "-" : "+"}${two(size / 60)}:${two(size % 60)}`,
  );
}

function parseHours(value: unknown): ScenarioHours {
  const { from, to } = Object(value) as Record<string, unknown>;
  if (
    typeof from !== "string" ||
    typeof to !== "string" ||
    !HH_MM.test(from) ||
    !HH_MM.test(to)
  ) {
    throw new TypeError("openingHours is { from: HH:MM, to: HH:MM }.");
  }
  return { from, to };
}

function parseMenu(value: unknown): MenuChange[] {
  if (!Array.isArray(value)) throw new TypeError("menu is a list.");
  return value.map((entry) => {
    const { name, option, to } = Object(entry) as Record<string, unknown>;
    if (
      typeof name !== "string" ||
      (option !== undefined && typeof option !== "string") ||
      (to !== "gone" && to !== "sold out" && !(Number(to) >= 0))
    ) {
      throw new TypeError(
        'A change of the menu is { name, option?, to: "gone" | "sold out" | price }.',
      );
    }
    return { name, option, to: to as MenuChange["to"] };
  });
}

/** Checks a request body; throws a message for the 400 answer. */
export function parseScenario(body: unknown): RestaurantScenario {
  if (body === undefined || body === null || body === "") return {};
  if (typeof body !== "object" || Array.isArray(body)) {
    throw new TypeError("The scenario is an object.");
  }
  const {
    openingHours,
    acceptsOrders,
    preorderDays,
    daysOff,
    mainVariant,
    soldOut,
    stock,
    freeExtra,
    deliveryCosts,
    holdsPaymentMethod,
    daysPass,
    searchFails,
    sectionDishes,
    cashForPickupOnly,
    deliversTo,
    cashIn,
    contact,
    menu,
    tables,
    sendsMessages,
    ...rest
  } = body as Record<string, unknown>;
  const unknown = Object.keys(rest);
  if (unknown.length) {
    throw new TypeError(`Unknown scenario keys: ${unknown.join(", ")}.`);
  }
  if (acceptsOrders !== undefined && typeof acceptsOrders !== "boolean") {
    throw new TypeError("acceptsOrders is a boolean.");
  }
  const parsed: {
    preorderDays?: number;
    daysOff?: readonly number[];
    mainVariant?: { dish: string; option: string };
    soldOut?: string;
    stock?: Record<string, number>;
    freeExtra?: string;
    deliveryCosts?: number;
    holdsPaymentMethod?: boolean;
    daysPass?: number;
    searchFails?: boolean;
    sectionDishes?: SectionDishes;
    cashForPickupOnly?: boolean;
    deliversTo?: string;
    cashIn?: string;
    contact?: Pick<ShopConfig, "address" | "telephone">;
    menu?: readonly MenuChange[];
    tables?: readonly number[];
    sendsMessages?: boolean;
  } = {};
  if (sendsMessages !== undefined) {
    if (typeof sendsMessages !== "boolean") {
      throw new TypeError("sendsMessages is a boolean.");
    }
    parsed.sendsMessages = sendsMessages;
  }
  if (tables !== undefined) {
    if (!Array.isArray(tables) || !tables.every(Number.isInteger)) {
      throw new TypeError("tables are the seats of each, e.g. [2, 4].");
    }
    parsed.tables = tables;
  }
  if (preorderDays !== undefined) {
    if (!Number.isInteger(preorderDays)) {
      throw new TypeError("preorderDays is a number of days.");
    }
    parsed.preorderDays = preorderDays as number;
  }
  if (daysOff !== undefined) {
    if (!Array.isArray(daysOff) || !daysOff.every(Number.isInteger)) {
      throw new TypeError("daysOff are days from today, e.g. [0, 2].");
    }
    parsed.daysOff = daysOff;
  }
  if (menu !== undefined) parsed.menu = parseMenu(menu);
  if (contact !== undefined) {
    const { address, telephone } = Object(contact) as Record<string, unknown>;
    const { street, postalCode, city } = Object(address) as Record<
      string,
      unknown
    >;
    if (
      typeof street !== "string" ||
      typeof postalCode !== "string" ||
      typeof city !== "string" ||
      typeof telephone !== "string"
    ) {
      throw new TypeError(
        "contact is { address: { street, postalCode, city }, telephone }.",
      );
    }
    parsed.contact = { address: { street, postalCode, city }, telephone };
  }
  for (const [key, value] of Object.entries({ deliversTo, cashIn })) {
    if (value === undefined) continue;
    if (typeof value !== "string") {
      throw new TypeError(`${key} is a postal code.`);
    }
    parsed[key as "deliversTo" | "cashIn"] = value;
  }
  if (soldOut !== undefined) {
    if (typeof soldOut !== "string") {
      throw new TypeError("soldOut is the name of a dish.");
    }
    parsed.soldOut = soldOut;
  }
  if (freeExtra !== undefined) {
    if (typeof freeExtra !== "string") {
      throw new TypeError("freeExtra is the name of an extra.");
    }
    parsed.freeExtra = freeExtra;
  }
  if (stock !== undefined) {
    const left = Object(stock) as Record<string, unknown>;
    if (!Object.values(left).every((count) => Number.isInteger(count))) {
      throw new TypeError("stock is { name: number }.");
    }
    parsed.stock = left as Record<string, number>;
  }
  if (cashForPickupOnly !== undefined) {
    if (typeof cashForPickupOnly !== "boolean") {
      throw new TypeError("cashForPickupOnly is a boolean.");
    }
    parsed.cashForPickupOnly = cashForPickupOnly;
  }
  if (searchFails !== undefined) {
    if (typeof searchFails !== "boolean") {
      throw new TypeError("searchFails is a boolean.");
    }
    parsed.searchFails = searchFails;
  }
  if (sectionDishes !== undefined) {
    if (!SECTION_DISHES.includes(sectionDishes as SectionDishes)) {
      throw new TypeError(`sectionDishes is ${SECTION_DISHES.join(" or ")}.`);
    }
    parsed.sectionDishes = sectionDishes as SectionDishes;
  }
  if (daysPass !== undefined) {
    if (typeof daysPass !== "number" || !(daysPass >= 1)) {
      throw new TypeError("daysPass is a number from 1.");
    }
    parsed.daysPass = daysPass;
  }
  if (holdsPaymentMethod !== undefined) {
    if (typeof holdsPaymentMethod !== "boolean") {
      throw new TypeError("holdsPaymentMethod is a boolean.");
    }
    parsed.holdsPaymentMethod = holdsPaymentMethod;
  }
  if (deliveryCosts !== undefined) {
    if (typeof deliveryCosts !== "number" || !(deliveryCosts >= 0)) {
      throw new TypeError("deliveryCosts is an amount, e.g. 2.5.");
    }
    parsed.deliveryCosts = deliveryCosts;
  }
  if (mainVariant !== undefined) {
    const { dish, option } = Object(mainVariant) as Record<string, unknown>;
    if (typeof dish !== "string" || typeof option !== "string") {
      throw new TypeError("mainVariant is { dish: name, option: name }.");
    }
    parsed.mainVariant = { dish, option };
  }
  if (openingHours !== undefined && openingHours !== null) {
    const hours = Array.isArray(openingHours)
      ? openingHours.map(parseHours)
      : parseHours(openingHours);
    return { openingHours: hours, acceptsOrders, ...parsed };
  }
  return { openingHours, acceptsOrders, ...parsed };
}

const ORDER_STATUSES: readonly OrderStatus[] = [
  "open",
  "in_progress",
  "completed",
  "cancelled",
];

/** Checks the body of `PATCH /api/_test/orders`; throws like above. */
export function parseOrderStatus(body: unknown): {
  number: string;
  status: OrderStatus;
} {
  const { number, status } = Object(body) as Record<string, unknown>;
  if (
    typeof number !== "string" ||
    !ORDER_STATUSES.includes(status as OrderStatus)
  ) {
    throw new TypeError(
      `An order's status is { number, status: ${ORDER_STATUSES.join(" | ")} }.`,
    );
  }
  return { number, status: status as OrderStatus };
}

const TABLE_ANSWERS = [
  "confirmed",
  "declined",
  "expired",
  "cancelled",
  // an hour later
  "moved",
  // three days later
  "moved later",
  // the shop has no reservations at all for a while
  "off",
  "on",
  // its plugin knows nothing of tables in accounts (#746)
  "older",
  // the storefront's switch for them is off (#746)
  "hidden",
  // and the one for the guest's calendar (#747)
  "uncalendared",
  // and the one for messages to the guest's device (#748)
  "unmessaged",
] as const;
export type TableAnswer = (typeof TABLE_ANSWERS)[number];

/** Checks the body of `PATCH /api/_test/reservations`; throws like above. */
export function parseTableAnswer(body: unknown): TableAnswer {
  const { answer } = Object(body) as Record<string, unknown>;
  if (!TABLE_ANSWERS.includes(answer as TableAnswer)) {
    throw new TypeError(`answer is ${TABLE_ANSWERS.join(" | ")}.`);
  }
  return answer as TableAnswer;
}

/** The scenario's tables as the memory backend has them. */
export const scenarioTables = ({
  tables = [],
}: RestaurantScenario): NonNullable<MemorySeed["tables"]> =>
  tables.map((seats, index) => ({
    name: String(index + 1),
    room: { id: "room", name: "Gastraum" },
    seats,
  }));

const toMoney = (amount: number, currency: CurrencyCode) =>
  money(Math.round(amount * 100), currency);

/** The restaurant's hours: every day the same, or closed all week. */
export function scenarioHours(
  hours: RestaurantScenario["openingHours"],
): OpeningHours {
  const used = hours === undefined ? OPEN_HOURS : (hours ?? []);
  return {
    intervals: WEEK.flatMap((weekday) =>
      [used].flat().map(({ from, to }: ScenarioHours) => ({
        weekday,
        interval: openingInterval(from, to),
      })),
    ),
  };
}

/** The menu with the scenario's main variant and sold-out dish. */
export function scenarioCatalog(
  menu: MemorySeed["catalog"],
  { mainVariant, soldOut, freeExtra, menu: changes = [] }: RestaurantScenario,
): MemorySeed["catalog"] {
  const offered = soldOut === undefined ? menu : withoutDish(menu, soldOut);
  const base = changes.reduce(
    withChange,
    freeExtra ? withFreeExtra(offered, freeExtra) : offered,
  );
  if (!mainVariant) return base;
  const dish = base.dishes.find((entry) => entry.name === mainVariant.dish);
  const option = dish?.variantGroups
    .flatMap((group) => group.options)
    .find((entry) => entry.name === mainVariant.option);
  const main = dish?.variants.find((variant) =>
    variant.optionIds.includes(option?.id ?? ""),
  );
  if (!main) {
    throw new TypeError(
      `"${mainVariant.dish}" has no variant "${mainVariant.option}".`,
    );
  }
  return {
    ...base,
    dishes: base.dishes.map((entry) =>
      entry === dish ? { ...entry, mainVariantId: main.id } : entry,
    ),
  };
}

type MenuEntry = { available: boolean; price: Money };

/** The menu after one change; throws when nothing on it has the name. */
function withChange(
  menu: MemorySeed["catalog"],
  { name, option, to }: MenuChange,
): MemorySeed["catalog"] {
  let found = false;
  const changed = <T extends MenuEntry>(entry: T): T[] => {
    found = true;
    if (to === "gone") return [];
    return [
      to === "sold out"
        ? { ...entry, available: false }
        : { ...entry, price: toMoney(to, entry.price.currency) },
    ];
  };
  const dishes = menu.dishes.flatMap((given) => {
    const dish = {
      ...given,
      extraGroups: given.extraGroups.map((group) => ({
        ...group,
        extras: group.extras.flatMap((extra) =>
          !option && extra.name === name ? changed(extra) : [extra],
        ),
      })),
    };
    if (dish.name !== name) return [dish];
    const optionId = dish.variantGroups
      .flatMap((group) => group.options)
      .find((entry) => entry.name === option)?.id;
    const variants = dish.variants.flatMap((variant) =>
      !option || variant.optionIds.includes(optionId ?? "")
        ? changed(variant)
        : [variant],
    );
    const whole = option ? [dish] : changed(dish);
    return whole.map((entry) => ({ ...entry, variants }));
  });
  if (!found) throw new TypeError(`The menu has no "${option ?? name}".`);
  return { ...menu, dishes };
}

const withFreeExtra = (
  menu: MemorySeed["catalog"],
  name: string,
): MemorySeed["catalog"] => ({
  ...menu,
  dishes: menu.dishes.map((dish) => ({
    ...dish,
    extraGroups: dish.extraGroups.map((group) => ({
      ...group,
      extras: group.extras.map((extra) =>
        extra.name === name
          ? { ...extra, price: { ...extra.price, amountMinor: 0 } }
          : extra,
      ),
    })),
  })),
});

function withoutDish(
  menu: MemorySeed["catalog"],
  name: string,
): MemorySeed["catalog"] {
  if (!menu.dishes.some((dish) => dish.name === name)) {
    throw new TypeError(`The menu has no "${name}".`);
  }
  return {
    ...menu,
    dishes: menu.dishes.map((dish) =>
      dish.name === name
        ? {
            ...dish,
            available: false,
            variants: dish.variants.map((variant) => ({
              ...variant,
              available: false,
            })),
          }
        : dish,
    ),
  };
}

/** What is left by id: a dish and its variants, or an extra, by its name. */
export function scenarioStock(
  menu: MemorySeed["catalog"],
  { stock = {} }: RestaurantScenario,
): ReadonlyMap<string, number> {
  return new Map(
    Object.entries(stock).flatMap(([name, left]) => {
      const ids = menu.dishes.flatMap((dish) => [
        ...(dish.name === name
          ? [dish.id, ...dish.variants.map(({ id }) => id)]
          : []),
        ...dish.extraGroups
          .flatMap(({ extras }) => extras)
          .filter((extra) => extra.name === name)
          .map(({ id }) => id),
      ]);
      if (!ids.length) throw new TypeError(`The menu has no "${name}".`);
      return ids.map((id) => [id, left] as const);
    }),
  );
}

/** Whether the shop's rules allow cash with this method and address. */
const takesCash = (
  { cashForPickupOnly, cashIn }: RestaurantScenario,
  shippingMethodId: string | null,
  postalCode: string | undefined,
) =>
  !(cashForPickupOnly && shippingMethodId === "delivery") &&
  // like Shopware's address rules: none matches before there is an address
  (cashIn === undefined || cashIn === postalCode);

/** The cart as a shop with the scenario's rules answers it. */
export function scenarioCart(
  cart: Cart,
  scenario: RestaurantScenario,
  postalCode?: string,
): Cart {
  const { shippingMethodId, paymentMethodId } = cart;
  const { deliversTo } = scenario;
  const messages: CartMessage[] = [];
  if (
    shippingMethodId === "delivery" &&
    deliversTo !== undefined &&
    deliversTo !== postalCode
  ) {
    messages.push({
      code: "shipping_method_blocked",
      severity: "error",
      text: "No delivery to this postal code.",
      subjectId: "delivery",
      subjectName: "Lieferung",
    });
  }
  if (
    paymentMethodId === "cash" &&
    !takesCash(scenario, shippingMethodId, postalCode)
  ) {
    messages.push({
      code: "payment_method_blocked",
      severity: "error",
      text: "No cash here.",
      subjectId: "cash",
      subjectName: "Barzahlung",
    });
  }
  return messages.length
    ? { ...cart, messages: [...cart.messages, ...messages] }
    : cart;
}

/** The payment methods such a shop offers with the method and address. */
export function scenarioPaymentMethods(
  methods: readonly PaymentMethod[],
  scenario: RestaurantScenario,
  shippingMethodId: string | null,
  postalCode?: string,
): readonly PaymentMethod[] {
  return takesCash(scenario, shippingMethodId, postalCode)
    ? methods
    : methods.filter((method) => method.id !== "cash");
}

/** The demo's shipping methods, a delivery at the scenario's costs. */
export function scenarioCheckout(
  base: MemorySeed["checkout"],
  { deliveryCosts }: RestaurantScenario,
  currency: CurrencyCode,
): MemorySeed["checkout"] {
  if (deliveryCosts === undefined) return base;
  return {
    ...base,
    shippingCosts: Object.fromEntries(
      base.shippingMethods
        .filter((method) => method.fulfillment === "delivery")
        .map((method) => [method.id, toMoney(deliveryCosts, currency)]),
    ),
  };
}

/**
 * The shop of a scenario: the demo restaurant in `zone`, with the
 * scenario's hours and switch (open 10:00–22:00 and taking orders unless
 * it says otherwise), no holidays.
 */
export function scenarioShop(
  base: MemorySeed["shop"],
  scenario: RestaurantScenario,
  zone: TimeZone,
  now = new Date(),
): MemorySeed["shop"] {
  const { preorderDays, daysOff = [] } = scenario;
  return {
    ...base,
    config: {
      ...base.config,
      ...scenario.contact,
      timeZone: zone,
      acceptsOrders: scenario.acceptsOrders ?? true,
      ...(preorderDays && { preorderDays }),
      ...(scenario.tables?.length && {
        reservations: {
          largestGroup: Math.max(...scenario.tables),
          daysAhead: 14,
        },
      }),
      ...(scenario.sendsMessages && { tableMessages: { key: MESSAGE_KEY } }),
    },
    openingHours: scenarioHours(scenario.openingHours),
    // the zone has no clock changes: a day has 24 hours
    holidays: daysOff.map((days) => {
      const day = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(
        now.getTime() + days * 86_400_000,
      );
      return { id: `day-off-${days}`, firstDay: day, lastDay: day };
    }) as unknown as MemorySeed["shop"]["holidays"],
  };
}
