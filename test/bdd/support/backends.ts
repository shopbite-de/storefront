/**
 * The backend a behaviour scenario runs against, from the outside: how it
 * is set to the restaurant a scenario needs and where its mails go. The
 * storefront under test reaches it only through its own adapter.
 *
 * - memory: the storefront's in-memory adapter, controlled through the
 *   test seam of a SHOPBITE_TEST_SEAMS=1 build (`test/bdd/seam/`); the
 *   restaurant's clock reads 12:41 when a scenario begins.
 * - shopware: a Shopware with the ShopBite plugin seeded like the public
 *   quickstart (github.com/shopbite-de/shopbite), controlled through its
 *   Admin API, mails in Mailpit; the restaurant's clock is Berlin's.
 */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import type { APIRequestContext } from "@playwright/test";

export type BackendName = "memory" | "shopware";

/** How the memory backend answers the dishes of a section. */
export type SectionDishes = "never" | "error" | "usual";

export type RestaurantScenario = Readonly<{
  /**
   * `open`: open now and for hours to come (default); `closed-for-today`:
   * today's opening hours are over (it opens again tomorrow). Memory only:
   * `lunch-and-dinner`: lunch runs and dinner follows; `before-dinner`: the
   * same day after lunch; `dinner-only`: before the only opening of the day;
   * `afternoon-and-dinner`: before the first of two; `opens-soon`: the same,
   * in the last hour before it; `lunch-ends-soon`: too late for a delivery at
   * lunch, not for a pickup, and dinner follows; `into-the-night`: from the evening until
   * after midnight.
   */
  hours?:
    | "open"
    | "closed-for-today"
    | "lunch-and-dinner"
    | "before-dinner"
    | "dinner-only"
    | "afternoon-and-dinner"
    | "opens-soon"
    | "lunch-ends-soon"
    | "into-the-night";
  /** The checkout switch (false: ordering paused). Default: true. */
  acceptsOrders?: boolean;
  /** How many days ahead it takes orders (#694). Default: only for today. */
  preorderDays?: number;
  /** Its holidays, in days from its today (0: today). Default: none. */
  daysOff?: readonly number[];
}>;

/** What the kitchen (receipt printer) and the backoffice do with an order. */
export type HandledStatus = "in_progress" | "completed" | "cancelled";

/** Where the restaurant is and how to call it. */
export type RestaurantContact = Readonly<{
  address: Readonly<{ street: string; postalCode: string; city: string }>;
  telephone: string;
}>;

/** The memory restaurant's clock begins at 12:41 (test/bdd/seam/scenario.ts). */
const MEMORY_HOURS = {
  open: { from: "10:00", to: "22:00" },
  "closed-for-today": { from: "06:00", to: "11:00" },
  "lunch-and-dinner": [
    { from: "10:00", to: "14:30" },
    { from: "17:30", to: "22:00" },
  ],
  "before-dinner": [
    { from: "10:00", to: "11:30" },
    { from: "17:30", to: "22:00" },
  ],
  "dinner-only": { from: "17:30", to: "22:00" },
  "afternoon-and-dinner": [
    { from: "14:00", to: "16:00" },
    { from: "17:30", to: "22:00" },
  ],
  "lunch-ends-soon": [
    { from: "10:00", to: "13:05" },
    { from: "17:30", to: "22:00" },
  ],
  "into-the-night": [
    { from: "00:00", to: "01:30" },
    { from: "17:00", to: "24:00" },
  ],
  "opens-soon": [
    { from: "13:00", to: "14:30" },
    { from: "17:30", to: "22:00" },
  ],
};

/** A mail the backend sent, as far as the scenarios read it. */
export type SentMail = Readonly<{ to: string; links: readonly string[] }>;

