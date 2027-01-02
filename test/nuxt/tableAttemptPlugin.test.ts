import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import plugin from "~/plugins/table-attempt.client";
import { KEEP_ATTEMPT_MS } from "~/utils/tableAttemptAge";
import {
  keepTableAttempt,
  type TableAttempt,
} from "~/utils/tableRequestAttempt";

const KEY = "shopbite-table-request";
const attempt = (ago: number) =>
  ({
    request: { attemptId: "a".repeat(48), name: "Ada", phone: "030 1234567" },
    option: { startsAt: new Date(Date.now() + 86_400_000).toISOString() },
    wish: { people: 2, day: "2027-01-08", time: "19:00" },
    startedAt: Date.now() - ago,
    sentAt: Date.now() - ago,
  }) as unknown as TableAttempt;
const kept = () => sessionStorage.getItem(KEY);
/** Only that there was one, for the guest who still sees the page. */
const onlyItsStart = {
  lapsed: expect.any(String),
  left: expect.any(String),
  hasLeft: true,
};
/** Any page of the shop is opened. */
async function openPage() {
  await (plugin as unknown as (app: unknown) => unknown)(useNuxtApp());
  await vi.dynamicImportSettled();
}

describe("name and number of a request without an answer (#714)", () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    // the idle callback of `onNuxtReady` stays the real one
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("go when they are older than half an hour, on every page", async () => {
    keepTableAttempt(attempt(KEEP_ATTEMPT_MS + 1_000));
    await openPage();
    await vi.waitFor(() => expect(kept()).not.toContain("1234567"));
    expect(kept()).toContain("lapsed");
  });

  it("go once they get that old while the page is open", async () => {
    const wait = vi.spyOn(globalThis, "setTimeout");
    keepTableAttempt(attempt(KEEP_ATTEMPT_MS - 60_000));
    await openPage();
    const planned = await vi.waitFor(() => {
      const call = wait.mock.calls.find(([, ms]) => ms === 60_000);
      expect(call).toBeDefined();
      return call!;
    });
    expect(kept()).toContain("1234567");
    vi.setSystemTime(Date.now() + 60_000);
    (planned[0] as () => void)();
    expect(kept()).not.toContain("1234567");
  });

  it("go when somebody has left the device meanwhile", async () => {
    keepTableAttempt(attempt(1_000));
    localStorage.setItem("shopbite-tables-left", "1");
    await openPage();
    await vi.waitFor(() => expect(JSON.parse(kept()!)).toEqual(onlyItsStart));
  });

  it("go at once when somebody leaves in another tab", async () => {
    const left = (key: string) =>
      window.dispatchEvent(new StorageEvent("storage", { key }));
    const now = { left: localStorage.getItem("shopbite-tables-left") ?? "" };
    keepTableAttempt({ ...attempt(1_000), ...now });
    await openPage();
    left("another-key");
    left("shopbite-tables-left");
    expect(kept()).toContain("1234567");
    localStorage.setItem("shopbite-tables-left", "2");
    left("shopbite-tables-left");
    expect(JSON.parse(kept()!)).toEqual(onlyItsStart);
  });

  it("are not looked for where nothing is kept", async () => {
    await openPage();
    expect(kept()).toBeNull();
  });
});
