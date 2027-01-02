import { describe, expect, it, vi } from "vitest";
import type { Known } from "../../../worker/tableMessages/memory";
import type { TableRef } from "../../../worker/tableMessages/protocol";
import {
  Refusal,
  tableSubscription,
  type Subscription,
} from "../../../worker/tableMessages/subscription";
import { plainMemory, table } from "./support";

/**
 * The one subscription of a browser and its tables (#748): walks the two
 * tables in `worker/tableMessages/subscription.ts`.
 */
const A: TableRef = { kept: "a" };
const B: TableRef = { kept: "b" };
const ACCOUNT: TableRef = { account: "c", customer: "erika" };
const nameOf = (ref: TableRef | Record<string, unknown>) =>
  String(
    (ref as { kept?: string }).kept ??
      (ref as { account?: string }).account ??
      (ref as { code?: string }).code,
  );

type Shop = (
  name: string,
  wants: boolean | null,
  endpoint: string,
) => boolean | "silent" | Refusal;

/** A browser, its worker and a shop that keeps who wants what. */
function browser(
  options: {
    known?: Known;
    has?: string | null;
    isAllowed?: boolean;
    /** Other than what the shop would do by itself. */
    shop?: Shop;
  } = {},
) {
  const { memory, known } = plainMemory(options.known);
  const wanted = new Set<string>();
  let allowed = options.isAllowed ?? true;
  let count = 0;
  let now: Subscription | null = null;
  const live = () => now?.endpoint ?? null;
  const make = (key: string): Subscription => {
    const endpoint = `https://push.example.com/${++count}`;
    return {
      endpoint,
      key,
      p256dh: "p",
      auth: "a",
      end: async () => {
        if (live() === endpoint) now = null;
      },
    };
  };
  if (options.has) now = make(options.has);
  const clear = vi.fn(async () => {});
  const asked: string[] = [];
  let shop = options.shop;
  const subscription = tableSubscription({
    memory,
    clear,
    isAllowed: () => allowed,
    current: async () => now,
    subscribe: async (key) => {
      if (!allowed) throw new Error("denied");
      if (now && now.key !== key) throw new Error("another key");
      return (now ??= make(key));
    },
    async ask(path, body) {
      const name = path.startsWith("account")
        ? path.split("/")[2]!
        : nameOf(body);
      const { wants = null, endpoint } = body as {
        wants?: boolean | null;
        endpoint: string;
      };
      asked.push(`${wants === null ? "look" : wants ? "on" : "off"} ${name}`);
      const said = shop?.(name, wants, endpoint);
      if (said === "silent") throw new Refusal(null);
      if (said instanceof Refusal) throw said;
      const row = `${name} ${endpoint}`;
      if (wants) wanted.add(row);
      if (wants === false) wanted.delete(row);
      return {
        isOn: said ?? wanted.has(row),
        reference: `ref-${name}`,
        reservation: {
          endsAt: "2027-01-08T20:00:00Z",
          ...(name.startsWith("code") && { kept: "kept-of-code" }),
        } as never,
      };
    },
  });
  return {
    ...subscription,
    asked,
    clear,
    wanted: () => [...wanted].filter((row) => row.endsWith(` ${live()}`)),
    isSubscribed: () => !!now,
    key: () => now?.key,
    ids: () => known().tables.map(({ id }) => id),
    setShop: (next?: Shop) => (shop = next),
    allow: (is: boolean) => {
      allowed = is;
      if (!is) now = null;
    },
    /** Another subscription without a word from the page. */
    change: () => (now = make(now?.key ?? "k")),
  };
}
const knows = (...ids: string[]): Known => ({
  key: "k",
  tables: ids.map((id) => table(id)),
});