export interface Backend {
  readonly name: BackendName;
  /**
   * During a scenario: guests can ask for these tables online (#714), by
   * the seats of each; none: they cannot (memory only).
   */
  offerTables(seats: readonly number[]): Promise<void>;
  /** The restaurant answers the newest request (memory only). */
  answerTableRequest(
    answer:
      | "confirmed"
      | "declined"
      | "expired"
      | "cancelled"
      | "moved"
      | "moved later"
      | "off"
      | "on"
      | "hidden"
      | "uncalendared"
      | "unmessaged",
  ): Promise<void>;
  /** The restaurant sends messages to devices, or none any more. */
  sendMessages(does: boolean): Promise<void>;
  /** The requests for a table it took (memory only). */
  tableRequests(): Promise<
    readonly {
      name: string;
      phone: string;
      people: number;
      state: string;
      reference: string;
      endpoints: readonly string[];
    }[]
  >;
  /** Before every scenario: the restaurant of the scenario. */
  start(scenario?: RestaurantScenario): Promise<void>;
  /** During a scenario: changes the restaurant, visitors stay. */
  change(scenario: RestaurantScenario): Promise<void>;
  /** During a scenario: the address and telephone the backend has. */
  setContact(contact: RestaurantContact): Promise<void>;
  /** During a scenario: the variant (by its option) a dish starts with. */
  setMainVariant(dish: string, option: string): Promise<void>;
  /** During a scenario: a dish is sold out (memory only). */
  sellOut(dish: string): Promise<void>;
  /** During a scenario: what is left of a dish or an extra (0: sold out). */
  setStock(name: string, left: number): Promise<void>;
  /** Before a visitor comes: an extra costs nothing. */
  makeFree(extra: string): Promise<void>;
  /**
   * Whether the storefront can tell a dish without a main variant; a
   * Shopware whose ShopBite plugin does not say so starts it with any.
   */
  namesMainVariant(): Promise<boolean>;
  /** Whether the restaurant can take orders for later days (plugin 1.17.0). */
  takesPreorders(): Promise<boolean>;
  /** During a scenario: what "Lieferung" costs; "Abholung" is free. */
  setDeliveryCosts(amount: number): Promise<void>;
  /**
   * During a scenario: whether the backend takes endlessly to save a
   * payment method (memory only).
   */
  holdPaymentMethod(hold: boolean): Promise<void>;
  /** How many payment methods it holds now (memory only). */
  heldPaymentMethods(): Promise<number>;
  /** During a scenario: whether every search fails (memory only). */
  failSearch(fails: boolean): Promise<void>;
  /**
   * During a scenario: how the dishes of a section are answered, which the
   * suggestions of the search are (memory only).
   */
  answerSectionDishes(answer: SectionDishes): Promise<void>;
  /** During a scenario: so many days pass at the backend without a visit. */
  letDaysPass(days: number): Promise<void>;
  /** A login lasts for weeks (the shopware project), not Shopware's day. */
  keepsLogins(): Promise<boolean>;
  /** During a scenario: the guest can choose between two payment methods. */
  offerTwoPayments(): Promise<void>;
  /** During a scenario: a delivery cannot be paid in cash (memory only). */
  takeCashForPickupOnly(): Promise<void>;
  /** During a scenario: "Lieferung" goes to this postal code only. */
  deliverOnlyTo(postalCode: string): Promise<void>;
  /** During a scenario: cash is taken there only (memory only). */
  takeCashOnlyIn(postalCode: string): Promise<void>;
  /**
   * During a scenario: a dish or an extra (or one variant, by the name of
   * its option) leaves the menu, is sold out, or costs `to`.
   */
  changeMenu(
    name: string,
    to: "gone" | "sold out" | number,
    option?: string,
  ): Promise<void>;
  /** After every scenario: leaves the backend as the next one expects it. */
  finish(): Promise<void>;
  /** Numbers of the orders placed with this e-mail since the scenario started. */
  ordersBy(email: string): Promise<string[]>;
  /** During a scenario: the status of the one order placed with this e-mail. */
  setOrderStatus(email: string, status: HandledStatus): Promise<void>;
  /** Mails to `to` since the scenario started (waits up to `timeoutMs`). */
  mailsTo(to: string, timeoutMs?: number): Promise<SentMail[]>;
}

export function backendName(
  env: Readonly<Record<string, string | undefined>> = process.env,
): BackendName {
  const name = env.NUXT_SHOP_BITE_BACKEND || "shopware";
  if (name !== "memory" && name !== "shopware") {
    throw new Error(`No behaviour test driver for backend "${name}".`);
  }
  return name;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function poll<T>(
  read: () => Promise<T[]>,
  timeoutMs: number,
): Promise<T[]> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const found = await read();
    if (found.length || Date.now() >= until) return found;
    await sleep(500);
  }
}

