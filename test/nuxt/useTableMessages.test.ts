import { mountSuspended } from "@nuxt/test-utils/runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, ref, shallowRef } from "vue";
import { useTableMessages } from "../../app/composables/useTableMessages";
import { askWorker } from "../../app/utils/tableMessagesWorker";
import type { TableRef } from "../../worker/tableMessages/protocol";

/**
 * Messages to this device on the page of a table (#748):
 *
 * | the page opens, the browser   | then                                       |
 * | ----------------------------- | ------------------------------------------ |
 * | has no messages               | `unsupported`; an iPhone: `iphone`         |
 * | has not been asked            | `off`; nothing is asked, also no worker    |
 * | was told no                   | `blocked`                                  |
 * | was told yes                  | the worker looks: `on` or `off`            |
 * | yes, and the worker is silent | `off`, without a word                      |
 * | yes, and a press was cut off  | the worker starts: a reload by its update  |
 *
 * | then                          |                                            |
 * | ----------------------------- | ------------------------------------------ |
 * | press while off               | the browser's question, first of all       |
 * | – yes                         | the worker starts: `on`                    |
 * | – no                          | `blocked`                                  |
 * | – closed without an answer    | `off`                                      |
 * | – start fails or is silent    | `off`, and it says so until the next press |
 * | – the browser is of no use    | `unsupported`: once more would not help    |
 * | – the shop's answer has news  | the page takes them                        |
 * | press while on                | the worker stops: `off`; fails: `on`, and  |
 * |                               | it says so                                 |
 * | press while one runs          | nothing                                    |
 * | another table is opened       | as on opening; a late answer is dropped    |
 * | back from the settings        | looks again when the permission is another |
 * | back from another tab         | looks again, as quietly as on opening: it  |
 * |                               | may have switched, or logged out           |
 * | a tap: the worker asks what   | yes for this table alone, which is then    |
 * | is shown                      | asked for once more                        |
 */
vi.mock("../../app/utils/tableMessagesWorker", () => ({ askWorker: vi.fn() }));
const worker = vi.mocked(askWorker);

const A: TableRef = { kept: "0123456789abcdef" };
let permission: NotificationPermission;
let says: NotificationPermission;
const question = vi.fn(async () => (permission = says));
let hear: (event: object) => void;

function browser(has = true, userAgent = "Mozilla/5.0 (Linux; Android 15)") {
  vi.stubGlobal("PushManager", vi.fn());
  if (!has) Reflect.deleteProperty(window, "PushManager");
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      addEventListener: (_: string, listener: typeof hear) => {
        hear = listener;
      },
      removeEventListener: () => {},
    },
  });
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
}

beforeEach(() => {
  permission = "default";
  says = "granted";
  sessionStorage.clear();
  worker.mockReset();
  worker.mockResolvedValue({ isOn: true, until: 1 });
  question.mockClear();
  vi.stubGlobal("Notification", {
    get permission() {
      return permission;
    },
    requestPermission: question,
  });
  browser();
});
const pages: { unmount: () => void }[] = [];
afterEach(() => {
  for (const page of pages.splice(0)) page.unmount();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const settle = async () => {
  for (let turns = 0; turns < 12; turns++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve));
  await nextTick();
};

async function open(table: TableRef | null = A) {
  const shown = shallowRef(table);
  const offer = shallowRef<{ key: string } | null>({ key: "k" });
  const opening = ref(1);
  const news = vi.fn();
  const tapped = vi.fn();
  let messages!: ReturnType<typeof useTableMessages>;
  const page = await mountSuspended({
    setup() {
      messages = useTableMessages(shown, offer, opening, news, tapped);
      return () => null;
    },
  });
  pages.push(page);
  await settle();
  return {
    page,
    shown,
    offer,
    opening,
    news,
    tapped,
    press: async () => {
      await messages.press();
      await settle();
    },
    messages,
    is: () => ({
      state: messages.state.value,
      isBusy: messages.isBusy.value,
      hasFailed: messages.hasFailed.value,
    }),
  };
}
const calm = { isBusy: false, hasFailed: false };
const asked = () => worker.mock.calls.map(([request]) => request.do);

describe("the page opens", () => {
  it.each([
    ["Mozilla/5.0 (Linux; Android 15)", "unsupported"],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X)", "iphone"],
  ])("in a browser without messages: %s", async (userAgent, state) => {
    browser(false, userAgent);
    const { is } = await open();
    expect(is()).toEqual({ ...calm, state });
    expect(asked()).toEqual([]);
  });

  it.each([
    ["default", "off"],
    ["denied", "blocked"],
  ] as const)("with the permission %s", async (now, state) => {
    permission = now;
    const { is } = await open();
    expect(is()).toEqual({ ...calm, state });
    expect(question).not.toHaveBeenCalled();
    expect(asked()).toEqual([]);
  });

  it.each([
    [{ isOn: true, until: 1 }, "on"],
    [{ isOn: false, until: 0 }, "off"],
    [null, "off"],
    [{ isOn: false, until: 0, problem: "failed" }, "off"],
  ])("with the permission, and the worker says %o", async (answer, state) => {
    permission = "granted";
    worker.mockResolvedValue(answer);
    const { is } = await open();
    expect(is()).toEqual({ ...calm, state });
    expect(asked()).toEqual(["look"]);
  });

  it("after a press that a reload has cut off", async () => {
    worker.mockReturnValue(new Promise(() => {}));
    const before = await open();
    void before.press();
    await settle();
    before.page.unmount();
    expect(permission).toBe("granted");

    worker.mockResolvedValue({ isOn: true, until: 1 });
    const { is } = await open();
    expect(asked()).toEqual(["start", "start"]);
    expect(is().state).toBe("on");
    await open();
    expect(asked().at(-1)).toBe("look");
  });

  it("and keeps no code of a link for that", async () => {
    worker.mockReturnValue(new Promise(() => {}));
    const { press } = await open({ code: "the-code-of-a-link" });
    void press();
    await settle();
    expect(sessionStorage.length).toBe(1);
    expect(JSON.stringify({ ...sessionStorage })).not.toContain("the-code");
  });
});

