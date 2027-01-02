import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  endMessages,
  endMessagesOf,
  endMessagesOfOthers,
  endPastMessages,
} from "../../app/utils/tableMessages";
import { askWorker } from "../../app/utils/tableMessagesWorker";
import type {
  WorkerAnswer,
  WorkerRequest,
} from "../../worker/tableMessages/protocol";

/**
 * What a page knows of the messages to this device, and when it tells the
 * worker that somebody leaves (#748): the rows about "on" in
 * `worker/tableMessages/subscription.ts`, from the page's side.
 *
 * | the mark        | permission | a logout  | the next page asks             |
 * | --------------- | ---------- | --------- | ------------------------------ |
 * | none            | not given  | tells no  | nothing                        |
 * |                 | given      | tells     | nothing                        |
 * | started         | any        | tells     | what is over (`past`)          |
 * | until tomorrow  | any        | tells     | nothing                        |
 * | until yesterday | any        | tells     | what is over (`past`)          |
 * | leaving         | any        | tells     | to end them once more          |
 * | no storage      | given      | tells     | nothing                        |
 */
const MARK = "shopbite-messages";
const PRESSED = "shopbite-messages-pressed";
const DAY = 86_400_000;
const START: WorkerRequest = { do: "start", table: { kept: "a" }, key: "k" };

// the one of the page this test runs in
beforeAll(() => new Promise<void>((resolve) => onNuxtReady(() => resolve())));

let told: WorkerRequest[];
/** Null: silent. */
let says: (request: WorkerRequest) => WorkerAnswer | null;
let permission: NotificationPermission;
const mark = () => localStorage.getItem(MARK);

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  told = [];
  says = () => ({ isOn: false, until: 0 });
  permission = "granted";
  vi.stubGlobal("Notification", {
    get permission() {
      return permission;
    },
  });
  const active = {
    postMessage(
      { request }: { request: WorkerRequest },
      [port]: MessagePort[],
    ) {
      if (request.do !== "greet") told.push(request);
      const answer =
        request.do === "greet" ? { isOn: false, until: 0 } : says(request);
      if (answer) port!.postMessage(answer);
    },
  };
  const registration = { active, update: async () => {} };
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      ready: Promise.resolve(registration),
      getRegistration: async () => registration,
      addEventListener: () => {},
      removeEventListener: () => {},
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const asked = () => told.map((request) => request.do);

describe("somebody leaves", () => {
  it("before the worker has answered the press", async () => {
    says = ({ do: what }) =>
      what === "start" ? null : { isOn: false, until: 0 };
    void askWorker(START);
    // from the press on, whatever comes of it
    expect(mark()).toBe("1");
    await settle();
    sessionStorage.setItem(PRESSED, "{}");
    endMessages();
    expect(mark()).toBe("0");
    expect(sessionStorage.getItem(PRESSED)).toBeNull();
    await settle();
    expect(asked()).toEqual(["start", "leave"]);
    expect(mark()).toBeNull();
  });

  it.each([
    ["the logout", "leave", endMessages],
    ["another customer", "arrive", () => endMessagesOfOthers("max")],
    ["the table", "forget", () => endMessagesOf("a")],
  ] as const)("without a mark, when allowed: %s", async (_, what, end) => {
    end();
    await settle();
    expect(asked()).toEqual([what]);
  });

  it("without any storage", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    endMessages();
    await settle();
    expect(asked()).toEqual(["leave"]);
    says = () => ({ isOn: true, until: 1 });
    expect(await askWorker(START)).toMatchObject({ isOn: true });
  });

  it("and nothing is said where there never was a press", async () => {
    permission = "default";
    endMessages();
    endMessagesOfOthers("max");
    endMessagesOf("a");
    endPastMessages();
    await settle();
    expect(told).toEqual([]);
    expect(mark()).toBeNull();
  });

  it("while the page still waits for the worker", async () => {
    const started = askWorker(START);
    endMessages();
    expect(await started).toBeNull();
    await settle();
    // the other way round the worker would begin after the logout
    expect(asked()).toEqual(["leave"]);
  });

  it("in another tab while this one waits", async () => {
    const started = askWorker(START);
    localStorage.removeItem(MARK);
    expect(await started).toBeNull();
    expect(asked()).toEqual([]);
  });
});

describe("the next page", () => {
  it.each([
    ["1", "past"],
    ["0", "leave"],
    [String(Date.now() - DAY), "past"],
  ])("with the mark %s asks the worker", async (before, what) => {
    localStorage.setItem(MARK, before);
    const until = Date.now() + 3 * DAY;
    says = () => ({ isOn: false, until: what === "past" ? until : 0 });
    endPastMessages();
    await settle();
    expect(asked()).toEqual([what]);
    // a table that was moved goes on
    expect(mark()).toBe(what === "past" ? String(until) : null);
  });

  it("asks nothing while a visit is to come, or without a mark", async () => {
    endPastMessages();
    localStorage.setItem(MARK, String(Date.now() + DAY));
    endPastMessages();
    await settle();
    expect(told).toEqual([]);
  });

  it("asks again when the worker could not tell", async () => {
    localStorage.setItem(MARK, "1");
    says = () => ({ isOn: false, until: 0, problem: "failed" });
    endPastMessages();
    await settle();
    expect(mark()).toBe("1");
  });
});
