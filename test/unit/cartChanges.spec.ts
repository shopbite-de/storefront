import { describe, expect, it } from "vitest";
import {
  cartRows,
  doubtfulLines,
  seeCart,
  type GuestChange,
  type SeenCart,
} from "../../app/utils/cartChanges";
import type { CartAnswer, CartLine } from "../../shared/domain";
import { cart, cartLine } from "../support/cart";
import { eur } from "../support/dishes";

/** What the guest is told of the cart (#660); the table is in the PR. */
const SALAMI = { id: "salami", name: "Extra Salami", unitPrice: eur(100) };

const line = (
  id: string,
  quantity: number,
  extras: CartLine["extras"] = [],
  dishId = id,
): CartLine =>
  cartLine({
    id,
    name: id,
    quantity,
    extras,
    configuration: {
      dishId,
      variantId: null,
      extraIds: extras.map((extra) => extra.id),
      removedIngredientIds: [],
    },
  });

const answer = (
  lines: CartLine[],
  revision: string | null = "1",
  follows: string | null = revision,
): CartAnswer => ({
  ...cart({ lines }),
  revision: revision && `p1:${revision}`,
  follows: follows && `p1:${follows}`,
});

const seen = (lines: CartLine[], revision = "1"): SeenCart =>
  seeCart(answer(lines, revision), null, "none", []);

const told = (
  before: SeenCart | null,
  next: CartAnswer,
  change?: GuestChange,
) =>
  seeCart(next, before, change, before?.changes ?? []).changes.map(
    ({ code, subjectName, extraName, quantity }) =>
      [code, subjectName, extraName ?? quantity].filter(
        (part) => part !== undefined,
      ),
  );

const add = (
  dishId: string,
  quantity: number,
  extraIds: string[] = [],
): GuestChange => ({
  added: {
    dishId,
    variantId: null,
    extraIds,
    removedIngredientIds: [],
    quantity,
  },
  extraNames: { salami: "Extra Salami" },
});

describe("the place of a dish that is gone", () => {
  const rows = (lines: string[], { changes }: SeenCart) =>
    cartRows(
      lines.map((id) => ({ id })),
      changes,
    ).map(({ id, gone }) => (gone ? `(${id})` : id));
  const see = (before: SeenCart, ids: string[], change: GuestChange = "none") =>
    seeCart(
      answer(ids.map((id) => line(id, 1))),
      before,
      change,
      before.changes,
    );
  const before = seen(["A", "B", "C", "D"].map((id) => line(id, 1)));

  it("is where the dish was", () => {
    expect(rows(["A", "C", "D"], see(before, ["A", "C", "D"]))).toEqual([
      ...["A", "(B)", "C", "D"],
    ]);
    expect(rows(["B", "D"], see(before, ["B", "D"]))).toEqual([
      ...["(A)", "B", "(C)", "D"],
    ]);
    expect(rows([], see(before, []))).toEqual(["(A)", "(B)", "(C)", "(D)"]);
  });

  it("stays when another one goes, by the shop or by the guest", () => {
    const first = see(before, ["A", "B", "D"]);
    const second = see(first, ["B", "D"]);
    expect(rows(["B", "D"], second)).toEqual(["(A)", "B", "(C)", "D"]);
    const third = see(second, ["D"], { lineId: "B", quantity: 0 });
    expect(rows(["D"], third)).toEqual(["(A)", "(C)", "D"]);
  });

  it("is the end when it is not known", () => {
    const changes = see(before, ["A", "C", "D"]).changes.map(
      ({ at: _, ...change }) => change,
    );
    expect(rows(["A"], { ...before, changes })).toEqual(["A", "(B)"]);
  });
});

