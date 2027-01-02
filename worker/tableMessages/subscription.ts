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
 * | stop   | the only table                  | ended, also without an answer   |
 * |        | one of several, answered        | off for this one                |
 * |        | one of several, no answer       | `failed`: it may still be on    |
 * | leave  | any                             | ended, nothing is known or      |
 * |        |                                 | shown any more; no shop needed  |
 * | arrive | tables of another customer      | ended; anew for the others      |
 * | forget | the table                       | ended; anew for the others      |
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

export interface SubscriptionOf {
  memory: Memory;
  /** Of the browser; null without one. */
  current(): Promise<Subscription | null>;
  /** Throws without the permission, or while no push service answers. */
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

const refOf = ({ kind, id, customer = "" }: KnownTable): TableRef =>
  kind === "kept" ? { kept: id } : { account: id, customer };
const isSame = (ref: TableRef) => (table: KnownTable) =>
  "kept" in ref
    ? table.kind === "kept" && table.id === ref.kept
    : "account" in ref && table.kind === "account" && table.id === ref.account;

export function tableSubscription(deps: SubscriptionOf) {
  const { memory } = deps;

  function send(table: TableRef, wants: boolean | null, to: Subscription) {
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
    const own =
      "account" in table
        ? {
            kind: "account" as const,
            id: table.account,
            customer: table.customer,
          }
        : {
            kind: "kept" as const,
            id: reservation.kept ?? ("kept" in table ? table.kept : ""),
          };
    await memory.change((known) => {
      const before = known.tables.find((one) => one.reference === reference);
      return {
        ...known,
        tables: [
          ...known.tables.filter((one) => one !== before),
          {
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

  /** One with this key; any other ends first, a browser has only one. */
  async function subscribed(key: string) {
    const now = await deps.current();
    if (now?.key === key) return { to: now, isNew: false };
    await now?.end();
    const to = await deps.subscribe(key);
    await memory.change((known) => ({ ...known, key }));
    return { to, isNew: true };
  }

  /** Sends every table, as after a change of the subscription. */
  async function sendAll(to: Subscription, but?: TableRef): Promise<void> {
    const { tables } = await memory.read();
    for (const table of tables) {
      const ref = refOf(table);
      if (but && isSame(but)(table)) continue;
      try {
        await note(ref, await send(ref, true, to));
      } catch (error) {
        // without an answer its own page sends it again (`look`)
        if (FINAL.includes(codeOf(error) ?? "")) await drop(isSame(ref));
      }
    }
  }

  async function renew(key: string | null): Promise<void> {
    await (await deps.current())?.end();
    const { tables } = await memory.read();
    if (!tables.length || !key || !deps.isAllowed()) return;
    await sendAll((await subscribed(key)).to);
  }

  async function start(table: TableRef, key: string, isSecond = false) {
    let to: Subscription | undefined;
    try {
      const made = await subscribed(key);
      to = made.to;
      if (made.isNew) await sendAll(to, table);
      const answer = await send(table, true, to);
      await note(table, answer);
      return { isOn: true, reservation: answer.reservation };
    } catch (error) {
      const code = codeOf(error);
      const details = error instanceof Refusal ? error.details : {};
      if (
        code === "messages_key_changed" &&
        typeof details.key === "string" &&
        details.key !== key &&
        !isSecond
      ) {
        return start(table, details.key, true);
      }
      if (FINAL.includes(code ?? "")) await drop(isSame(table));
      const { tables } = await memory.read();
      if (!tables.length) await to?.end();
      return {
        isOn: false,
        problem: code ?? (to || deps.isAllowed() ? "failed" : "blocked"),
        ...(details.reservation
          ? { reservation: details.reservation as Reservation }
          : {}),
      };
    }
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
      if (!FINAL.includes(codeOf(error) ?? "")) return { isOn: isKnown };
      await drop(isSame(table));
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

  /** Those end here and now, whatever the shop says; the others go on. */
  async function endOf(isGone: (table: KnownTable) => boolean) {
    const { tables, key } = await memory.read();
    const gone = tables.filter(isGone);
    if (!gone.length) return;
    await drop(isGone);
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
    request: WorkerRequest,
  ): Promise<Omit<WorkerAnswer, "until">> {
    switch (request.do) {
      case "look":
        return look(request.table, request.key);
      case "start":
        return start(request.table, request.key);
      case "stop":
        return stop(request.table);
      case "leave":
        await leave();
        break;
      case "arrive":
        await endOf(
          ({ kind, customer }) =>
            kind === "account" && customer !== request.customer,
        );
        break;
      case "forget":
        await endOf(isSame({ kept: request.kept }));
    }
    return { isOn: false };
  }

  let turn: Promise<unknown> = Promise.resolve();
  function inTurn<T>(task: () => Promise<T>): Promise<T> {
    const mine = turn.then(task);
    turn = mine.catch(() => {});
    return mine;
  }

  return {
    /** What a page asks for; always answers. */
    answer: (request: WorkerRequest): Promise<WorkerAnswer> =>
      request.do === "greet"
        ? Promise.resolve({ isOn: false, until: 0 })
        : inTurn(async () => {
            const answer = await run(request).catch(() => ({
              isOn: false,
              problem: "failed",
            }));
            const { tables } = await memory.read().catch(() => NOTHING);
            return {
              ...answer,
              until: Math.max(0, ...tables.map(({ until }) => until)),
            };
          }),
    /** The browser has changed the subscription by itself. */
    renewed: (): Promise<void> =>
      inTurn(async () => renew((await memory.read()).key)),
  };
}
