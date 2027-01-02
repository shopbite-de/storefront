/**
 * The running scenario of the behaviour tests on the memory adapter (test
 * seam only, `modules/test-seams.ts`): its restaurant, the mails its
 * backend would have sent and the orders it took.
 */
import { shopLocale } from "#shopbite-locale";
import {
  DomainError,
  type Order,
  type OrderStatus,
} from "../../../shared/domain";
import type { Backend, BackendSession, ShopPort } from "../../../server/ports";
import {
  createMemoryBackend,
  demoSeed,
  type MemoryReservationDesk,
  type MemoryMail,
  type MemorySeed,
} from "../../../server/adapters/memory";
import { forgetfulBackend } from "./forget";
import {
  middayTimeZone,
  scenarioCart,
  scenarioCatalog,
  scenarioCheckout,
  scenarioPaymentMethods,
  scenarioShop,
  scenarioStock,
  scenarioTables,
  type RestaurantScenario,
  type TableAnswer,
} from "./scenario";

type Shop = {
  -readonly [K in keyof MemorySeed["shop"]]: MemorySeed["shop"][K];
};

type Running = {
  scenario: RestaurantScenario;
  /** Read live by the memory checkout (`acceptsOrders`) and the shop port. */
  shop: Shop;
  /** Read live by the memory cart (`shippingCosts`). */
  checkout: MemorySeed["checkout"];
  /** Read live by the memory cart. */
  catalog: MemorySeed["catalog"];
};

/** What the memory backend of the running scenario would have e-mailed. */
export const outbox: MemoryMail[] = [];

/** The orders the running scenario's backend took. */
export const placedOrders: { number: string; email: string }[] = [];

/** The status the restaurant gave an order, by its number. */
const statuses = new Map<string, OrderStatus>();

/** The restaurant changes the status of an order it took. */
export function setOrderStatus(number: string, status: OrderStatus) {
  if (!placedOrders.some((order) => order.number === number)) {
    throw new TypeError(`There is no order ${number}.`);
  }
  statuses.set(number, status);
}

const withStatus = (order: Order): Order => ({
  ...order,
  status: statuses.get(order.number) ?? order.status,
});

const tables: ReturnType<typeof scenarioTables>[number][] = [];
let desk: MemoryReservationDesk | undefined;

/** The requests for a table the running scenario's backend took. */
export const tableRequests = () =>
  (desk?.requests() ?? []).map(({ request, state, reference, devices }) => ({
    ...request,
    state,
    reference,
    /** Where its messages go (#748). */
    endpoints: devices.map(({ endpoint }) => endpoint),
  }));

/** The runtime config reads the environment anew for every request. */
const SWITCHES = {
  hidden: "NUXT_SHOP_BITE_FEATURE_ACCOUNT_RESERVATIONS",
  uncalendared: "NUXT_SHOP_BITE_FEATURE_CALENDAR_ENTRY",
  unmessaged: "NUXT_SHOP_BITE_FEATURE_TABLE_MESSAGES",
} as const;
const switches = Object.values(SWITCHES).map(
  (name) => [name, process.env[name]] as const,
);

/** The restaurant answers the newest request for a table. */
export function answerTableRequest(answer: TableAnswer) {
  if (
    answer === "hidden" ||
    answer === "uncalendared" ||
    answer === "unmessaged"
  ) {
    process.env[SWITCHES[answer]] = "false";
    return;
  }
  const newest = desk?.requests().at(-1);
  if (!newest) throw new TypeError("There is no request for a table.");
  if (answer === "off" || answer === "on") desk!.switchOff(answer === "off");
  else if (answer === "older") desk!.forgetAccounts(true);
  else if (answer === "moved") desk!.move(newest.code, 60);
  else if (answer === "moved later") desk!.move(newest.code, 3 * 1_440);
  else desk!.answer(newest.code, answer);
}

let running: Running | undefined;
let letDaysPass = (_days: number) => {};
let stock: ReadonlyMap<string, number> = new Map();

/** Ends the wait of the payment methods held (`holdsPaymentMethod`). */
let release = () => {};
let released = Promise.resolve();
let held = 0;

/** Payment methods that have reached the backend and wait there. */
export const heldPaymentMethods = () => held;

function holdPaymentMethod(hold: boolean) {
  release();
  if (hold) released = new Promise((resolve) => (release = resolve));
}

/** A ShopPort that answers the running scenario's restaurant. */
function liveShop(shop: Shop): ShopPort {
  return {
    getConfig: async () => structuredClone(shop.config),
    getOpeningHours: async () => structuredClone(shop.openingHours),
    getHolidays: async () => structuredClone(shop.holidays),
    listBranches: async () => structuredClone(shop.branches),
  };
}

/**
 * The memory catalog, whose search fails and whose sections have no answer
 * while the scenario says so.
 */