describe("an earlier order put into the cart again", () => {
  const before = seen([
    line("pizza|sal", 1, [SALAMI], "Pizza"),
    line("Cola", 3),
    line("Tiramisu", 1),
  ]);
  const again: GuestChange = { reordered: ["Pizza", "Cola"], quantity: 2 };
  const plainPizza = line("pizza", 1, [], "Pizza");

  it.each([
    [
      "more of its dishes",
      [
        line("pizza|sal", 2, [SALAMI], "Pizza"),
        line("Cola", 5),
        line("Tiramisu", 1),
      ],
      [],
    ],
    [
      "its own dishes in any other form or quantity",
      [plainPizza, line("Cola", 1), line("Tiramisu", 1)],
      [],
    ],
    [
      "another dish that is gone",
      [line("pizza|sal", 2, [SALAMI], "Pizza"), line("Cola", 5)],
      [["dish_unavailable", "Tiramisu"]],
    ],
  ])("%s", (_, lines, news) => {
    expect(told(before, answer(lines, "2", "1"), again)).toEqual(news);
  });
});

describe("a change of the shop", () => {
  const before = seen([line("Pizza", 5, [SALAMI]), line("Cola", 2)]);

  it("names the dish that sold out", () => {
    expect(told(before, answer([line("Cola", 2)]), "none")).toEqual([
      ["dish_unavailable", "Pizza +Extra Salami"],
    ]);
  });

  it("names the extra that sold out together with its dish", () => {
    expect(
      told(before, answer([line("Pizza", 5), line("Cola", 2)]), "none"),
    ).toEqual([["dish_unavailable", "Pizza", "Extra Salami"]]);
  });

  it("names the new quantity, lowered or raised", () => {
    expect(
      told(
        before,
        answer([line("Pizza", 3, [SALAMI]), line("Cola", 6)]),
        "none",
      ),
    ).toEqual([
      ["quantity_adjusted", "Pizza +Extra Salami", 3],
      ["quantity_adjusted", "Cola", 6],
    ]);
  });

  it("is told of the last dish too", () => {
    expect(told(seen([line("Cola", 2)]), answer([]), "none")).toEqual([
      ["dish_unavailable", "Cola"],
    ]);
  });

  it("is told next to the guest's own change", () => {
    expect(
      told(before, answer([line("Cola", 3)], "2", "1"), {
        lineId: "Cola",
        quantity: 3,
      }),
    ).toEqual([["dish_unavailable", "Pizza +Extra Salami"]]);
  });

  it("is told when the shop does not take the quantity the guest wants", () => {
    const cola = seen([line("Cola", 2)]);
    expect(
      told(cola, answer([line("Cola", 3)], "2", "1"), {
        lineId: "Cola",
        quantity: 5,
      }),
    ).toEqual([["quantity_adjusted", "Cola", 3]]);
    expect(
      told(cola, answer([line("Cola", 3)], "2", "1"), add("Cola", 4)),
    ).toEqual([["quantity_adjusted", "Cola", 3]]);
  });

  it("is told of the very first dish, before there was a cart", () => {
    expect(
      told(null, answer([line("Cola", 3)], "1", null), add("Cola", 5)),
    ).toEqual([["quantity_adjusted", "Cola", 3]]);
  });

  it("is told of an extra that sold out before the dish was added", () => {
    expect(
      told(
        null,
        answer([line("x", 1, [], "Pizza")], "1", null),
        add("Pizza", 1, ["salami"]),
      ),
    ).toEqual([["dish_unavailable", "x", "Extra Salami"]]);
  });
});

describe("a guest's own change", () => {
  const before = seen([line("Pizza", 1), line("Cola", 2)]);

  it("is not told", () => {
    const quiet: [CartLine[], GuestChange][] = [
      [[line("Pizza", 4), line("Cola", 2)], { lineId: "Pizza", quantity: 4 }],
      [[line("Cola", 2)], { lineId: "Pizza", quantity: 0 }],
      [[line("Pizza", 3), line("Cola", 2)], add("Pizza", 2)],
      [[line("Pizza", 1), line("Cola", 2), line("Tee", 1)], add("Tee", 1)],
      [[line("Pizza", 1), line("Cola", 2)], "none"],
    ];
    for (const [lines, change] of quiet) {
      expect(told(before, answer(lines, "2", "1"), change)).toEqual([]);
    }
  });

  it("is not told when another tab made it: the answer follows another cart", () => {
    expect(told(before, answer([line("Pizza", 9)], "3"), "none")).toEqual([]);
  });

  it("is not told when nobody says what the guest did (an older copy)", () => {
    expect(told(before, answer([line("Pizza", 9)], "2", "1"))).toEqual([]);
  });

  it("is not told when the answer names no revision (an older server)", () => {
    const old = cart({ lines: [line("Pizza", 9)] }) as CartAnswer;
    expect(told(seen([], undefined), old, "none")).toEqual([]);
  });

  it("is told right with a second line that reads like the added dish", () => {
    // "x" has lost its extra: now it is configured like the plain dish
    const two = seen([line("x", 1, [], "Pizza")]);
    expect(
      told(
        two,
        answer([line("x", 1, [], "Pizza"), line("Pizza", 1)], "2", "1"),
        add("Pizza", 1),
      ),
    ).toEqual([]);
  });

  it("is not told when the added dish cannot be found among the lines", () => {
    expect(
      told(
        before,
        answer([line("Pizza", 2), line("Cola", 2)], "2", "1"),
        add("unknown", 1),
      ),
    ).toEqual([]);
  });
});

