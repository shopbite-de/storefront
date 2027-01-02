import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  openTable,
  showMessage,
  type OpenPage,
} from "../../../worker/tableMessages/notifications";
import type { Memory } from "../../../worker/tableMessages/memory";
import type { Words } from "../../../worker/tableMessages/words";
import { plainMemory, table } from "./support";

/**
 * A message arrives, and a tap on it (#748): walks the two tables in
 * `worker/tableMessages/notifications.ts`.
 */
const wordsIn = (code: string): Words =>
  JSON.parse(
    readFileSync(
      new URL(`../../../i18n/locales/${code}/worker.json`, import.meta.url),
      "utf8",
    ),
  ).worker;

const MESSAGE = {
  version: 1,
  kind: "confirmed",
  state: "confirmed",
  date: "2027-01-08",
  time: "19:00",
  language: "de",
  reference: "ref-a",
  sentAt: 1_799_316_000_000,
};
const NEWS = {
  title: "Neuigkeiten zu Ihrem Tisch",
  body: "Tippen Sie hier, um nachzusehen.",
};

type OnScreen = { title: string; close(): void } & NotificationOptions & {
    renotify?: boolean;
  };

/** A device and what is on its screen: one of each tag. */
function device(
  memory: Memory = plainMemory({ tables: [table("a")], key: "k" }).memory,
  language = "de",
) {
  const screen = new Map<string, OnScreen>();
  const show = vi.fn(async (title: string, options: NotificationOptions) => {
    const tag = options.tag ?? "";
    screen.set(tag, { title, ...options, close: () => screen.delete(tag) });
  });
  return {
    receive: (data: unknown) =>
      showMessage(data, {
        memory,
        words: wordsIn(language),
        language,
        show,
        shown: async (tag) =>
          [...screen.values()].filter((one) => !tag || one.tag === tag),
      }),
    show,
    screen: () =>
      [...screen.values()].map(({ title, body, tag }) => ({
        title,
        body,
        tag,
      })),
    last: () => show.mock.lastCall![1] as OnScreen,
    dismiss: () => screen.clear(),
  };
}

