import { describe, expect, it, vi } from "vitest";
import type { Known } from "../../../worker/tableMessages/memory";
import type { TableRef } from "../../../worker/tableMessages/protocol";
import {
  NoPushService,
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
    /** The browser takes its time, or has no push service. */
    subscribing?: () => Promise<unknown>;
    /** When visits end, as the shop says. */
    endsAt?: string;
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
      await options.subscribing?.();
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
        // the same whichever way it is asked for
        reference:
          known().tables.find(({ kept, account }) =>
            [kept, account].includes(name),
          )?.reference ?? `ref-${name}`,
        reservation: {
          endsAt: options.endsAt ?? "2027-01-08T20:00:00Z",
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
    ids: () => known().tables.map(({ kept, account }) => kept ?? account),
    tables: () => known().tables,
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
    // in both ways, whichever page looked last
    expect(one.tables()).toMatchObject([
      { kept: "x", account: "c", customer: "erika", reference: "ref-c" },
    ]);
    expect(one.tables()).toHaveLength(1);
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

  it("in a browser without a push service, which will not help", async () => {
    const one = browser({
      subscribing: () => Promise.reject(new NoPushService()),
    });
    expect(await one.answer({ do: "start", table: A, key: "k" })).toEqual({
      isOn: false,
      problem: "unusable",
      until: 0,
    });
    // nor one whose service the shop does not know
    const two = browser({ shop: () => new Refusal("validation_failed") });
    expect(await two.answer({ do: "start", table: A, key: "k" })).toMatchObject(
      { isOn: false, problem: "unusable" },
    );
    expect(two.isSubscribed()).toBe(false);
    // offline it may
    const three = browser({
      subscribing: () => Promise.reject(new Error("offline")),
    });
    expect(
      await three.answer({ do: "start", table: A, key: "k" }),
    ).toMatchObject({ problem: "failed" });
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
      table("c", { customer: "erika" }),
      table("d", { customer: "max" }),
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

  it("while the browser is still subscribing: nobody waits for it", async () => {
    let subscribed: undefined | ((value?: unknown) => void);
    const one = browser({
      subscribing: () => new Promise((resolve) => (subscribed = resolve)),
    });
    const started = one.answer({ do: "start", table: A, key: "k" });
    const second = one.answer({ do: "start", table: B, key: "k" });
    await vi.waitFor(() => expect(subscribed).toBeDefined());
    expect(await one.answer({ do: "leave" })).toMatchObject({ until: 0 });
    subscribed!();
    subscribed = undefined;
    // no failure to tell: it was the guest
    expect(await started).toEqual({ isOn: false, until: 0 });
    expect(await second).toEqual({ isOn: false, until: 0 });
    await one.settled();
    expect(one.asked).toEqual([]);
    expect(one.isSubscribed()).toBe(false);
    expect(one.ids()).toEqual([]);
    // the next guest's press is none of that
    const next = one.answer({ do: "start", table: B, key: "k" });
    await vi.waitFor(() => expect(subscribed).toBeDefined());
    subscribed!();
    expect(await next).toMatchObject({ isOn: true });
  });

  it("while the shop's answer is on its way", async () => {
    const left: Promise<unknown>[] = [];
    const one = browser({
      shop: (_, wants) => {
        if (wants) left.push(one.answer({ do: "leave" }));
        return wants ?? false;
      },
    });
    await one.answer({ do: "start", table: A, key: "k" });
    await Promise.all(left);
    await one.settled();
    expect(one.isSubscribed()).toBe(false);
    expect(one.ids()).toEqual([]);
  });

  it("and another customer comes, whose device keeps the table too", async () => {
    const both = table("a", { account: "x", customer: "erika" });
    const one = browser({ known: { key: "k", tables: [both] }, has: "k" });
    await one.answer({ do: "arrive", customer: "max" });
    expect(one.tables()).toEqual([table("a")]);
    expect(one.asked).toEqual([]);
    expect(one.isSubscribed()).toBe(true);
  });

  it.each([
    { do: "arrive", customer: "max" },
    { do: "forget", kept: "z" },
  ] as const)(
    "after a start that a stopped worker has left: $do",
    async (request) => {
      // the shop may have a table that nobody here knows of
      const one = browser({
        known: { ...knows("a"), isStarting: true },
        has: "k",
      });
      await one.answer(request);
      expect(one.wanted()).toEqual(["a https://push.example.com/2"]);
      const none = browser({
        known: { key: "k", tables: [], isStarting: true },
        has: "k",
      });
      await none.answer(request);
      expect(none.isSubscribed()).toBe(false);
    },
  );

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

describe("a visit is over", () => {
  it("and with the last one everything ends", async () => {
    const one = browser({ has: "k" });
    expect(await one.answer({ do: "past" })).toEqual({ isOn: false, until: 0 });
    expect(one.isSubscribed()).toBe(false);
    expect(one.clear).toHaveBeenCalledWith();
  });

  it("but not while the worker knows of one to come", async () => {
    const until = Date.parse("2027-01-11T20:00:00Z");
    const one = browser({
      known: { key: "k", tables: [table("a", { until })] },
      has: "k",
    });
    expect(await one.answer({ do: "past" })).toEqual({ isOn: false, until });
    expect(one.isSubscribed()).toBe(true);
    expect(one.ids()).toEqual(["a"]);
    expect(one.asked).toEqual([]);
  });
});

describe("a message is on the screen", () => {
  it("and the shop says until when, with the kept table's cookie", async () => {
    const one = browser({
      known: knows("a", "b"),
      has: "k",
      endsAt: "2027-01-20T20:00:00Z",
    });
    await one.seen("ref-a");
    expect(one.asked).toEqual(["look a"]);
    expect(one.tables()[1]).toMatchObject({
      kept: "a",
      until: Date.parse("2027-01-20T20:00:00Z"),
    });
  });

  it("and nothing is lost without an answer", async () => {
    const one = browser({
      known: knows("a"),
      has: "k",
      shop: () => "silent",
    });
    await one.seen("ref-a");
    await one.seen("ref-of-another");
    expect(one.asked).toEqual(["look a"]);
    expect(one.ids()).toEqual(["a"]);
  });
});

describe("a table known in two ways", () => {
  const both = (): Known => ({
    key: "k",
    tables: [table("a", { account: "x", customer: "erika" })],
  });
  const lost: Shop = (name, wants) =>
    name === "a" ? new Refusal("not_found") : (wants ?? true);

  it("is sent as the kept one, and by its account when that is gone", async () => {
    const one = browser({ known: both(), has: "k" });
    one.change();
    await one.renewed();
    expect(one.asked).toEqual(["on a"]);
    const two = browser({ known: both(), has: "k", shop: lost });
    await two.renewed();
    expect(two.asked).toEqual(["on a", "on x"]);
    expect(two.ids()).toEqual(["x"]);
  });

  it("loses only the way its page was refused", async () => {
    const one = browser({ known: both(), has: "k", shop: lost });
    await one.answer({ do: "look", table: A, key: "k" });
    expect(one.ids()).toEqual(["x"]);
    expect(one.isSubscribed()).toBe(true);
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