describe("a press", () => {
  it("asks the browser first, then the worker", async () => {
    const { press, is } = await open();
    await press();
    expect(question).toHaveBeenCalledOnce();
    expect(worker).toHaveBeenCalledWith({ do: "start", table: A, key: "k" });
    expect(is()).toEqual({ ...calm, state: "on" });
  });

  it.each([
    ["denied", "blocked"],
    ["default", "off"],
  ] as const)("that the guest answers with %s", async (answer, state) => {
    says = answer;
    const { press, is } = await open();
    await press();
    expect(is()).toEqual({ ...calm, state });
    expect(asked()).toEqual([]);
  });

  it.each([
    [null, "off"],
    [{ isOn: false, until: 0, problem: "failed" }, "off"],
  ])("that fails says so until the next one", async (answer, state) => {
    worker.mockResolvedValueOnce(answer);
    const { press, is } = await open();
    await press();
    expect(is()).toEqual({ isBusy: false, state, hasFailed: true });
    await press();
    expect(is()).toEqual({ ...calm, state: "on" });
  });

  it("in a browser that cannot subscribe is not asked for again", async () => {
    worker.mockResolvedValueOnce({
      isOn: false,
      until: 0,
      problem: "unusable",
    });
    const { press, is } = await open();
    await press();
    expect(is()).toEqual({ ...calm, state: "unsupported" });
  });

  it("without the script for it says so, and can be done again", async () => {
    worker.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { press, is } = await open();
    await press();
    expect(is()).toEqual({ isBusy: false, state: "off", hasFailed: true });
    await press();
    expect(is()).toEqual({ ...calm, state: "on" });
  });

  it("hands on what the shop says about the table", async () => {
    const reservation = { state: "declined" } as never;
    worker.mockResolvedValueOnce({
      isOn: false,
      until: 0,
      problem: "reservation_not_cancellable",
      reservation,
    });
    const { press, news } = await open();
    await press();
    expect(news).toHaveBeenCalledWith(reservation);
  });

  it("switches off, and stays on when that fails", async () => {
    permission = "granted";
    const { press, is } = await open();
    worker.mockResolvedValueOnce({ isOn: true, until: 1, problem: "failed" });
    await press();
    expect(is()).toEqual({ isBusy: false, state: "on", hasFailed: true });
    worker.mockResolvedValueOnce({ isOn: false, until: 0 });
    await press();
    expect(is()).toEqual({ ...calm, state: "off" });
    expect(asked()).toEqual(["look", "stop", "stop"]);
  });

  it("does nothing while another one runs", async () => {
    let answer!: (now: { isOn: boolean; until: number }) => void;
    worker.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { press, is } = await open();
    void press();
    await settle();
    expect(is().isBusy).toBe(true);
    await press();
    expect(asked()).toEqual(["start"]);
    answer({ isOn: true, until: 1 });
    await settle();
    expect(is()).toEqual({ ...calm, state: "on" });
  });
});

describe("meanwhile", () => {
  it("another table is opened, and the late answer is not its", async () => {
    permission = "granted";
    let answer!: (now: { isOn: boolean; until: number }) => void;
    worker.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    worker.mockResolvedValue({ isOn: false, until: 0 });
    const { shown, opening, is } = await open();
    shown.value = null;
    opening.value++;
    await settle();
    expect(is().state).toBe("unknown");
    shown.value = { kept: "fedcba9876543210" };
    await settle();
    answer({ isOn: true, until: 1 });
    await settle();
    expect(is()).toEqual({ ...calm, state: "off" });
  });

  it("the guest was in the settings", async () => {
    const { is } = await open();
    const comeBack = async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await settle();
    };
    await comeBack();
    expect(is().state).toBe("off");
    permission = "denied";
    await comeBack();
    expect(is().state).toBe("blocked");
    expect(asked()).toEqual([]);
    permission = "granted";
    await comeBack();
    expect(asked()).toEqual(["look"]);
    expect(is().state).toBe("on");
    permission = "default";
    await comeBack();
    expect(is().state).toBe("off");
  });

  it("another tab has ended them, and nothing blinks", async () => {
    permission = "granted";
    const { is } = await open();
    expect(is().state).toBe("on");
    let answer!: (now: { isOn: boolean; until: number }) => void;
    worker.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(is()).toEqual({ ...calm, state: "on" });
    answer({ isOn: false, until: 0 });
    await settle();
    expect(is()).toEqual({ ...calm, state: "off" });
    expect(asked()).toEqual(["look", "look"]);
  });

  it("the worker asks what the page shows", async () => {
    const { tapped } = await open();
    const answers: unknown[] = [];
    const say = (shows: object, topic = "shopbite-table-messages") =>
      hear({
        data: { topic, shows },
        ports: [{ postMessage: (is: unknown) => answers.push(is) }],
      });
    say({ kept: "0123456789abcdef", account: "of-the-same-table" });
    expect(tapped).toHaveBeenCalledOnce();
    say({ kept: "fedcba9876543210" });
    say({ account: "0123456789abcdef", customer: "c" });
    say({ kept: "0123456789abcdef" }, "something-else");
    expect(answers).toEqual([true, false, false]);
    expect(tapped).toHaveBeenCalledOnce();
  });
});