describe("a message", () => {
  it.each([
    ["confirmed", "Ihr Tisch ist bestätigt", "ref-a"],
    ["declined", "Leider kein Tisch", "ref-a"],
    ["moved", "Ihr Tisch hat eine neue Zeit", "ref-a"],
    ["reminder24", "Erinnerung an Ihren Tisch", "ref-a-reminder"],
    ["reminder2", "Erinnerung an Ihren Tisch", "ref-a-reminder"],
  ])(
    "%s says day and time in the guest's language",
    async (kind, title, tag) => {
      const phone = device();
      await phone.receive({ ...MESSAGE, kind });
      expect(phone.screen()).toEqual([
        { title, body: "Freitag, 8. Januar, 19:00 Uhr", tag },
      ]);
      expect(phone.last()).toMatchObject({ lang: "de", renotify: true });
    },
  );

  it("is written in English in an English shop, and for a night", async () => {
    const phone = device(undefined, "en");
    await phone.receive({ ...MESSAGE, time: "00:30" });
    expect(phone.screen()[0]).toMatchObject({
      title: "Your table is confirmed",
      body: "Night of Thursday, January 7 to Friday, January 8, 00:30",
    });
    const german = device();
    await german.receive({ ...MESSAGE, time: "00:30" });
    expect(german.screen()[0]!.body).toBe(
      "In der Nacht auf Freitag, 8. Januar, 00:30 Uhr",
    );
  });

  it.each([
    ["nothing", null],
    ["a text", "hello"],
    ["no table", { ...MESSAGE, reference: undefined }],
    ["markup for a table", { ...MESSAGE, reference: "<b>" }],
    ["a kind of later", { ...MESSAGE, kind: "waiting" }],
    ["a name every object has", { ...MESSAGE, kind: "constructor" }],
    ["a version of later", { ...MESSAGE, version: 2 }],
    ["no day", { ...MESSAGE, date: "tomorrow" }],
    ["a day that is none", { ...MESSAGE, date: "2027-13-45" }],
    ["no time", { ...MESSAGE, time: "25:00" }],
  ])("with %s in it still shows something", async (_, data) => {
    const phone = device();
    await phone.receive(data);
    expect(phone.screen()).toEqual([expect.objectContaining(NEWS)]);
  });

  it("about a table this device knows not says no day", async () => {
    const phone = device(plainMemory().memory);
    await phone.receive(MESSAGE);
    expect(phone.screen()).toEqual([expect.objectContaining(NEWS)]);
    expect(phone.last().data).toEqual({ reference: null });
  });

  it("is shown when the memory fails, or never answers", async () => {
    const broken: Memory = {
      read: () => Promise.reject(new Error("gone")),
      change: () => Promise.reject(new Error("gone")),
    };
    const phone = device(broken);
    await phone.receive(MESSAGE);
    expect(phone.screen()).toHaveLength(1);

    vi.useFakeTimers();
    const silent = device({
      read: () => new Promise(() => {}),
      change: () => new Promise(() => {}),
    });
    const received = silent.receive(MESSAGE);
    await vi.advanceTimersByTimeAsync(3_000);
    await received;
    vi.useRealTimers();
    expect(silent.screen()).toEqual([expect.objectContaining(NEWS)]);
  });

  it("is replaced by a newer answer, which takes the reminder away", async () => {
    const phone = device();
    await phone.receive({ ...MESSAGE, kind: "reminder24" });
    await phone.receive(MESSAGE);
    await phone.receive({
      ...MESSAGE,
      kind: "moved",
      time: "20:00",
      sentAt: 1_799_319_600_000,
    });
    expect(phone.screen()).toEqual([
      {
        title: "Ihr Tisch hat eine neue Zeit",
        body: "Freitag, 8. Januar, 20:00 Uhr",
        tag: "ref-a",
      },
    ]);
  });

  it.each([
    ["de", "Freitag, 8. Januar, 20:00 Uhr. Noch nicht bestätigt."],
    ["en", "Friday, January 8, 20:00. Not confirmed yet."],
  ])("says when the moved table has no answer yet: %s", async (code, body) => {
    const phone = device(undefined, code);
    await phone.receive({
      ...MESSAGE,
      kind: "moved",
      state: "requested",
      time: "20:00",
    });
    expect(phone.screen()).toEqual([expect.objectContaining({ body })]);
  });

  it.each([
    [
      "de",
      "Wir mussten Ihren Tisch stornieren",
      "Freitag, 8. Januar, 19:00 Uhr. Bei Fragen rufen Sie uns bitte an.",
    ],
    [
      "en",
      "We had to cancel your table",
      "Friday, January 8, 19:00. Please call us if you have any questions.",
    ],
  ])(
    "says that the restaurant has cancelled: %s",
    async (code, title, body) => {
      const phone = device(undefined, code);
      const cancelled = {
        ...MESSAGE,
        kind: "cancelled",
        state: "cancelled",
        sentAt: MESSAGE.sentAt + 2,
      };
      await phone.receive({ ...MESSAGE, kind: "reminder24" });
      await phone.receive(cancelled);
      // in the place of the answer, and no reminder stays
      expect(phone.screen()).toEqual([{ title, body, tag: "ref-a" }]);
      expect(phone.last()).toMatchObject({ renotify: true });
      // the confirmation of before is late
      await phone.receive({ ...MESSAGE, sentAt: MESSAGE.sentAt + 1 });
      expect(phone.screen()).toEqual([{ title, body, tag: "ref-a" }]);
      expect(phone.last()).toMatchObject({ silent: true });
      // the staff has restored the table
      await phone.receive({ ...MESSAGE, sentAt: MESSAGE.sentAt + 3 });
      expect(phone.screen()).toEqual([
        expect.objectContaining({
          title: wordsIn(code).confirmed,
          tag: "ref-a",
        }),
      ]);
      expect(phone.last()).toMatchObject({ renotify: true });
    },
  );

  it("that is late replaces no newer one, and makes no sound", async () => {
    const phone = device();
    const newer = {
      ...MESSAGE,
      kind: "moved",
      time: "20:00",
      sentAt: 1_799_319_600_000,
    };
    await phone.receive(newer);
    const before = phone.screen();
    await phone.receive(MESSAGE);
    await phone.receive({ ...MESSAGE, kind: "reminder2" });
    expect(phone.show).toHaveBeenCalledTimes(3);
    expect(phone.screen()).toEqual(before);
    expect(phone.last()).toMatchObject({ silent: true });
    // the guest has put the newer one away: what is old stays unsaid
    phone.dismiss();
    await phone.receive(MESSAGE);
    expect(phone.screen()).toEqual([expect.objectContaining(NEWS)]);
  });

  it("that comes twice makes one sound", async () => {
    const phone = device();
    await phone.receive(MESSAGE);
    await phone.receive(MESSAGE);
    expect(phone.screen()).toHaveLength(1);
    expect(phone.last()).toMatchObject({ silent: true });
  });

  it("also a reminder, and one of later has its own", async () => {
    const phone = device();
    const day = { ...MESSAGE, kind: "reminder24" };
    await phone.receive(day);
    expect(phone.last()).toMatchObject({ renotify: true });
    await phone.receive(day);
    expect(phone.last()).toMatchObject({ silent: true });
    await phone.receive({
      ...MESSAGE,
      kind: "reminder2",
      sentAt: MESSAGE.sentAt + 79_200_000,
    });
    expect(phone.last()).toMatchObject({ renotify: true });
  });

  it("tells whether it was about a table this device knows", async () => {
    const phone = device();
    expect(await phone.receive(MESSAGE)).toBe("ref-a");
    expect(await phone.receive({ ...MESSAGE, kind: "waiting" })).toBe("ref-a");
    expect(await phone.receive({ ...MESSAGE, reference: "ref-z" })).toBeNull();
    expect(await phone.receive("<html>")).toBeNull();
  });

  it("keeps a table that is moved to a later day", async () => {
    const { memory, known } = plainMemory({ tables: [table("a")], key: "k" });
    await device(memory).receive({
      ...MESSAGE,
      kind: "moved",
      date: "2027-01-20",
    });
    expect(known().tables[0]!.until).toBeGreaterThan(
      Date.parse("2027-01-20T19:00:00Z"),
    );
  });
});

