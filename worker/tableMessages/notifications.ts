import { TOPIC, type PageQuestion } from "./protocol";
import type { KnownTable, Memory } from "./memory";
import { readMessage, wordsOf, type TableMessage, type Words } from "./words";

/*
 * A message arrives, and the guest taps on it (#748). The browsers take the
 * permission away from a page whose messages show nothing, so every one shows
 * something:
 *
 * | the message                     | shown                                  |
 * | ------------------------------- | -------------------------------------- |
 * | an answer, newer than any known | its words; open reminders go           |
 * | cancelled by the restaurant     | as any answer, and whom to ask         |
 * | restored by it, and confirmed   | as any answer: the table stays known   |
 * |                                 | until the visit would have been over   |
 * | a reminder                      | its words, next to the answer          |
 * | the same once more, also a      | its words in their place, no sound     |
 * | reminder                        |                                        |
 * | older than the newest answer    | what stands there, again and silent;   |
 * |                                 | nothing there: "news", without a day   |
 * | unknown kind, version or form   | "news"                                 |
 * | no text, no table in it         | "news"                                 |
 * | a table this device knows not   | "news": after a logout or the visit    |
 * | the memory does not answer      | "news"                                 |
 *
 * It does not ask the shop first how the table stands: the backend looks right
 * before it sends, keeps a reminder for half an hour at the most, and an answer
 * in between takes it away. An answer waits for the device until the visit, and
 * a newer one takes its place. What a request would add is a wait in
 * which the browser may end the worker with nothing shown. It asks once the
 * message is there (`seen` in `subscription.ts`): the cookie of a table that
 * was moved to a later day ends with the old visit until an answer renews it.
 *
 * | a tap on                     | opens                                     |
 * | ---------------------------- | ----------------------------------------- |
 * | a table the device keeps     | its page by its id, `/reservierung#~<id>` |
 * | one in the account           | its page there; after a login that ended, |
 * |                              | the login first                           |
 * | "news" of none it knows      | `/reservierung#~`: the one table that is  |
 * |                              | kept, a choice, or a sentence             |
 * | any, and a page shows it     | that page, which asks the shop again      |
 * | a table with both ways       | as one the device keeps                   |
 */
export interface Shown {
  readonly tag?: string;
  readonly title: string;
  readonly body?: string;
  readonly data?: unknown;
  close(): void;
}

export interface NotificationsOf {
  memory: Memory;
  words: Words;
  language: string;
  show(title: string, options: NotificationOptions): Promise<void>;
  shown(tag?: string): Promise<readonly Shown[]>;
}

/** Lets a memory that hangs not keep a message from being shown. */
const MEMORY_LIMIT_MS = 3_000;
const ANY_TABLE = "shopbite-table";

const within = <T>(ms: number, task: Promise<T>) =>
  Promise.race([
    task,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("no answer")), ms),
    ),
  ]);

/** A visit begins at most so long after its time of day read as UTC. */
const ZONES_MS = 14 * 3_600_000;

type Order = "new" | "again" | "old" | "stranger";

/** Notes an answer; what the message is next to those before it. */
async function orderOf(message: TableMessage, memory: Memory): Promise<Order> {
  let order: Order = "stranger";
  await memory.change((known) => ({
    ...known,
    tables: known.tables.map((table) => {
      if (table.reference !== message.reference) return table;
      const { sentAt, isReminder, kind } = message;
      const last = isReminder ? (table.reminded ?? 0) : table.newest;
      if (sentAt && sentAt < table.newest) order = "old";
      else if (sentAt && sentAt === last) order = "again";
      else order = "new";
      if (order !== "new" || !kind) return table;
      if (isReminder) return { ...table, reminded: sentAt };
      const begins = Date.parse(`${message.date}T${message.time}Z`);
      return {
        ...table,
        newest: sentAt,
        until: Math.max(table.until, begins + ZONES_MS),
      };
    }),
  }));
  return order;
}

/** Answers the reference of a table this device knows. */
export async function showMessage(
  data: unknown,
  { memory, words, language, show, shown }: NotificationsOf,
): Promise<string | null> {
  const message = readMessage(data);
  const tag = message?.reference ?? ANY_TABLE;
  const news = async (order: Order) => {
    await show(words.news, {
      body: words.look,
      tag,
      lang: language,
      data: { reference: order === "stranger" ? null : tag },
      ...(order === "new" && { renotify: true }),
    } as NotificationOptions);
    return order === "stranger" ? null : tag;
  };
  if (!message) return news("stranger");

  const order = await within(MEMORY_LIMIT_MS, orderOf(message, memory)).catch(
    () => "stranger" as const,
  );
  if (order === "stranger") return news(order);
  if (order === "old") {
    const [open] = await shown(tag).catch(() => []);
    if (!open) return news(order);
    await show(open.title, {
      body: open.body,
      tag,
      lang: language,
      data: open.data,
      silent: true,
    });
    return tag;
  }
  const { title, body } = wordsOf(message, words, language);
  const reminder = `${tag}-reminder`;
  await show(title, {
    body,
    tag: message.isReminder ? reminder : tag,
    lang: language,
    data: { reference: message.reference },
    ...(order === "new" ? { renotify: true } : { silent: true }),
  } as NotificationOptions);
  if (message.isReminder || !message.kind) return tag;
  for (const old of await shown(reminder).catch(() => [])) old.close();
  return tag;
}

/** The paths of the shop's own pages (ADR 0002). */
export type Paths = Readonly<{ link: string; account: string }>;

export interface OpenPage {
  postMessage(question: PageQuestion, ports: Transferable[]): void;
  focus(): Promise<unknown>;
}

const ANSWER_MS = 300;

function showsIt(page: OpenPage, shows: PageQuestion["shows"]) {
  return new Promise<boolean>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    const end = (answer: boolean) => {
      port1.close();
      resolve(answer);
    };
    port1.onmessage = ({ data }) => end(data === true);
    setTimeout(() => end(false), ANSWER_MS);
    page.postMessage({ topic: TOPIC, shows }, [port2]);
  });
}

const placeOf = (table: KnownTable, { link, account }: Paths) =>
  table.kept
    ? `${link}#~${table.kept}`
    : account.replace(/:id(\(\))?/, encodeURIComponent(table.account ?? ""));

/** Opens the page of the table a message is about. */
export async function openTable(
  reference: unknown,
  deps: {
    memory: Memory;
    paths: Paths;
    pages(): Promise<readonly OpenPage[]>;
    open(path: string): Promise<unknown>;
  },
): Promise<void> {
  const { tables } = await within(MEMORY_LIMIT_MS, deps.memory.read()).catch(
    () => ({ tables: [] as readonly KnownTable[] }),
  );
  const table = tables.find((one) => one.reference === reference);
  // the guest may have moved on, but not from a cart in another tab
  if (!table) return void (await deps.open(`${deps.paths.link}#~`));
  const { kept, account } = table;
  const shows = { ...(kept && { kept }), ...(account && { account }) };
  const pages = await deps.pages();
  const answers = await Promise.all(pages.map((page) => showsIt(page, shows)));
  const page = pages[answers.indexOf(true)];
  if (page) {
    try {
      return void (await page.focus());
    } catch {
      // not allowed any more: a page of its own
    }
  }
  await deps.open(placeOf(table, deps.paths));
}