describe("a page looks", () => {
  it("and nothing is asked where there is nothing", async () => {
    const one = browser();
    expect(await one.answer({ do: "look", table: A, key: "k" })).toMatchObject({
      isOn: false,
      until: 0,
    });
    const denied = browser({ known: knows("a"), isAllowed: false });
    expect(
      await denied.answer({ do: "look", table: A, key: "k" }),
    ).toMatchObject({ isOn: false });
    expect([...one.asked, ...denied.asked]).toEqual([]);
  });

  it("and a lost subscription is made anew for all tables", async () => {
    const one = browser({ known: knows("a", "b") });
    const answer = await one.answer({ do: "look", table: A, key: "k" });
    expect(answer).toMatchObject({ isOn: true });
    expect(
      one
        .wanted()
        .map((row) => row.split(" ")[0])
        .sort(),
    ).toEqual(["a", "b"]);
  });

  it("and one with the restaurant's key of before too", async () => {
    const one = browser({ known: knows("a", "b"), has: "old" });
    expect(
      await one.answer({ do: "look", table: A, key: "new" }),
    ).toMatchObject({ isOn: true });
    expect(one.key()).toBe("new");
    expect(one.wanted()).toHaveLength(2);
  });

  it("and what the shop has forgotten is sent once more", async () => {
    const one = browser({ known: knows("a"), has: "k" });
    expect(await one.answer({ do: "look", table: A, key: "k" })).toMatchObject({
      isOn: true,
    });
    expect(one.asked).toEqual(["look a", "on a"]);
  });

  it("and a table nobody asked for stays off", async () => {
    const one = browser({ known: knows("b"), has: "k" });
    expect(await one.answer({ do: "look", table: A, key: "k" })).toMatchObject({
      isOn: false,
    });
    expect(one.asked).toEqual(["look a"]);
  });

  it("and what the shop knows is known here again", async () => {
    const one = browser({ has: "k", shop: () => true });
    expect(await one.answer({ do: "look", table: A, key: "k" })).toMatchObject({
      isOn: true,
    });
    expect(one.ids()).toEqual(["a"]);
  });

  it("and without an answer it is as it was known", async () => {
    const one = browser({
      known: knows("a"),
      has: "k",
      shop: () => "silent",
    });
    expect(await one.answer({ do: "look", table: A, key: "k" })).toMatchObject({
      isOn: true,
    });
    expect(await one.answer({ do: "look", table: B, key: "k" })).toMatchObject({
      isOn: false,
    });
  });

  it.each([
    "not_found",
    "messages_off",
    "reservations_off",
    "reservation_not_cancellable",
  ])("and %s ends it", async (code) => {
    const one = browser({
      known: knows("a"),
      has: "k",
      shop: () => new Refusal(code),
    });
    expect(await one.answer({ do: "look", table: A, key: "k" })).toMatchObject({
      isOn: false,
    });
    expect(one.ids()).toEqual([]);
    expect(one.isSubscribed()).toBe(false);
  });
});

describe("the guest switches it on", () => {
  it("for a first and a second table", async () => {
    const one = browser();
    const first = await one.answer({ do: "start", table: A, key: "k" });
    expect(first).toMatchObject({
      isOn: true,
      until: Date.parse("2027-01-08T20:00:00Z"),
    });
    await one.answer({ do: "start", table: B, key: "k" });
    expect(one.asked).toEqual(["on a", "on b"]);
    expect(one.ids()).toEqual(["a", "b"]);
  });

  it("twice, from two tabs, and it is one", async () => {
    const one = browser();
    await Promise.all([
      one.answer({ do: "start", table: A, key: "k" }),
      one.answer({ do: "start", table: A, key: "k" }),
    ]);
    expect(one.ids()).toEqual(["a"]);
    expect(one.wanted()).toHaveLength(1);
  });

  it("behind a link, whose code is in no memory", async () => {
    const one = browser();
    await one.answer({
      do: "start",
      table: { code: "code-that-opens-it" },
      key: "k",
    });
    expect(one.ids()).toEqual(["kept-of-code"]);
  });

  it("and the same table is known once, however it was opened", async () => {
    const one = browser({
      known: { key: "k", tables: [table("x", { reference: "ref-c" })] },
      has: "k",
    });
    await one.answer({ do: "start", table: ACCOUNT, key: "k" });
    expect(one.ids()).toEqual(["c"]);
  });

  it("while the restaurant has a new key (409)", async () => {
    const one = browser({
      known: knows("b"),
      has: "k",
      shop: (_, wants) =>
        wants && one.key() !== "new"
          ? new Refusal("messages_key_changed", { key: "new" })
          : (wants ?? false),
    });
    expect(await one.answer({ do: "start", table: A, key: "k" })).toMatchObject(
      { isOn: true },
    );
    expect(one.key()).toBe("new");
    expect(one.asked).toEqual(["on a", "on b", "on a"]);
  });

  it("while it has another one each time, and gives up", async () => {
    let keys = 0;
    const one = browser({
      shop: () => new Refusal("messages_key_changed", { key: `new-${++keys}` }),
    });
    expect(await one.answer({ do: "start", table: A, key: "k" })).toMatchObject(
      { isOn: false, problem: "messages_key_changed" },
    );
    expect(one.asked).toHaveLength(2);
    expect(one.isSubscribed()).toBe(false);
  });

  it("without an answer, and none can come by surprise", async () => {
    const one = browser({ shop: () => "silent" });
    expect(await one.answer({ do: "start", table: A, key: "k" })).toMatchObject(
      { isOn: false, problem: "failed" },
    );
    expect(one.isSubscribed()).toBe(false);
    // the other table's go on
    const two = browser({ known: knows("b"), has: "k", shop: () => "silent" });
    await two.answer({ do: "start", table: A, key: "k" });
    expect(two.isSubscribed()).toBe(true);
    expect(two.ids()).toEqual(["b"]);
  });

  it("where the browser does not allow it", async () => {
    const one = browser({ isAllowed: false });
    expect(await one.answer({ do: "start", table: A, key: "k" })).toMatchObject(
      { isOn: false, problem: "blocked" },
    );
  });

  it("when the table is over, and hears how it stands", async () => {
    const reservation = { state: "declined" };
    const one = browser({
      shop: () => new Refusal("reservation_not_cancellable", { reservation }),
    });
    expect(await one.answer({ do: "start", table: A, key: "k" })).toMatchObject(
      { isOn: false, problem: "reservation_not_cancellable", reservation },
    );
  });
});

