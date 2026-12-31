import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  seeCart,
  type GuestChange,
  type SeenCart,
} from "../../app/utils/cartChanges";
import { answerOrder } from "../../app/utils/answerOrder";
import { createCartRevisions } from "../../server/utils/cartRevision";
import type { BackendSession } from "../../server/ports";
import {
  DomainError,
  type CartAnswer,
  type CartLine,
  type CartMessage,
} from "../../shared/domain";
import { cart, cartLine } from "../support/cart";
import { eur } from "../support/dishes";

/**
 * Random shopping in two tabs of one browser, also with an earlier order put
 * into the cart again (#674), answers in any order, late or lost (#660):
 * a guest's own change must never be told as the shop's. With one server
 * process that holds always; with several the revisions of the others are
 * unknown, so a rest is counted and bounded here. The time is a virtual one:
 * with real timers the order of the answers, and so the count, was another in
 * each run.
 */
type Line = { dish: string; extras: string[]; quantity: number };
const EXTRAS: Record<string, string> = { sal: "Salami", oli: "Oliven" };
/** The earlier order of `reorders`. */
const ORDERED: Line[] = [
  { dish: "A", extras: ["sal"], quantity: 1 },
  { dish: "B", extras: [], quantity: 2 },
];
/** What becomes of a press to order again. */
const FATES = [
  "heard",
  "not heard by the browser",
  "a part of it lands later",
  "no answer, lands later",
  "no answer, never lands",
] as const;
const RUNS = Number(process.env.CART_CHANGES_RUNS ?? 200);

