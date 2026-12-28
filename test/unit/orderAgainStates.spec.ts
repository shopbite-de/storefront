import { beforeAll, describe, expect, it } from "vitest";
import { createMemoryBackend } from "../../server/adapters/memory";
import type { Backend, BackendSession } from "../../server/ports";
import type { CartAddition } from "../../server/ports/CartPort";
import { createOrderAgain } from "../../server/utils/orderAgain";
import {
  dishConfiguration,
  DomainError,
  type Cart,
  type DishConfiguration,
  type Order,
  type Reorder,
} from "../../shared/domain";
import {
  CHEESE,
  COLA,
  LARGE,
  MARGHERITA,
  OLIVES,
  PIZZERIA,
  SALAMI,
  testSession,
} from "../contract/cart.contract";
import { memoryCartSeed } from "../contract/cartFixtures";

/**
 * "Order again" (#674) when answers get lost: every combination of what a
 * press can meet, checked against what really happened. Two presses are
 * repeated with the same attempt id, the third gets its answer.
 *
 * | seen by the server                       | what it does                  |
 * | ---------------------------------------- | ----------------------------- |
 * | a dish has not come (or in part)         | adds what is missing          |
 * | a dish has come, whoever added it        | adds nothing                  |
 * | more has come between two presses        | keeps it, names it            |
 * | more has come during its own write       | takes back that much          |
 * | a dish without its extra, own write      | takes it back, names the dish |
 * | a dish without its extra, before         | keeps it, names both          |
 * | the guest's cart has become smaller      | counts from the smaller one   |
 * | a write nobody has seen landing          | says what to check            |
 * | no answer, no dish as it was sent        | no answer, the attempt stays  |
 *
 * A request of the guest's own (a dish from the menu) can land during a
 * press too: it is no sign of the press's write and stays in the cart.
 */
const COLAS = dishConfiguration({ dishId: COLA });
const PIZZA = dishConfiguration({
  dishId: MARGHERITA,
  extraIds: [CHEESE, OLIVES],
});
/** The pizza as it arrives when the olives have just sold out. */
const REDUCED = dishConfiguration({ dishId: MARGHERITA, extraIds: [CHEESE] });
const PLAIN = dishConfiguration({ dishId: MARGHERITA });

/** A dish neither order holds. */
const OTHER = dishConfiguration({ dishId: SALAMI, variantId: LARGE });

const nameOf = ({ dishId, extraIds }: DishConfiguration) =>
  dishId === COLA
    ? "cola"
    : dishId === SALAMI
      ? "salami"
      : `pizza+${extraIds.length}`;

const ORDERS = {
  "one dish": [{ configuration: PIZZA, quantity: 1 }],
  "two dishes": [
    { configuration: COLAS, quantity: 2 },
    { configuration: PIZZA, quantity: 1 },
  ],
} satisfies Record<string, CartAddition[]>;

const CARTS = {
  empty: [],
  "the same dish": [{ configuration: PIZZA, quantity: 1 }],
  "another form of it": [{ configuration: PLAIN, quantity: 1 }],
} satisfies Record<string, CartAddition[]>;

/** What becomes of a press's write. */
const FATES = [
  "answered, the browser did not hear it",
  "lands, no answer",
  "lands before the next press",
  "lands during the next write",
  "never lands",
] as const;
type Fate = (typeof FATES)[number];

/** What the guest does after a press without an answer. */
const CHANGES = [
  "nothing",
  "adds an ordered dish",
  "adds the whole order",
  "adds the dish without its extras",
  "removes a dish",
  "empties the cart",
] as const;
type Change = (typeof CHANGES)[number];

type Case = Readonly<{
  order: keyof typeof ORDERS;
  before: keyof typeof CARTS;
  fates: readonly [Fate, Fate];
  changes: readonly [Change, Change];
  /** The writes without an answer arrive without the olives. */
  isReduced: boolean;
  /** The guest's own request that lands during a press's write. */
  own?: Readonly<{ configuration: DishConfiguration; press: number }>;
}>;

const PRESSES: Case[] = (
  Object.keys(ORDERS) as (keyof typeof ORDERS)[]
).flatMap((order) =>
  (Object.keys(CARTS) as (keyof typeof CARTS)[]).flatMap((before) =>
    FATES.flatMap((first) =>
      FATES.flatMap((second) =>
        CHANGES.flatMap((one) =>
          CHANGES.flatMap((two) =>
            [false, true].map((isReduced) => ({
              order,
              before,
              fates: [first, second] as const,
              changes: [one, two] as const,
              isReduced,
            })),
          ),
        ),
      ),
    ),
  ),
);