describe("a tap", () => {
  const PATHS = {
    link: "/reservierung",
    account: "/konto/reservierung/:id()",
  };
  const KNOWN = {
    tables: [table("a"), table("b", { customer: "c1" })],
    key: "k",
  };
  /** A page that shows this table, or is too old to say. */
  const page = (shows: string | null) => {
    const focus = vi.fn(async () => {});
    const open: OpenPage = {
      focus,
      postMessage(question, [port]) {
        if (shows === null) return;
        const asked = question.shows as { kept?: string; account?: string };
        (port as MessagePort).postMessage(
          [asked.kept, asked.account].includes(shows),
        );
      },
    };
    return { ...open, focus };
  };
  async function tap(
    reference: unknown,
    pages: OpenPage[] = [],
    memory = plainMemory(KNOWN).memory,
  ) {
    const open = vi.fn(async () => {});
    await openTable(reference, {
      memory,
      paths: PATHS,
      pages: async () => pages,
      open,
    });
    return open.mock.calls.map((call: unknown[]) => call[0]);
  }

  it("opens the table by its id, without a code", async () => {
    expect(await tap("ref-a")).toEqual(["/reservierung#~a"]);
    expect(await tap("ref-b")).toEqual(["/konto/reservierung/b"]);
  });

  it("opens one that is kept and in the account without a login", async () => {
    const both = table("a", { account: "in-account", customer: "c1" });
    const { memory } = plainMemory({ tables: [both], key: "k" });
    expect(await tap("ref-a", [], memory)).toEqual(["/reservierung#~a"]);
    // a page of the account shows it too
    const shown = page("in-account");
    expect(await tap("ref-a", [shown], memory)).toEqual([]);
    expect(shown.focus).toHaveBeenCalledOnce();
  });

  it("goes to the page that shows it", async () => {
    const menu = page(null);
    const shown = page("a");
    expect(await tap("ref-a", [menu, shown])).toEqual([]);
    expect(shown.focus).toHaveBeenCalledOnce();
    expect(menu.focus).not.toHaveBeenCalled();
    expect(await tap("ref-b", [menu, shown])).toEqual([
      "/konto/reservierung/b",
    ]);
  });

  it("opens its own page when the other cannot come to the front", async () => {
    const shown = page("a");
    shown.focus.mockRejectedValueOnce(new Error("not allowed"));
    expect(await tap("ref-a", [shown])).toEqual(["/reservierung#~a"]);
  });

  it("leads on when the device knows the table no more", async () => {
    expect(await tap("ref-z")).toEqual(["/reservierung#~"]);
    expect(await tap(null)).toEqual(["/reservierung#~"]);
    expect(await tap("ref-a", [], plainMemory().memory)).toEqual([
      "/reservierung#~",
    ]);
  });
});