describe("the guest switches it off", () => {
  it.each([undefined, () => "silent" as const])(
    "for the only table, with and without the shop",
    async (shop) => {
      const one = browser({ known: knows("a"), has: "k", shop });
      const answer = await one.answer({ do: "stop", table: A, key: "k" });
      expect(answer).toMatchObject({ isOn: false, until: 0 });
      expect(answer.problem).toBeUndefined();
      expect(one.isSubscribed()).toBe(false);
      expect(one.clear).toHaveBeenCalledWith("ref-a");
    },
  );

  it("for one of two", async () => {
    const one = browser({ known: knows("a", "b"), has: "k" });
    await one.answer({ do: "stop", table: A, key: "k" });
    expect(one.ids()).toEqual(["b"]);
    expect(one.isSubscribed()).toBe(true);
  });

  it("for one of two without the shop, and is told that it is still on", async () => {
    const one = browser({
      known: knows("a", "b"),
      has: "k",
      shop: () => "silent",
    });
    expect(await one.answer({ do: "stop", table: A, key: "k" })).toMatchObject({
      isOn: true,
      problem: "failed",
    });
    expect(one.ids()).toEqual(["a", "b"]);
  });
});

describe("somebody leaves the device", () => {
  const all: Known = {
    key: "k",
    tables: [
      table("a"),
      table("c", { kind: "account", customer: "erika" }),
      table("d", { kind: "account", customer: "max" }),
    ],
  };

  it("with a logout: everything ends, and no shop is needed", async () => {
    const one = browser({ known: all, has: "k", shop: () => "silent" });
    expect(await one.answer({ do: "leave" })).toMatchObject({ until: 0 });
    expect(one.isSubscribed()).toBe(false);
    expect(one.ids()).toEqual([]);
    expect(one.clear).toHaveBeenCalledWith();
    expect(one.asked).toEqual([]);
  });

  it("while the switch is still waiting: the logout comes last", async () => {
    const one = browser();
    await Promise.all([
      one.answer({ do: "start", table: A, key: "k" }),
      one.answer({ do: "leave" }),
    ]);
    expect(one.isSubscribed()).toBe(false);
    expect(one.ids()).toEqual([]);
  });

  it("without a logout, and another customer comes", async () => {
    const one = browser({ known: all, has: "k" });
    const before = one.key();
    await one.answer({ do: "arrive", customer: "erika" });
    expect(one.ids()).toEqual(["a", "c"]);
    // the address of before is dead, whatever the shop still has
    expect(one.wanted().map((row) => row.split(" ")[0])).toEqual(["a", "c"]);
    expect(one.wanted().every((row) => row.endsWith("/2"))).toBe(true);
    expect(one.key()).toBe(before);
    // the same one again: nothing happens
    await one.answer({ do: "arrive", customer: "erika" });
    expect(one.asked).toHaveLength(2);
  });

  it("or takes one table off it", async () => {
    const one = browser({
      known: knows("a", "b"),
      has: "k",
      shop: () => "silent",
    });
    await one.answer({ do: "forget", kept: "a" });
    expect(one.ids()).toEqual(["b"]);
    expect(one.asked).toEqual(["on b"]);
    await one.answer({ do: "forget", kept: "b" });
    expect(one.isSubscribed()).toBe(false);
  });
});

describe("the browser", () => {
  it("changes the subscription: all tables go along", async () => {
    const one = browser({ known: knows("a", "b"), has: "k" });
    one.change();
    await one.renewed();
    expect(one.wanted()).toHaveLength(2);
    expect(one.ids()).toEqual(["a", "b"]);
  });

  it("changes it while the shop is silent: the next look sends it", async () => {
    const one = browser({
      known: knows("a"),
      has: "k",
      shop: () => "silent",
    });
    await one.renewed();
    expect(one.ids()).toEqual(["a"]);
    one.setShop();
    expect(await one.answer({ do: "look", table: A, key: "k" })).toMatchObject({
      isOn: true,
    });
    expect(one.wanted()).toHaveLength(1);
  });

  it("takes the permission back and gives it again", async () => {
    const one = browser({ known: knows("a"), has: "k" });
    one.allow(false);
    await one.renewed();
    expect(await one.answer({ do: "look", table: A, key: "k" })).toMatchObject({
      isOn: false,
    });
    one.allow(true);
    expect(await one.answer({ do: "look", table: A, key: "k" })).toMatchObject({
      isOn: true,
    });
  });
});

it("a memory that fails is an answer too", async () => {
  const broken = tableSubscription({
    memory: {
      read: () => Promise.reject(new Error("full")),
      change: () => Promise.reject(new Error("full")),
    },
    current: async () => null,
    subscribe: () => Promise.reject(new Error("no")),
    isAllowed: () => true,
    clear: async () => {},
    ask: () => Promise.reject(new Error("no")),
  });
  expect(await broken.answer({ do: "look", table: A, key: "k" })).toEqual({
    isOn: false,
    problem: "failed",
    until: 0,
  });
});