/** The guest does little else: by hand they are covered above. */
const OWN_LATE: Case[] = PRESSES.filter(({ changes }) =>
  changes.every((change) => ["nothing", "empties the cart"].includes(change)),
).flatMap((one) =>
  [OTHER, REDUCED].flatMap((configuration) =>
    [0, 1, 2].map((press) => ({ ...one, own: { configuration, press } })),
  ),
);
const CASES = [...PRESSES, ...OWN_LATE];

const held = (cart: Cart) => {
  const amounts = new Map<string, number>();
  for (const { configuration, quantity } of cart.lines) {
    const name = nameOf(configuration);
    amounts.set(name, (amounts.get(name) ?? 0) + quantity);
  }
  return (name: string) => amounts.get(name) ?? 0;
};
const DISHES = ["salami", "cola", "pizza+2", "pizza+1", "pizza+0"];

let memory: Backend;
const orders = new Map<string, Order>();

beforeAll(async () => {
  memory = createMemoryBackend(memoryCartSeed(PIZZERIA));
  for (const [id, additions] of Object.entries(ORDERS)) {
    const { lines } = await memory.cart.addLines(testSession(), additions);
    orders.set(id, { id, number: "10042", lines } as unknown as Order);
  }
});

async function walk({
  order,
  before,
  fates,
  changes,
  isReduced,
  own: late,
}: Case) {
  const session: BackendSession = testSession();
  if (CARTS[before].length) {
    await memory.cart.addLines(session, CARTS[before]);
  }
  const ordered: readonly CartAddition[] = ORDERS[order];
  /** The guest's own dishes: what nobody may take. */
  const own = new Map<string, number>();
  for (const { configuration, quantity } of CARTS[before]) {
    own.set(nameOf(configuration), quantity);
  }
  const atFirst = new Map(own);
  const inFlight: { during: boolean; land: () => Promise<unknown> }[] = [];
  /** A write landed between two presses although the order was there. */
  let cameTwice = false;
  let writes = 0;
  let pressed = 0;
  /** A press answered although its write is on its way, without a word. */
  let wasQuiet = false;
  let isLate = !!late;
  async function landOwn() {
    if (!isLate || !late || late.press !== pressed) return;
    isLate = false;
    const { configuration } = late;
    await memory.cart.addLine(session, configuration, 1);
    const name = nameOf(configuration);
    own.set(name, (own.get(name) ?? 0) + 1);
  }
  let fate: Fate | undefined;

  const backend: Backend = {
    ...memory,
    orders: { ...memory.orders, getOrder: async (_, id) => orders.get(id)! },
    cart: {
      ...memory.cart,
      addLines: async (given, additions) => {
        writes++;
        await landOwn();
        const during = inFlight.filter((write) => write.during);
        for (const write of during) {
          await write.land();
          inFlight.splice(inFlight.indexOf(write), 1);
        }
        const land = (reduced: boolean) =>
          memory.cart.addLines(
            given,
            additions.map((addition) =>
              reduced && nameOf(addition.configuration) === "pizza+2"
                ? { ...addition, configuration: REDUCED }
                : addition,
            ),
          );
        if (!fate || fate.startsWith("answered")) return land(false);
        if (fate === "lands, no answer") await land(isReduced);
        else {
          inFlight.push({
            during: fate === "lands during the next write",
            land: () => land(isReduced),
          });
        }
        throw new DomainError("backend_unavailable", "No answer.");
      },
    },
  };
  const shop = createOrderAgain();
  const press = () =>
    shop.again({
      backend,
      session,
      visitorKey: "visitor",
      orderId: order,
      attemptId: "attempt-0001",
    });

  async function change(what: Change) {
    const { lines } = await memory.cart.getCart(session);
    const byHand = async (additions: readonly CartAddition[]) => {
      await memory.cart.addLines(session, additions);
      for (const { configuration, quantity } of additions) {
        const name = nameOf(configuration);
        own.set(name, (own.get(name) ?? 0) + quantity);
      }
    };
    if (what === "adds an ordered dish") {
      await byHand([{ ...ordered[0]!, quantity: 1 }]);
    } else if (what === "adds the whole order") await byHand(ordered);
    else if (what === "adds the dish without its extras") {
      await byHand([{ configuration: PLAIN, quantity: 1 }]);
    } else if (what !== "nothing") {
      for (const line of what === "removes a dish" ? lines.slice(0, 1) : lines)
        await memory.cart.removeLine(session, line.id);
    }
    const holds = held(await memory.cart.getCart(session));
    for (const [name, quantity] of own) {
      own.set(name, Math.min(quantity, holds(name)));
    }
  }

  for (const index of [0, 1] as const) {
    fate = fates[index];
    pressed = index;
    await press().then(
      ({ isUnsettled }) => {
        wasQuiet ||= inFlight.length > 0 && !isUnsettled;
      },
      (error: DomainError) => {
        if (error.code !== "backend_unavailable") throw error;
      },
    );
    await landOwn();
    for (const write of inFlight.filter(({ during }) => !during)) {
      if (fates[index] !== "lands before the next press") continue;
      const holds = held(await memory.cart.getCart(session));
      cameTwice ||= DISHES.some(
        (name) => name !== "pizza+0" && holds(name) > (atFirst.get(name) ?? 0),
      );
      await write.land();
      inFlight.splice(inFlight.indexOf(write), 1);
    }
    await change(changes[index]);
  }
  fate = undefined;
  pressed = 2;
  const answer = await press();
  return {
    answer,
    own,
    atFirst,
    ordered,
    inFlight,
    cameTwice,
    wasQuiet,
    writes,
  };
}