describe("a message told before", () => {
  const lowered = seeCart(
    answer([line("Pizza", 3)]),
    seen([line("Pizza", 5), line("Cola", 1)]),
    "none",
    [],
  );
  const again = (
    lines: CartLine[],
    change: GuestChange = "none",
    revision = "1",
  ) => told(lowered, answer(lines, revision), change).map(([code]) => code);

  it("stays, once, while it is true", () => {
    expect(again([line("Pizza", 3)])).toEqual([
      "quantity_adjusted",
      "dish_unavailable",
    ]);
  });

  it("goes when the guest changes the quantity", () => {
    const next = answer([line("Pizza", 2)], "2", "1");
    expect(told(lowered, next, { lineId: "Pizza", quantity: 2 })).toEqual([
      ["dish_unavailable", "Cola"],
    ]);
  });

  it("gives way to a newer one about the same dish", () => {
    expect(told(lowered, answer([line("Pizza", 1)]), "none")).toEqual([
      ["dish_unavailable", "Cola"],
      ["quantity_adjusted", "Pizza", 1],
    ]);
  });

  it("goes when the dish is back or its line is gone", () => {
    const back = answer([line("Cola", 1)], "3");
    expect(told(lowered, back, "none")).toEqual([]);
  });

  it("stays when another tab changed something else", () => {
    expect(again([line("Pizza", 3), line("Tee", 1)], "none", "7")).toEqual([
      "quantity_adjusted",
      "dish_unavailable",
    ]);
  });

  it("goes with the cart: an order, a logout, an ended session", () => {
    expect(again([], "none", "9")).toEqual([]);
    // no session at all: the answer has no revision either
    const unread = seeCart(answer([]), seen([line("Tiramisu", 1)]), "none", []);
    expect(unread.changes).toHaveLength(1);
    expect(told(unread, answer([], null), "none")).toEqual([]);
  });
});

it("does not come back through another tab once it was read", () => {
  const now = answer([line("Cola", 1)]);
  const toldInA = seeCart(now, seen([line("Cola", 3)]), "none", []);
  expect(toldInA.changes).toHaveLength(1);
  const read = { ...toldInA, changes: [] };
  // the other tab still shows three, the browser knows better
  const inB = seeCart(now, read, "none", read.changes);
  expect(inB.changes).toEqual([]);
  expect(seeCart(now, inB, "none", inB.changes).changes).toEqual([]);
});

describe("several server processes", () => {
  const NOW = 1_000_000;
  const see = (known: SeenCart, revision: string, now: number) =>
    seeCart(
      { ...cart({ lines: [line("Cola", 1)] }), revision, follows: revision },
      known,
      "none",
      known.changes,
      now,
    );

  it("tell nothing for a while: one does not know what went through another", () => {
    const first = seen([line("Cola", 2)]);
    const other = see(first, "p2:1", NOW);
    expect(other.changes).toEqual([]);
    const lowered = { ...other, lines: first.lines };
    expect(see(lowered, "p2:1", NOW + 60_000).changes).toEqual([]);
    // after a restart it is one process again
    expect(see(lowered, "p2:1", NOW + 11 * 60_000).changes).toHaveLength(1);
  });
});