const scenarioAnswers = (catalog: Backend["catalog"]): Backend["catalog"] => ({
  ...catalog,
  searchDishes: async (...args) => {
    if (running?.scenario.searchFails) {
      throw new DomainError("backend_unavailable", "The search fails.");
    }
    return catalog.searchDishes(...args);
  },
  listDishes: async (...args) => {
    const asked = running;
    while (running === asked && asked?.scenario.sectionDishes === "never") {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    // another scenario has begun: its cache must not get this answer
    if (running !== asked || asked?.scenario.sectionDishes === "error") {
      throw new DomainError("backend_unavailable", "The section fails.");
    }
    return catalog.listDishes(...args);
  },
});

/**
 * A new scenario: a fresh demo restaurant, no visitors, carts, accounts or
 * orders. `backend` is the process's adapter set (`useBackend()`); its
 * ports are swapped in place, so the storefront's own code stays as it is.
 */
export function startScenario(
  backend: Backend,
  scenario: RestaurantScenario,
  now = new Date(),
): Running {
  const demo = demoSeed(shopLocale);
  const shop: Shop = {
    ...scenarioShop(demo.shop, scenario, middayTimeZone(now)),
  };
  const seedCheckout = {
    ...scenarioCheckout(demo.checkout, scenario, shop.config.currency),
  };
  stock = scenarioStock(demo.catalog, scenario);
  holdPaymentMethod(false);
  for (const [name, value] of switches) if (value) process.env[name] = value;
  outbox.length = 0;
  placedOrders.length = 0;
  statuses.clear();
  // the memory checkout reads `seed.shop.config.acceptsOrders` on every
  // order: `changeScenario` swaps the config object in this same `shop`
  const catalog = scenarioCatalog(demo.catalog, scenario);
  tables.splice(0, tables.length, ...scenarioTables(scenario));
  const { backend: memory, pass } = forgetfulBackend(
    createMemoryBackend(
      {
        ...demo,
        shop,
        checkout: seedCheckout,
        catalog,
        // which ones are taken goes by the objects: a change only offers
        // them or not (`scenarioShop`)
        tables,
        cart: {
          vouchers: [],
          ...demo.cart,
          menuNow: () => running?.catalog ?? catalog,
          stockOf: (id) => stock.get(id),
        },
      },
      {
        mail: (mail) => outbox.push(mail),
        pagePaths: shopLocale.pagePaths,
        desk: (opened) => (desk = opened),
      },
    ),
  );
  letDaysPass = pass;
  const postalCodeOf = async (session: BackendSession | undefined) =>
    session &&
    (await memory.checkout.getOrderer(session))?.deliveryAddress.postalCode;
  const checkout: Backend["checkout"] = {
    ...memory.checkout,
    // Shopware calculates the visitor's cart for each of its requests, and
    // the first one uses up what there is to say about it
    getSelection: async (session) => {
      if (session) await memory.cart.getCart(session);
      return memory.checkout.getSelection(session);
    },
    getOrderer: async (session) => {
      await memory.cart.getCart(session);
      return memory.checkout.getOrderer(session);
    },
    listPaymentMethods: async (session) => {
      const { shippingMethodId } = await memory.checkout.getSelection(session);
      return scenarioPaymentMethods(
        await memory.checkout.listPaymentMethods(session),
        running?.scenario ?? scenario,
        shippingMethodId,
        await postalCodeOf(session),
      );
    },
    selectPaymentMethod: async (session, id) => {
      held++;
      await released;
      held--;
      return memory.checkout.selectPaymentMethod(session, id);
    },
    placeOrder: async (session, command) => {
      const order = await memory.checkout.placeOrder(session, command);
      placedOrders.push({ number: order.number, email: order.email });
      return order;
    },
  };
  const cart: Backend["cart"] = {
    ...memory.cart,
    getCart: async (session) =>
      scenarioCart(
        await memory.cart.getCart(session),
        running?.scenario ?? scenario,
        await postalCodeOf(session),
      ),
  };
  const orders: Backend["orders"] = {
    getOrder: async (session, orderId) =>
      withStatus(await memory.orders.getOrder(session, orderId)),
    listOrders: async (...args) => {
      const page = await memory.orders.listOrders(...args);
      return { ...page, orders: page.orders.map(withStatus) };
    },
  };
  Object.assign(backend, {
    ...memory,
    catalog: scenarioAnswers(memory.catalog),
    cart,
    checkout,
    orders,
    shop: liveShop(shop),
  });
  running = { scenario, shop, checkout: seedCheckout, catalog };
  return running;
}

/**
 * Changes the running scenario's restaurant (hours, switch, delivery costs,
 * a dish's main variant, a sold-out dish, the menu, the stock) and keeps its visitors, carts and accounts, e.g. a
 * pause while a guest checks out. The restaurant's time zone stays, so its
 * clock does not jump.
 */
export function changeScenario(
  backend: Backend,
  change: RestaurantScenario,
): Running {
  if (!running) return startScenario(backend, change);
  if (change.daysPass) letDaysPass(change.daysPass);
  if (change.holdsPaymentMethod !== undefined) {
    holdPaymentMethod(change.holdsPaymentMethod);
  }
  const scenario = {
    ...running.scenario,
    ...change,
    menu: [...(running.scenario.menu ?? []), ...(change.menu ?? [])],
    stock: { ...running.scenario.stock, ...change.stock },
  };
  Object.assign(
    running.shop,
    scenarioShop(
      demoSeed(shopLocale).shop,
      scenario,
      running.shop.config.timeZone,
    ),
  );
  Object.assign(
    running.checkout,
    scenarioCheckout(
      demoSeed(shopLocale).checkout,
      scenario,
      running.shop.config.currency,
    ),
  );
  if (change.mainVariant || change.soldOut || change.menu) {
    const demo = demoSeed(shopLocale);
    const catalog = scenarioCatalog(demo.catalog, scenario);
    running.catalog = catalog;
    Object.assign(backend, {
      catalog: scenarioAnswers(
        createMemoryBackend({ ...demo, catalog }).catalog,
      ),
    });
  }
  if (change.tables?.length) {
    tables.splice(0, tables.length, ...scenarioTables(change));
  }
  if (change.stock)
    stock = scenarioStock(demoSeed(shopLocale).catalog, scenario);
  running.scenario = scenario;
  return running;
}