/** SQL in the stack's database: no API reaches the visitors' contexts. */
const database = (sql: string) =>
  promisify(execFile)("docker", [
    "compose",
    "-p",
    process.env.BDD_PROJECT ?? "bdd",
    "exec",
    "-T",
    "database",
    "mariadb",
    "-ushopware",
    "-pshopware",
    "shopware",
    "-e",
    sql,
  ]);

// --- memory ----------------------------------------------------------------

function memoryBackend(request: APIRequestContext): Backend {
  const send = async (
    method: "POST" | "PATCH",
    scenario: RestaurantScenario & {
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
      contact?: RestaurantContact;
      tables?: readonly number[];
      sendsMessages?: boolean;
      menu?: readonly {
        name: string;
        to: "gone" | "sold out" | number;
        option?: string;
      }[];
    },
  ) => {
    const response = await request.fetch("/api/_test/scenario", {
      method,
      data: {
        ...(scenario.hours && { openingHours: MEMORY_HOURS[scenario.hours] }),
        ...(scenario.acceptsOrders !== undefined && {
          acceptsOrders: scenario.acceptsOrders,
        }),
        ...(scenario.preorderDays !== undefined && {
          preorderDays: scenario.preorderDays,
        }),
        ...(scenario.daysOff && { daysOff: scenario.daysOff }),
        ...(scenario.mainVariant && { mainVariant: scenario.mainVariant }),
        ...(scenario.soldOut && { soldOut: scenario.soldOut }),
        ...(scenario.stock && { stock: scenario.stock }),
        ...(scenario.freeExtra && { freeExtra: scenario.freeExtra }),
        ...(scenario.deliveryCosts !== undefined && {
          deliveryCosts: scenario.deliveryCosts,
        }),
        ...(scenario.searchFails !== undefined && {
          searchFails: scenario.searchFails,
        }),
        ...(scenario.sectionDishes && {
          sectionDishes: scenario.sectionDishes,
        }),
        ...(scenario.holdsPaymentMethod !== undefined && {
          holdsPaymentMethod: scenario.holdsPaymentMethod,
        }),
        ...(scenario.daysPass && { daysPass: scenario.daysPass }),
        ...(scenario.cashForPickupOnly !== undefined && {
          cashForPickupOnly: scenario.cashForPickupOnly,
        }),
        ...(scenario.deliversTo && { deliversTo: scenario.deliversTo }),
        ...(scenario.sendsMessages !== undefined && {
          sendsMessages: scenario.sendsMessages,
        }),
        ...(scenario.contact && { contact: scenario.contact }),
        ...(scenario.tables && { tables: scenario.tables }),
        ...(scenario.cashIn && { cashIn: scenario.cashIn }),
        ...(scenario.menu && { menu: scenario.menu }),
      },
    });
    if (response.status() === 404) {
      throw new Error(
        "The storefront has no test seam: build it with SHOPBITE_TEST_SEAMS=1 and run it with NUXT_SHOP_BITE_BACKEND=memory (CLAUDE.md, Behaviour tests).",
      );
    }
    if (!response.ok()) {
      throw new Error(
        `${method} /api/_test/scenario: HTTP ${response.status()} ${await response.text()}`,
      );
    }
  };
  const ordersBy = async (email: string) => {
    const response = await request.get("/api/_test/orders");
    const { orders } = (await response.json()) as {
      orders: { number: string; email: string }[];
    };
    return orders
      .filter((order) => order.email.toLowerCase() === email.toLowerCase())
      .map((order) => order.number);
  };
  return {
    name: "memory",
    start: (scenario = {}) => send("POST", scenario),
    change: (scenario) => send("PATCH", scenario),
    setContact: (contact) => send("PATCH", { contact }),
    setMainVariant: (dish, option) =>
      send("PATCH", { mainVariant: { dish, option } }),
    sellOut: (soldOut) => send("PATCH", { soldOut }),
    setStock: (name, left) => send("PATCH", { stock: { [name]: left } }),
    makeFree: (freeExtra) => send("POST", { freeExtra }),
    namesMainVariant: async () => true,
    takesPreorders: async () => true,
    setDeliveryCosts: (deliveryCosts) => send("PATCH", { deliveryCosts }),
    failSearch: (searchFails) => send("PATCH", { searchFails }),
    answerSectionDishes: (sectionDishes) => send("PATCH", { sectionDishes }),
    holdPaymentMethod: (holdsPaymentMethod) =>
      send("PATCH", { holdsPaymentMethod }),
    async heldPaymentMethods() {
      const response = await request.get("/api/_test/held");
      return ((await response.json()) as { held: number }).held;
    },
    letDaysPass: (daysPass) => send("PATCH", { daysPass }),
    keepsLogins: async () => true,
    // the demo restaurant takes cash and card
    offerTwoPayments: async () => {},
    offerTables: (tables) => send("PATCH", { tables }),
    sendMessages: (sendsMessages) => send("PATCH", { sendsMessages }),
    async answerTableRequest(answer) {
      const response = await request.patch("/api/_test/reservations", {
        data: { answer },
      });
      if (!response.ok()) {
        throw new Error(
          `PATCH /api/_test/reservations: HTTP ${response.status()} ${response.statusText()}`,
        );
      }
    },
    async tableRequests() {
      const response = await request.get("/api/_test/reservations");
      return (await response.json()).requests;
    },
    takeCashForPickupOnly: () => send("PATCH", { cashForPickupOnly: true }),
    deliverOnlyTo: (deliversTo) => send("PATCH", { deliversTo }),
    takeCashOnlyIn: (cashIn) => send("PATCH", { cashIn }),
    changeMenu: (name, to, option) =>
      send("PATCH", { menu: [{ name, to, option }] }),
    finish: async () => {},
    ordersBy,
    async setOrderStatus(email, status) {
      const [number] = await ordersBy(email);
      const response = await request.patch("/api/_test/orders", {
        data: { number, status },
      });
      if (!response.ok()) {
        throw new Error(
          `PATCH /api/_test/orders: HTTP ${response.status()} ${response.statusText()}`,
        );
      }
    },
    mailsTo: (to, timeoutMs = 2000) =>
      poll(async () => {
        const response = await request.get("/api/_test/mails");
        const { mails } = (await response.json()) as {
          mails: { to: string; url: string }[];
        };
        return mails
          .filter((mail) => mail.to.toLowerCase() === to.toLowerCase())
          .map((mail) => ({ to: mail.to, links: [mail.url] }));
      }, timeoutMs),
  };
}