describe("a dish for another price", () => {
  const at = (
    minor: number,
    quantity = 1,
    extras: CartLine["extras"] = [],
  ) => ({
    ...line("Pizza", quantity, extras),
    unitPrice: eur(minor),
  });
  const prices = (
    before: SeenCart | null,
    next: CartAnswer,
    change?: GuestChange,
  ) =>
    seeCart(next, before, change, before?.changes ?? []).changes.map(
      ({ code, price }) => [
        code,
        price?.before.amountMinor,
        price?.now.amountMinor,
      ],
    );
  const NEW_PRICE = [["price_changed", 900, 950]];

  it("is told, whatever else happened to the cart meanwhile", () => {
    const before = seen([at(900)]);
    expect(prices(before, answer([at(950)]), "none")).toEqual(NEW_PRICE);
    // another tab wrote, the server was restarted, a write of the guest's
    expect(prices(before, answer([at(950)], "7", "6"), "none")).toEqual(
      NEW_PRICE,
    );
    expect(
      prices(before, {
        ...answer([at(950)]),
        revision: "p2:1",
        follows: "p2:1",
      }),
    ).toEqual(NEW_PRICE);
    expect(
      prices(
        before,
        answer([at(950), line("Cola", 1)], "2", "1"),
        add("Cola", 1),
      ),
    ).toEqual(NEW_PRICE);
  });

  it("is told until it is read or changes again", () => {
    const told = seeCart(answer([at(950)]), seen([at(900)]), "none", []);
    expect(prices(told, answer([at(950)]), "none")).toEqual(NEW_PRICE);
    expect(prices(told, answer([at(980)]), "none")).toEqual([
      ["price_changed", 950, 980],
    ]);
    expect(prices(told, answer([line("Cola", 1)]), "none")).toEqual([
      ["dish_unavailable", undefined, undefined],
    ]);
  });

  it("is not told for the price of another quantity or a lost extra", () => {
    expect(
      prices(seen([at(900)]), answer([at(850, 10)], "2", "1"), {
        lineId: "Pizza",
        quantity: 10,
      }),
    ).toEqual([]);
    expect(
      prices(seen([at(900, 1, [SALAMI])]), answer([at(800)]), "none"),
    ).toEqual([["dish_unavailable", undefined, undefined]]);
  });

  it("needs a cart that kept its prices", () => {
    const { lines, ...before } = seen([at(900)]);
    const old = lines.map(({ unitPrice: _, ...kept }) => kept);
    expect(
      prices({ ...before, lines: old }, answer([at(950)]), "none"),
    ).toEqual([]);
  });
});

/** Weeks lie between two visits, and restarts of the server. */
describe("a cart seen before the server was restarted", () => {
  const before = seen([
    line("Pizza", 1, [SALAMI]),
    line("Cola", 2),
    line("Tiramisu", 1),
  ]);
  const later = (lines: CartLine[]): CartAnswer => ({
    ...answer(lines),
    revision: "p2:1",
    follows: "p2:1",
  });
  const next = later([line("Pizza", 1), line("Cola", 1)]);

  it("asks the menu about the dishes that are missing", () => {
    expect(doubtfulLines(next, before).map(({ id }) => id)).toEqual([
      "Tiramisu",
    ]);
    // the same process knows it itself
    expect(doubtfulLines(answer([]), before)).toEqual([]);
    expect(doubtfulLines(next, null)).toEqual([]);
    // no session any more: no cart to speak of
    expect(doubtfulLines(answer([], null), before)).toEqual([]);
  });

  it("tells what the menu no longer has and a lost extra, nothing else", () => {
    const toldLater = (gone = doubtfulLines(next, before)) =>
      seeCart(next, before, "none", [], undefined, gone).changes.map(
        ({ code, subjectName, extraName, at }) => [
          code,
          subjectName,
          extraName,
          at,
        ],
      );
    const lostExtra = ["dish_unavailable", "Pizza", "Extra Salami", undefined];
    expect(toldLater()).toEqual([
      ["dish_unavailable", "Tiramisu", undefined, 2],
      lostExtra,
    ]);
    // taken out on another device
    expect(toldLater([])).toEqual([lostExtra]);
  });
});
