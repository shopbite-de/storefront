import type { Reservation } from "../../shared/domain";
import { NOTHING, type KnownTable, type Memory } from "./memory";
import type { TableRef, WorkerAnswer, WorkerRequest } from "./protocol";

/*
 * Messages to this device about its tables (#748): a browser has one
 * subscription, the shop knows for each table whether it goes there, and the
 * memory says which those are. All of it is the worker's: two tabs are one
 * worker, and it goes on while a page is closed.
 *
 * A page asks (one after the other, in the order of the presses):
 *
 * | asked  | there is                        | then                            |
 * | ------ | ------------------------------- | ------------------------------- |
 * | look   | no subscription, table unknown  | off, nothing is asked           |
 * |        | no permission                   | off, nothing is asked           |
 * |        | none or another key, known      | subscribed anew, all are sent   |
 * |        | one, the shop says on           | on                              |
 * |        | one, the shop says off, known   | sent once more                  |
 * |        | one, the shop says off, unknown | off                             |
 * |        | no answer                       | as it was known                 |
 * |        | refused: over, unknown, off     | off, and no longer known; the   |
 * |        |                                 | only table: ended               |
 * | start  | none, or one with the key       | subscribed, sent, known         |
 * |        | one with another key            | subscribed anew, all are sent   |
 * |        | the shop has another key (409)  | the same with that one, once    |
 * |        | refused, or no answer           | as before; the only table: the  |
 * |        |                                 | subscription ends, so that an   |
 * |        |                                 | answer that was lost sends none |
 * |        | no push service, or one the     | the same, as `unusable`: once   |
 * |        | shop cannot send to             | more would not help             |
 * |        | somebody leaves meanwhile, also | ended, whatever still comes: of |
 * |        | while it waits for its turn     | the browser or of the shop      |
 * | stop   | the only table                  | ended, also without an answer   |
 * |        | one of several, answered        | off for this one                |
 * |        | one of several, no answer       | `failed`: it may still be on    |
 * | leave  | any                             | ended, nothing is known or      |
 * |        |                                 | shown any more; no shop needed  |
 * |        | one of these is running         | at once, and again behind it    |
 * | arrive | tables of another customer      | ended; anew for the others      |
 * |        | one the device keeps as well    | stays, without that account     |
 * | forget | the table                       | ended; anew for the others      |
 * | past   | no visit to come                | ended                           |
 * |        | one to come, also moved there   | nothing; the page learns until  |
 * |        |                                 | when                            |
 * | arrive | a start was cut off: the worker | ended and anew, because the     |
 * | forget | was stopped before its answer   | shop may have a table nobody    |
 * |        |                                 | here knows of                   |
 *
 * A table can be known in two ways, kept and in the account (`memory.ts`). A
 * way the shop does not know any more goes alone; the other one stays.
 *
 * "Ended" is the browser's own `unsubscribe()`: the address is dead from then
 * on, whatever the shop still has, which drops it with its next message.
 *
 * | the browser                      | then                                  |
 * | -------------------------------- | ------------------------------------- |
 * | changes the subscription itself  | anew for all it knows                 |
 * | takes the permission back        | its subscription is gone: `look` says |
 * |                                  | off, and on again with the permission |
 * | the visit is over                | the table is forgotten (`memory.ts`)  |
 * | has shown a message (`seen`)     | the shop is asked how the table is:   |
 * |                                  | its end, and with it the kept         |
 * |                                  | table's cookie, are those of now      |
 *
 * Where page and worker can differ about "on", and what holds then:
 *
 * | what happens                        | then                               |
 * | ----------------------------------- | ---------------------------------- |
 * | the page is left, or gives up,      | on or off as the worker ends it;   |
 * | before the answer                   | its mark is there since the press, |
 * |                                     | so the next page asks (`past`)     |
 * | no `localStorage`, or the browser   | whoever leaves is still told to    |
 * | has emptied it                      | the worker: the permission is      |
 * |                                     | enough. Only the end of the last   |
 * |                                     | visit is not noticed, after which  |
 * |                                     | the shop sends nothing             |
 * | the worker is stopped before it has | the mark says so, and the next     |
 * | ended them for somebody who leaves  | page says it again                 |
 * | the worker is stopped in a start    | off: the next page ends what may   |
 * |                                     | be there (`past`), or the table's  |
 * |                                     | page finds it on (`look`)          |
 * | another tab switches or leaves      | the page looks when it is in front |
 * |                                     | again; a press before that ends as |
 * |                                     | the press of a guest who sees it   |
 */