// --- shopware ----------------------------------------------------------------

const ORDERING_OPEN = "ShopBitePlugin.config.isCheckoutEnabled";
const PREORDER_DAYS = "ShopBitePlugin.config.preorderDays";
const CHANNEL_NAME = process.env.BDD_SALES_CHANNEL ?? "ShopBite";
/**
 * The quickstart's hours, every day 00:00–23:59 (Berlin time), and hours
 * that are over for today whenever the suite runs: 00:00–00:01.
 */
const SHOPWARE_HOURS = {
  open: { from: "00:00", to: "23:59" },
  "closed-for-today": { from: "00:00", to: "00:01" },
};

/** Berlin's clock reads any time: a day of two openings has none left at night. */
function shopwareHours(hours: NonNullable<RestaurantScenario["hours"]>) {
  if (hours in SHOPWARE_HOURS) {
    return SHOPWARE_HOURS[hours as keyof typeof SHOPWARE_HOURS];
  }
  throw new Error(`No hours "${hours}" on the quickstart (@memory-only).`);
}

function shopwareBackend(request: APIRequestContext): Backend {
  const shopware = process.env.BDD_SHOPWARE_URL ?? "http://localhost:8000";
  const mailpit = process.env.BDD_MAILPIT_URL ?? "http://localhost:8025";
  const purgeSecret = process.env.NUXT_CACHE_PURGE_SECRET;
  let bearer: string | undefined;
  let channelId: string | undefined;

  async function admin(method: string, path: string, data?: unknown) {
    if (!bearer) {
      const response = await request.post(`${shopware}/api/oauth/token`, {
        data: {
          grant_type: "password",
          client_id: "administration",
          scope: "write",
          username: process.env.BDD_ADMIN_USER ?? "admin",
          password: process.env.BDD_ADMIN_PASSWORD ?? "shopbite",
        },
      });
      if (!response.ok()) {
        throw new Error(`Admin API login: HTTP ${response.status()}`);
      }
      bearer = (await response.json()).access_token;
    }
    const response = await request.fetch(`${shopware}/api${path}`, {
      method,
      data,
      headers: {
        authorization: `Bearer ${bearer}`,
        accept: "application/json",
      },
    });
    if (!response.ok()) {
      throw new Error(
        `${method} ${path}: HTTP ${response.status()} ${(await response.text()).slice(0, 300)}`,
      );
    }
    return response.status() === 204 ? null : response.json();
  }

  async function channel(): Promise<string> {
    if (channelId) return channelId;
    const found = await admin("POST", "/search/sales-channel", {
      filter: [{ type: "equals", field: "name", value: CHANNEL_NAME }],
    });
    channelId = found.data[0]?.id;
    if (!channelId) {
      throw new Error(
        `No sales channel "${CHANNEL_NAME}": did the quickstart setup run?`,
      );
    }
    return channelId;
  }

  async function setHours(hours: { from: string; to: string }) {
    const id = await channel();
    const current = await admin("POST", "/search/shopbite-business-hour", {
      filter: [{ type: "equals", field: "salesChannelId", value: id }],
    });
    const { from, to } = hours;
    await admin("POST", "/_action/sync", [
      {
        action: "upsert",
        entity: "shopbite_business_hour",
        payload: current.data.map((hour: Record<string, unknown>) => ({
          id: hour.id,
          salesChannelId: hour.salesChannelId,
          dayOfWeek: hour.dayOfWeek,
          openingTime: from,
          closingTime: to,
        })),
      },
    ]);
  }

  let hasPreorderDays = false;
  /** The holidays a scenario entered. */
  let holidays: string[] = [];

  /** At midday: a time near midnight in UTC is another day in Berlin. */
  async function setDaysOff(daysOff: readonly number[]) {
    for (const id of holidays) {
      await admin("DELETE", `/shopbite-holiday/${id}`);
    }
    holidays = [];
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Berlin",
    }).format(new Date());
    for (const days of daysOff) {
      const day = new Date(Date.parse(today) + days * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const id = randomUUID().replaceAll("-", "");
      await admin("POST", "/shopbite-holiday", {
        id,
        salesChannelId: await channel(),
        start: `${day}T12:00:00.000Z`,
        end: `${day}T12:00:00.000Z`,
      });
      holidays.push(id);
    }
  }

  async function setRestaurant(scenario: RestaurantScenario) {
    if (scenario.hours) await setHours(shopwareHours(scenario.hours));
    if (scenario.acceptsOrders !== undefined) {
      await admin("POST", "/_action/system-config/batch", {
        [await channel()]: { [ORDERING_OPEN]: scenario.acceptsOrders },
      });
    }
    if (scenario.preorderDays !== undefined) {
      hasPreorderDays = scenario.preorderDays > 0;
      await admin("POST", "/_action/system-config/batch", {
        [await channel()]: { [PREORDER_DAYS]: scenario.preorderDays },
      });
    }
    if (scenario.daysOff) await setDaysOff(scenario.daysOff);
    await purgeLayout();
  }

  /** The storefront caches the layout data (hours, switch) for a minute. */
  async function purgeLayout() {
    if (!purgeSecret) return;
    const response = await request.post("/api/_cache/purge", {
      headers: { authorization: `Bearer ${purgeSecret}` },
      data: { layout: true },
    });
    if (!response.ok()) {
      throw new Error(`cache purge: HTTP ${response.status()}`);
    }
  }

  let hasContact = false;

  /** The plugin's card "Contact & location"; null empties it (as seeded). */
  async function putContact(contact: RestaurantContact | null) {
    hasContact = contact !== null;
    const { street, postalCode, city } = contact?.address ?? {};
    await admin("POST", "/_action/system-config/batch", {
      [await channel()]: {
        "ShopBitePlugin.config.addressStreet": street ?? null,
        "ShopBitePlugin.config.addressPostalCode": postalCode ?? null,
        "ShopBitePlugin.config.addressCity": city ?? null,
        "ShopBitePlugin.config.telephone": contact?.telephone ?? null,
      },
    });
    await purgeLayout();
  }

  let hasDeliveryCosts = false;

  /** The quickstart's "Lieferung". */
  async function deliveryMethod() {
    const found = await admin("POST", "/search/shipping-method", {
      filter: [
        { type: "equals", field: "technicalName", value: "shopbite_delivery" },
      ],
      associations: { prices: {} },
    });
    const [method] = found.data;
    if (!method) throw new Error('No shipping method "shopbite_delivery".');
    return method;
  }

  /** The delivery's rule of the scenario, and the one it had before. */
  let areaRule:
    { id: string; methodId: string; before: string | null } | undefined;

  async function putDeliveryArea(postalCode: string) {
    const method = await deliveryMethod();
    const id = randomUUID().replaceAll("-", "");
    await admin("POST", "/rule", {
      id,
      name: `bdd delivery to ${postalCode}`,
      priority: 1,
      conditions: [
        {
          type: "customerShippingZipCode",
          value: { operator: "=", zipCodes: [postalCode] },
        },
      ],
    });
    areaRule = {
      id,
      methodId: method.id,
      before: method.availabilityRuleId ?? null,
    };
    await admin("PATCH", `/shipping-method/${method.id}`, {
      availabilityRuleId: id,
    });
  }

  async function removeDeliveryArea() {
    if (!areaRule) return;
    const { id, methodId, before } = areaRule;
    areaRule = undefined;
    await admin("PATCH", `/shipping-method/${methodId}`, {
      availabilityRuleId: before,
    });
    await admin("DELETE", `/rule/${id}`);
  }

  /** The one price of the quickstart's delivery method (free when seeded). */
  async function putDeliveryCosts(amount: number) {
    const method = await deliveryMethod();
    const [price] = method.prices ?? [];
    if (!price) throw new Error('No price of the method "shopbite_delivery".');
    hasDeliveryCosts = amount > 0;
    await admin("PATCH", `/shipping-method/${method.id}`, {
      prices: [
        {
          id: price.id,
          currencyPrice: price.currencyPrice.map(
            (entry: Record<string, unknown>) => ({
              ...entry,
              gross: amount,
              net: amount,
            }),
          ),
        },
      ],
    });
  }

  /** Dishes given a main variant; the quickstart's menu has none. */
  const withMainVariant = new Set<string>();

  async function putMainVariant(dishId: string, mainVariantId: string | null) {
    await admin("PATCH", `/product/${dishId}`, {
      variantListingConfig: { displayParent: true, mainVariantId },
    });
    if (!purgeSecret) return;
    const response = await request.post("/api/_cache/purge", {
      headers: { authorization: `Bearer ${purgeSecret}` },
      data: { products: [dishId] },
    });
    if (!response.ok()) {
      throw new Error(`cache purge: HTTP ${response.status()}`);
    }
  }

  /** What `changeMenu` changed, as it was before. */
  const changedProducts = new Map<string, Record<string, unknown>>();

  async function putProduct(id: string, data: Record<string, unknown>) {
    await admin("PATCH", `/product/${id}`, data);
    if (!purgeSecret) return;
    await request.post("/api/_cache/purge", {
      headers: { authorization: `Bearer ${purgeSecret}` },
      data: { products: [id] },
    });
  }

  /** Products whose stock a scenario changed, as they were. */
  const stocks = new Map<string, { stock: number; isCloseout: boolean }>();
  /** Prices of extras a scenario made free, as they were. */
  const prices = new Map<string, unknown>();

  /** A payment method added; the quickstart takes only cash. */
  let addedPayment: string | undefined;

  const open = { hours: "open", acceptsOrders: true } as const;
  return {
    name: "shopware",
    async start(scenario = {}) {
      await setRestaurant({ ...open, ...scenario });
    },
    change: setRestaurant,
    setContact: putContact,
    async setMainVariant(dish, option) {
      const found = await admin("POST", "/search/product", {
        filter: [
          { type: "equals", field: "parent.name", value: dish },
          { type: "equals", field: "options.name", value: option },
        ],
        limit: 1,
      });
      const variant = found.data[0];
      if (!variant) throw new Error(`"${dish}" has no variant "${option}".`);
      withMainVariant.add(variant.parentId);
      await putMainVariant(variant.parentId, variant.id);
    },
    async sellOut() {
      throw new Error("The quickstart sells nothing out (@memory-only).");
    },
    async setStock(name, left) {
      const found = await admin("POST", "/search/product", {
        filter: [
          {
            type: "multi",
            operator: "or",
            queries: [
              { type: "equals", field: "name", value: name },
              { type: "equals", field: "parent.name", value: name },
            ],
          },
        ],
        includes: { product: ["id", "stock", "isCloseout"] },
      });
      if (!found.data.length) throw new Error(`The menu has no "${name}".`);
      for (const { id, stock, isCloseout } of found.data) {
        if (!stocks.has(id)) stocks.set(id, { stock, isCloseout });
        await admin("PATCH", `/product/${id}`, {
          stock: left,
          isCloseout: true,
        });
      }
    },
    async makeFree(extra) {
      const found = await admin("POST", "/search/product", {
        filter: [{ type: "equals", field: "name", value: extra }],
        includes: { product: ["id", "price"] },
      });
      if (!found.data.length) throw new Error(`The menu has no "${extra}".`);
      for (const { id, price } of found.data) {
        if (!prices.has(id)) prices.set(id, price);
        await admin("PATCH", `/product/${id}`, {
          price: price.map((entry: object) => ({ ...entry, gross: 0, net: 0 })),
        });
      }
    },
    async namesMainVariant() {
      const found = await admin("POST", "/search/product", {
        filter: [{ type: "range", field: "childCount", parameters: { gt: 0 } }],
        limit: 1,
      });
      const response = await request.post(
        `${shopware}/store-api/product/${found.data[0]?.id}`,
        {
          headers: {
            "sw-access-key": process.env.NUXT_SHOPWARE_ACCESS_TOKEN ?? "",
          },
        },
      );
      if (!response.ok()) {
        throw new Error(`Store API product: HTTP ${response.status()}`);
      }
      const { product } = await response.json();
      return "shopbiteMainVariant" in (product.extensions ?? {});
    },
    async takesPreorders() {
      const response = await request.get(
        `${shopware}/store-api/shopbite/config`,
        {
          headers: {
            "sw-access-key": process.env.NUXT_SHOPWARE_ACCESS_TOKEN ?? "",
          },
        },
      );
      if (!response.ok()) {
        throw new Error(`Store API config: HTTP ${response.status()}`);
      }
      return "preorderDays" in (await response.json());
    },
    setDeliveryCosts: putDeliveryCosts,
    async offerTables() {
      throw new Error("The quickstart has no tables (@memory-only).");
    },
    async answerTableRequest() {
      throw new Error("The quickstart has no tables (@memory-only).");
    },
    async sendMessages() {
      throw new Error("The quickstart has no tables (@memory-only).");
    },
    async tableRequests() {
      throw new Error("The quickstart has no tables (@memory-only).");
    },
    async failSearch() {
      throw new Error("A Shopware's search cannot fail (@memory-only).");
    },
    async answerSectionDishes() {
      throw new Error("A Shopware's sections always answer (@memory-only).");
    },
    async holdPaymentMethod() {
      throw new Error("A Shopware cannot be held (@memory-only).");
    },
    async heldPaymentMethods() {
      throw new Error("A Shopware cannot be held (@memory-only).");
    },
    letDaysPass: async (days) => {
      await database(
        `UPDATE sales_channel_api_context SET updated_at = updated_at - INTERVAL ${Math.trunc(days)} DAY`,
      );
    },
    async keepsLogins() {
      const send = async (method: string, token?: string) => {
        const response = await request.fetch(`${shopware}/store-api/context`, {
          method,
          data: method === "PATCH" ? {} : undefined,
          headers: {
            "sw-access-key": process.env.NUXT_SHOPWARE_ACCESS_TOKEN ?? "",
            ...(token && { "sw-context-token": token }),
          },
        });
        if (!response.ok()) {
          throw new Error(`Store API context: HTTP ${response.status()}`);
        }
        return response.headers()["sw-context-token"]!;
      };
      // of a visitor of its own: does Shopware still know them after 29 days?
      const token = await send("PATCH");
      if (!/^\w+$/.test(token)) throw new Error("Not a context token.");
      await database(
        `UPDATE sales_channel_api_context SET updated_at = updated_at - INTERVAL 29 DAY WHERE token = '${token}'`,
      );
      return (await send("GET", token)) === token;
    },
    async takeCashForPickupOnly() {
      throw new Error("The quickstart has no such rule (@memory-only).");
    },
    deliverOnlyTo: putDeliveryArea,
    async takeCashOnlyIn() {
      throw new Error("The quickstart has no such rule (@memory-only).");
    },
    async changeMenu(name, to, option) {
      const found = await admin("POST", "/search/product", {
        filter: option
          ? [
              { type: "equals", field: "parent.name", value: name },
              { type: "equals", field: "options.name", value: option },
            ]
          : [
              { type: "equals", field: "name", value: name },
              { type: "equals", field: "parentId", value: null },
            ],
        limit: 1,
      });
      const [product] = found.data;
      if (!product) throw new Error(`No product "${option ?? name}".`);
      const { id, active, stock, isCloseout, price } = product;
      if (!changedProducts.has(id)) {
        changedProducts.set(id, { active, stock, isCloseout, price });
      }
      await putProduct(
        id,
        to === "gone"
          ? { active: false }
          : to === "sold out"
            ? { stock: 0, isCloseout: true }
            : {
                price: price.map((entry: Record<string, unknown>) => ({
                  ...entry,
                  gross: to,
                  net: to / 1.07,
                })),
              },
      );
    },
    async offerTwoPayments() {
      const found = await admin("POST", "/search/payment-method", {
        filter: [
          {
            type: "equals",
            field: "technicalName",
            value: "payment_invoicepayment",
          },
        ],
      });
      const id = found.data[0]?.id;
      if (!id) throw new Error('No payment method "payment_invoicepayment".');
      await admin("PATCH", `/payment-method/${id}`, { active: true });
      await admin("PATCH", `/sales-channel/${await channel()}`, {
        paymentMethods: [{ id }],
      });
      addedPayment = id;
    },
    async finish() {
      if (addedPayment) {
        await admin(
          "DELETE",
          `/sales-channel/${await channel()}/payment-methods/${addedPayment}`,
        );
        addedPayment = undefined;
      }
      for (const [id, before] of changedProducts) await putProduct(id, before);
      changedProducts.clear();
      for (const [id, before] of stocks) {
        await admin("PATCH", `/product/${id}`, before);
      }
      stocks.clear();
      for (const [id, price] of prices) {
        await admin("PATCH", `/product/${id}`, { price });
      }
      prices.clear();
      await removeDeliveryArea();
      if (hasContact) await putContact(null);
      if (hasDeliveryCosts) await putDeliveryCosts(0);
      for (const dishId of withMainVariant) await putMainVariant(dishId, null);
      withMainVariant.clear();
      await setRestaurant({
        ...open,
        ...(hasPreorderDays && { preorderDays: 0 }),
        ...(holidays.length && { daysOff: [] }),
      });
    },
    async ordersBy(email) {
      const found = await admin("POST", "/search/order", {
        filter: [
          { type: "equals", field: "orderCustomer.email", value: email },
        ],
        includes: { order: ["orderNumber"] },
      });
      return found.data.map(
        (order: { orderNumber: string }) => order.orderNumber,
      );
    },
    async setOrderStatus(email, status) {
      const found = await admin("POST", "/search/order", {
        filter: [
          { type: "equals", field: "orderCustomer.email", value: email },
        ],
        includes: { order: ["id"] },
      });
      // the transitions of Shopware's order state machine
      const transition = {
        in_progress: "process",
        completed: "complete",
        cancelled: "cancel",
      }[status];
      await admin(
        "POST",
        `/_action/order/${found.data[0]?.id}/state/${transition}`,
      );
    },
    mailsTo: (to, timeoutMs = 30_000) =>
      poll(async () => {
        const response = await request.get(
          `${mailpit}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`,
        );
        const { messages } = (await response.json()) as {
          messages: { ID: string }[];
        };
        return Promise.all(
          messages.map(async ({ ID }) => {
            const message = await (
              await request.get(`${mailpit}/api/v1/message/${ID}`)
            ).json();
            const links = [
              ...new Set(
                String(message.Text ?? "").match(/https?:\/\/[^\s"<>]+/g) ?? [],
              ),
            ];
            return { to, links };
          }),
        );
      }, timeoutMs),
  };
}

export function createBackend(
  name: BackendName,
  request: APIRequestContext,
): Backend {
  return name === "memory" ? memoryBackend(request) : shopwareBackend(request);
}