type Outcome = Awaited<ReturnType<typeof walk>>;

/** What is wrong with it, in words; nothing when all is well. */
function faultsOf(
  { changes, isReduced, own: late }: Case,
  {
    answer,
    own,
    atFirst,
    ordered,
    inFlight,
    cameTwice,
    wasQuiet,
    writes,
  }: Outcome,
): string[] {
  const holds = held(answer.cart);
  const wants = (name: string) =>
    ordered.find(({ configuration }) => nameOf(configuration) === name)
      ?.quantity ?? 0;
  const told = (name: string): Reorder["lines"][number] | undefined =>
    answer.lines[
      ordered.findIndex(({ configuration }) => nameOf(configuration) === name)
    ];
  // A dish may be there more often than ordered, named, in two cases:
  // - `cameTwice`: a lost write lands between two presses although another one
  //   has brought the dishes, or lands there too. What comes between two
  //   presses may be the guest's, so all of it stays.
  // - A lost write arrives without the olives during the write of a later
  //   press, and with it the guest's own pizza without olives. One of the two
  //   is the guest's, nobody can tell which, so both stay.
  // Both conditions also hold for walks in which nothing is there twice.
  const mayBeTwice =
    cameTwice || (isReduced && late?.configuration === REDUCED);
  const isUntouched = changes.every((change) => change === "nothing");
  const faults: string[] = [];
  const check = (isTrue: boolean, fault: string) => {
    if (!isTrue) faults.push(fault);
  };
  // the whole order added by hand cannot be told from the write
  check(
    !wasQuiet || changes.some((change) => change.startsWith("adds")),
    "an answer while its own write may still land, without a word",
  );
  check(writes <= 3, "more than one write for a press");
  for (const name of DISHES) {
    const is = holds(name);
    const mine = own.get(name) ?? 0;
    const line = told(name);
    check(is >= mine, `${name}: took the guest's own`);
    check(is >= wants(name), `${name}: the order is not complete`);
    if (line) {
      check(
        is - line.added <= (atFirst.get(name) ?? 0),
        `${name}: says fewer than are there`,
      );
      check(line.added <= is, `${name}: says more than are there`);
      check(
        is <= mine + wants(name) || line.problem === "more_in_cart",
        `${name}: too many without a word`,
      );
      if (isUntouched) {
        check(is >= mine + wants(name), `${name}: counts the guest's own`);
        check(
          mayBeTwice || line.problem === null,
          `${name}: a note without a reason`,
        );
        check(mayBeTwice || is === mine + wants(name), `${name}: there twice`);
      }
    } else {
      check(
        is <= mine ||
          answer.isUnsettled ||
          answer.lines.some((entry) =>
            entry.changed.some(
              ({ extras }) => name === `pizza+${extras.length}`,
            ),
          ),
        `${name}: a changed dish without a word`,
      );
    }
  }
  if (isUntouched) {
    check(
      !inFlight.length || answer.isUnsettled,
      "keeps quiet about a write that may still land",
    );
    check(
      !!inFlight.length || isReduced || !answer.isUnsettled,
      "warns although every write has landed",
    );
  }
  return faults;
}

describe("order again when answers get lost", () => {
  it(`keeps its promises in all ${CASES.length} combinations`, async () => {
    const failed: unknown[] = [];
    for (const one of CASES) {
      const outcome = await walk(one);
      const faults = faultsOf(one, outcome);
      if (faults.length) {
        failed.push({
          ...one,
          faults,
          cart: outcome.answer.cart.lines.map(
            ({ configuration, quantity }) =>
              `${quantity} ${nameOf(configuration)}`,
          ),
        });
      }
    }
    expect(failed.length, JSON.stringify(failed.slice(0, 5), null, 1)).toBe(0);
  }, 120_000);
});