export interface Subscription {
  readonly endpoint: string;
  readonly key: string | null;
  readonly p256dh: string;
  readonly auth: string;
  end(): Promise<unknown>;
}

type Body = Record<string, unknown>;
type ShopAnswer = {
  isOn: boolean;
  reference: string;
  reservation: Reservation & { kept?: string };
};
/** A refusal of the BFF; without `code` there was no answer. */
export class Refusal extends Error {
  constructor(
    readonly code: string | null,
    readonly details: Body = {},
  ) {
    super(code ?? "no answer");
  }
}

/** The browser has the permission and cannot subscribe all the same. */
export class NoPushService extends Error {}

export interface SubscriptionOf {
  memory: Memory;
  /** Of the browser; null without one. */
  current(): Promise<Subscription | null>;
  /** Throws without the permission; `NoPushService`: it is of no use here. */
  subscribe(key: string): Promise<Subscription>;
  isAllowed(): boolean;
  /** Takes what it shows off the screen; `reference`: of one table alone. */
  clear(reference?: string): Promise<void>;
  /** Asks the BFF; throws a `Refusal`. */
  ask(path: string, body: Body): Promise<ShopAnswer>;
}

/** What says for good that there are no messages about a table. */
const FINAL = [
  "not_found",
  "reservation_not_cancellable",
  "messages_off",
  "reservations_off",
];
const codeOf = (error: unknown) =>
  error instanceof Refusal ? error.code : null;

/** A browser without a push service, or one the shop cannot send to. */
const UNUSABLE = "unusable";
const REFUSED_BROWSER = ["validation_failed", "invalid_value"];

/** How the shop is asked for it: the kept one first, which needs no login. */
const waysTo = ({ kept, account, customer = "" }: KnownTable): TableRef[] => [
  ...(kept ? [{ kept }] : []),
  ...(account ? [{ account, customer }] : []),
];
const isSame = (ref: TableRef) => (table: KnownTable) =>
  "kept" in ref
    ? table.kept === ref.kept
    : "account" in ref && table.account === ref.account;