/** mulberry32: the same run for the same seed. */
function randomOf(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const toLine = (id: string, line: Line): CartLine =>
  cartLine({
    id,
    name: line.dish,
    quantity: line.quantity,
    extras: line.extras.map((extra) => ({
      id: extra,
      name: EXTRAS[extra]!,
      unitPrice: eur(1),
    })),
    configuration: {
      dishId: line.dish,
      variantId: null,
      extraIds: [...line.extras],
      removedIngredientIds: [],
    },
  });

async function shop(
  seed: number,
  options: {
    processes: number;
    stockDrops?: boolean;
    inTurn?: boolean;
    /** The fates of orders put into the cart again. */
    reorders?: readonly (typeof FATES)[number][];
  },
) {
  const random = randomOf(seed);
  const pick = <T>(list: readonly T[]) =>
    list[Math.floor(random() * list.length)]!;
  const wait = (ms: number) =>
    new Promise((resolve) => setTimeout(resolve, ms));
  const onTheWay = () => wait(Math.floor(random() * 4));

  const lines = new Map<string, Line>();
  const idOf = ({ dish, extras }: Omit<Line, "quantity">) =>
    `${dish}|${[...extras].sort().join()}`;
  function put({ dish, extras, quantity }: Line) {
    const id = idOf({ dish, extras });
    const there = lines.get(id)?.quantity ?? 0;
    lines.set(id, { dish, extras: [...extras], quantity: there + quantity });
  }
  const stock: Record<string, number> = {};
  const left = (id: string) => stock[id] ?? Infinity;
  /** Dishes the shop really changed. */
  const changedByShop = new Set<string>();
  function calculate() {
    for (const [id, line] of [...lines]) {
      const extras = line.extras.filter((extra) => left(extra) > 0);
      const most = Math.min(left(line.dish), ...extras.map(left));
      if (extras.length < line.extras.length || line.quantity > most) {
        changedByShop.add(line.dish);
      }
      line.extras = extras;
      line.quantity = Math.min(line.quantity, most);
      if (line.quantity <= 0) lines.delete(id);
    }
    return cart({ lines: [...lines].map(([id, line]) => toLine(id, line)) });
  }

  const processes = Array.from({ length: options.processes }, () =>
    createCartRevisions(),
  );
  const session = { read: async () => "token" } as unknown as BackendSession;
  let visitorsTurn: Promise<unknown> = Promise.resolve();

  let stored: SeenCart | null = null;
  const told: CartMessage[] = [];

  function openTab() {
    const order = answerOrder();
    let shown: readonly CartMessage[] = [];
    let queue: Promise<unknown> = Promise.resolve();
    let seen: SeenCart["lines"] = [];
    function see(next: CartAnswer, change: GuestChange) {
      const before = shown;
      stored = seeCart(next, stored, change, stored?.changes ?? shown);
      seen = stored.lines;
      shown = stored.changes;
      told.push(
        ...shown.filter(
          (message) =>
            !before.some(
              (entry) => JSON.stringify(entry) === JSON.stringify(message),
            ),
        ),
      );
    }
    return {
      seen: () => seen,
      async load() {
        const counts = order.ask();
        await onTheWay();
        const answer = await pick(processes).read(session, async () => {
          await onTheWay();
          const now = calculate();
          await onTheWay();
          return now;
        });
        await onTheWay();
        if (counts()) see(answer, "none");
      },
      write(change: GuestChange, apply: () => void) {
        const job = queue.then(async () => {
          await onTheWay();
          const turn = visitorsTurn.then(() =>
            pick(processes).write(session, async () => {
              await onTheWay();
              calculate();
              apply();
              const now = calculate();
              await onTheWay();
              return now;
            }),
          );
          visitorsTurn = turn;
          const answer = await turn;
          await onTheWay();
          order.outdate();
          see(answer, change);
        });
        queue = job;
        return job;
      },
      /** `POST /api/account/orders/<id>/again`, then `GET /api/cart`. */
      reorder(fate: (typeof FATES)[number]) {
        const later: Promise<unknown>[] = [];
        const landLater = (all: readonly Line[]) =>
          later.push(wait(5 + random() * 20).then(() => all.forEach(put)));
        const job = queue.then(async () => {
          await onTheWay();
          const turn = visitorsTurn.then(() =>
            pick(processes).write(
              session,
              async () => {
                await onTheWay();
                calculate();
                if (fate.startsWith("no answer")) {
                  if (fate === "no answer, lands later") landLater(ORDERED);
                  throw new DomainError("backend_unavailable", "No answer.");
                }
                const [first, ...rest] = ORDERED;
                put(first!);
                if (fate === "a part of it lands later") landLater(rest);
                else rest.forEach(put);
                const now = calculate();
                await onTheWay();
                return now;
              },
              () => fate === "a part of it lands later",
            ),
          );
          visitorsTurn = turn.catch(() => {});
          const answer = await turn.catch(() => null);
          await onTheWay();
          if (!answer || fate === "not heard by the browser") {
            void this.load();
            return;
          }
          order.outdate();
          see(answer, {
            reordered: ORDERED.map(({ dish }) => dish),
            quantity: 3,
          });
        });
        queue = job;
        return job.then(() => Promise.all(later)).then(() => this.load());
      },
    };
  }

  const tabs = [openTab(), openTab()];
  const jobs: Promise<unknown>[] = [];
  for (let step = 0; step < 25; step++) {
    const tab = pick(tabs);
    const dice = random();
    if (options.stockDrops && dice < 0.12) {
      stock[pick(["A", "B", "sal"])] = Math.floor(random() * 3);
      continue;
    }
    let job: Promise<unknown>;
    if (options.reorders && random() < 0.15) {
      job = tab.reorder(pick(options.reorders));
    } else if (dice < 0.4) {
      job = tab.load();
    } else if (dice < 0.75 || !tab.seen().length) {
      const dish = pick(["A", "B"]);
      const extras = pick([[], ["sal"], ["oli", "sal"]]);
      const quantity = 1 + Math.floor(random() * 2);
      job = tab.write(
        {
          added: {
            dishId: dish,
            variantId: null,
            extraIds: extras,
            removedIngredientIds: [],
            quantity,
          },
          extraNames: EXTRAS,
        },
        () => put({ dish, extras, quantity }),
      );
    } else {
      const { id } = pick(tab.seen());
      const quantity = Math.floor(random() * 4);
      job = tab.write({ lineId: id, quantity }, () => {
        const line = lines.get(id);
        if (line) line.quantity = quantity;
        if (!quantity) lines.delete(id);
      });
    }
    if (options.inTurn) await job;
    jobs.push(job);
    if (random() < 0.5) await wait(Math.floor(random() * 6));
  }
  await Promise.all(jobs);
  return {
    told,
    wrong: told.filter(
      ({ subjectName }) => !changedByShop.has(subjectName!.split(" ")[0]!),
    ),
  };
}

async function shopOften(options: Parameters<typeof shop>[1]) {
  let isDone = false;
  const all = Promise.all(
    Array.from({ length: RUNS }, (_, seed) => shop(seed + 1, options)),
  ).finally(() => (isDone = true));
  while (!isDone) await vi.advanceTimersByTimeAsync(10);
  const runs = await all;
  const result = {
    told: runs.flatMap((run) => run.told).length,
    wrong: runs.flatMap((run) => run.wrong).length,
    runsWithWrong: runs.filter((run) => run.wrong.length).length,
  };
  if (process.env.CART_CHANGES_RUNS) console.log(options, result);
  return result;
}

describe("a guest's own changes in two tabs are never told as the shop's", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["one after the other", { processes: 1, inTurn: true }],
    ["at the same time", { processes: 1 }],
    ["one after the other, two processes", { processes: 2, inTurn: true }],
  ])("%s", async (_, options) => {
    expect((await shopOften(options)).wrong).toBe(0);
  });

  it("while stock drops too, which is told", async () => {
    const { told, wrong } = await shopOften({ processes: 1, stockDrops: true });
    expect(wrong).toBe(0);
    expect(told).toBeGreaterThan(0);
  });

  it.each(FATES)("also with an earlier order again: %s", async (fate) => {
    const options = { processes: 1, reorders: [fate] };
    expect((await shopOften(options)).wrong).toBe(0);
  });

  it("which tells what the shop changes after an answer nobody heard", async () => {
    const { told, wrong } = await shopOften({
      processes: 1,
      stockDrops: true,
      reorders: ["heard", "not heard by the browser"],
    });
    expect(wrong).toBe(0);
    expect(told).toBeGreaterThan(0);
  });

  it("at the same time, two processes", async () => {
    // until the browser has met the second process
    const { runsWithWrong } = await shopOften({ processes: 2 });
    expect(runsWithWrong).toBeLessThanOrEqual(RUNS / 100);
  });
});