export function tableSubscription(deps: SubscriptionOf) {
  const { memory } = deps;
  /** How often somebody has left the device, and as the running one came. */
  let leaves = 0;
  let leavesBefore = 0;
  const stay = () => {
    if (leaves !== leavesBefore) throw new Refusal(null);
  };

  async function send(
    table: TableRef,
    wants: boolean | null,
    to: Subscription,
  ) {
    stay();
    const body: Body = { endpoint: to.endpoint };
    if (wants !== null) body.wants = wants;
    if (wants) {
      Object.assign(body, { p256dh: to.p256dh, auth: to.auth, key: to.key });
    }
    return "account" in table
      ? deps.ask(
          `account/reservations/${encodeURIComponent(table.account)}/messages`,
          body,
        )
      : deps.ask("reservations/messages", { ...table, ...body });
  }

  async function note(table: TableRef, { reference, reservation }: ShopAnswer) {
    stay();
    const own =
      "account" in table
        ? { account: table.account, customer: table.customer }
        : { kept: reservation.kept ?? ("kept" in table ? table.kept : "") };
    await memory.change((known) => {
      const before = known.tables.find((one) => one.reference === reference);
      return {
        ...known,
        tables: [
          ...known.tables.filter((one) => one !== before),
          {
            ...before,
            ...own,
            reference,
            until: Date.parse(reservation.endsAt),
            newest: before?.newest ?? 0,
          },
        ],
      };
    });
  }
  const drop = (isGone: (table: KnownTable) => boolean) =>
    memory.change((known) => ({
      ...known,
      tables: known.tables.filter((table) => !isGone(table)),
    }));
  /** Of a table the shop does not know in this way, another way stays. */
  const refused = (ref: TableRef, code: string | null) =>
    memory.change((known) => ({
      ...known,
      tables: known.tables.flatMap((table) => {
        if (!isSame(ref)(table)) return [table];
        if (code !== "not_found") return [];
        const { kept, account, customer, ...rest } = table;
        if ("kept" in ref) {
          return account ? [{ ...rest, account, customer }] : [];
        }
        return kept ? [{ ...rest, kept }] : [];
      }),
    }));

  /** One with this key; any other ends first, a browser has only one. */
  async function subscribed(key: string) {
    const now = await deps.current();
    if (now?.key === key) return { to: now, isNew: false };
    await now?.end();
    const to = await deps.subscribe(key);
    if (leaves !== leavesBefore) await to.end();
    stay();
    await memory.change((known) => ({ ...known, key }));
    return { to, isNew: true };
  }

  /** Sends every table, as after a change of the subscription. */
  async function sendAll(to: Subscription, but?: TableRef): Promise<void> {
    const { tables } = await memory.read();
    for (const table of tables) {
      if (but && isSame(but)(table)) continue;
      for (const way of waysTo(table)) {
        try {
          await note(way, await send(way, true, to));
          break;
        } catch (error) {
          // without an answer its own page sends it again (`look`)
          const code = codeOf(error);
          if (FINAL.includes(code ?? "")) await refused(way, code);
          if (code !== "not_found") break;
        }
      }
    }
  }

  async function renew(key: string | null): Promise<void> {
    await (await deps.current())?.end();
    const { tables } = await memory.change((known) => ({
      ...known,
      isStarting: false,
    }));
    if (!tables.length || !key || !deps.isAllowed()) return;
    await sendAll((await subscribed(key)).to);
  }

  async function start(table: TableRef, key: string) {
    const isStarting = (is: boolean) =>
      memory.change((known) => ({ ...known, isStarting: is }));
    await isStarting(true);
    try {
      return await tryStart(table, key);
    } finally {
      await isStarting(false);
    }
  }
  async function tryStart(
    table: TableRef,
    key: string,
    isSecond = false,
  ): Promise<Omit<WorkerAnswer, "until">> {
    let to: Subscription | undefined;
    try {
      stay();
      const made = await subscribed(key);
      to = made.to;
      if (made.isNew) await sendAll(to, table);
      const answer = await send(table, true, to);
      await note(table, answer);
      return { isOn: true, reservation: answer.reservation };
    } catch (error) {
      if (leaves !== leavesBefore) {
        await to?.end();
        return { isOn: false };
      }
      const code = codeOf(error);
      const details = error instanceof Refusal ? error.details : {};
      if (
        code === "messages_key_changed" &&
        typeof details.key === "string" &&
        details.key !== key &&
        !isSecond
      ) {
        return tryStart(table, details.key, true);
      }
      if (FINAL.includes(code ?? "")) await refused(table, code);
      const { tables } = await memory.read();
      if (!tables.length) await to?.end();
      return {
        isOn: false,
        problem: REFUSED_BROWSER.includes(code ?? "")
          ? UNUSABLE
          : (code ?? problemOf(error, !!to)),
        ...(details.reservation
          ? { reservation: details.reservation as Reservation }
          : {}),
      };
    }
  }

  /** Without a word of the shop: what the browser has said. */
  function problemOf(error: unknown, isSubscribed: boolean): string {
    if (!deps.isAllowed()) return "blocked";
    // no answer of the shop, or of a memory that fails
    if (isSubscribed || !(error instanceof NoPushService)) return "failed";
    return UNUSABLE;
  }

  async function look(table: TableRef, key: string) {
    const { tables } = await memory.read();
    const isKnown = tables.some(isSame(table));
    const to = await deps.current();
    if (!deps.isAllowed() || (!to && !isKnown)) return { isOn: false };
    if (!to || (to.key !== key && isKnown)) return start(table, key);
    try {
      const answer = await send(table, null, to);
      if (!answer.isOn && isKnown) return await start(table, key);
      if (answer.isOn) await note(table, answer);
      return { isOn: answer.isOn, reservation: answer.reservation };
    } catch (error) {
      const code = codeOf(error);
      if (!FINAL.includes(code ?? "")) return { isOn: isKnown };
      await refused(table, code);
      if (!(await memory.read()).tables.length) await to.end();
      return { isOn: false };
    }
  }

  async function stop(table: TableRef) {
    const to = await deps.current();
    let answer: ShopAnswer | undefined;
    let isRefused = false;
    if (to) {
      answer = await send(table, false, to).catch((error) => {
        isRefused = FINAL.includes(codeOf(error) ?? "");
        return undefined;
      });
    }
    const isThis = (one: KnownTable) =>
      isSame(table)(one) || one.reference === answer?.reference;
    const { tables } = await memory.read();
    const others = tables.filter((one) => !isThis(one));
    if (to && !answer && !isRefused && others.length) {
      return { isOn: true, problem: "failed" };
    }
    for (const one of tables.filter(isThis)) await deps.clear(one.reference);
    await drop(isThis);
    if (!others.length) await to?.end();
    return { isOn: false, reservation: answer?.reservation };
  }

  /**
   * What `rest` leaves nothing of ends here and now, whatever the shop says;
   * the others go on.
   */
  async function endOf(rest: (table: KnownTable) => KnownTable | null) {
    const { tables, key, isStarting } = await memory.read();
    const gone = tables.filter((table) => !rest(table));
    await memory.change((known) => ({
      ...known,
      tables: known.tables.flatMap((table) => rest(table) ?? []),
    }));
    if (!gone.length && !isStarting) return;
    for (const { reference } of gone) await deps.clear(reference);
    await renew(key);
  }

  async function leave() {
    // each of them, also when another one fails
    await Promise.allSettled([
      deps.current().then((now) => now?.end()),
      memory.change(() => NOTHING),
      deps.clear(),
    ]);
  }

  async function run(
    request: Exclude<WorkerRequest, { do: "greet" | "leave" }>,
  ): Promise<Omit<WorkerAnswer, "until">> {
    switch (request.do) {
      case "look":
        return look(request.table, request.key);
      case "start":
        return start(request.table, request.key);
      case "stop":
        return stop(request.table);
      case "arrive":
        await endOf(({ account, customer, ...rest }) => {
          if (!account) return rest;
          if (customer === request.customer) {
            return { ...rest, account, customer };
          }
          return rest.kept ? rest : null;
        });
        break;
      case "forget":
        await endOf((table) =>
          isSame({ kept: request.kept })(table) ? null : table,
        );
        break;
      case "past":
        if (!(await memory.read()).tables.length) await leave();
    }
    return { isOn: false };
  }

  let turn: Promise<unknown> = Promise.resolve();
  function inTurn<T>(task: () => Promise<T>): Promise<T> {
    const before = leaves;
    const mine = turn.then(() => {
      leavesBefore = before;
      return task();
    });
    turn = mine.catch(() => {});
    return mine;
  }

  return {
    /** What a page asks for; always answers. */
    async answer(request: WorkerRequest): Promise<WorkerAnswer> {
      if (request.do === "greet") return { isOn: false, until: 0 };
      if (request.do === "leave") {
        // a browser may take half a minute to subscribe: nobody waits for it
        leaves++;
        void inTurn(leave);
        await leave();
        return { isOn: false, until: 0 };
      }
      return inTurn(async () => {
        const answer = await run(request).catch(() => ({
          isOn: false,
          problem: "failed",
        }));
        const { tables } = await memory.read().catch(() => NOTHING);
        return {
          ...answer,
          until: Math.max(0, ...tables.map(({ until }) => until)),
        };
      });
    },
    /** Once everything that was asked for is done. */
    settled: (): Promise<unknown> => turn,
    /** A message about a table it knows is on the screen. */
    seen: (reference: string): Promise<void> =>
      inTurn(async () => {
        const { tables } = await memory.read();
        const table = tables.find((one) => one.reference === reference);
        const to = await deps.current();
        if (!table || !to) return;
        for (const way of waysTo(table)) {
          try {
            return await note(way, await send(way, null, to));
          } catch (error) {
            if (codeOf(error) !== "not_found") return;
          }
        }
      }).catch(() => {}),
    /** The browser has changed the subscription by itself. */
    renewed: (): Promise<void> =>
      inTurn(async () => renew((await memory.read()).key)),
  };
}
