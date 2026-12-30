import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { flushPromises } from "@vue/test-utils";
import { effectScope } from "vue";
import { useTableRequest } from "~/composables/useTableRequest";
import type { TableOption, TableOptions } from "../../shared/domain";

/**
 * A guest asks for a table (#714). "Attempt" is the request with its random
 * id, kept for the tab; while there is one nothing can be changed.
 *
 * | state      | event                           | then                                   |
 * | ---------- | ------------------------------- | -------------------------------------- |
 * | wish       | search                          | searching; a second press does nothing |
 * | searching  | the wished time is free         | details                                |
 * | searching  | other times                     | options                                |
 * | searching  | none, with a reason             | please call                            |
 * | searching  | goes back, newer search: late   | the answer is dropped                  |
 * | searching  | failed, lost, login page        | wish, "failed", the wish stays         |
 * | searching  | 429                             | wish, wait in minutes                  |
 * | any        | switched off (409)              | please call                            |
 * | options    | choose                          | details                                |
 * | details    | send                            | sending, attempt kept                  |
 * | sending    | send again (double tap)         | nothing                                |
 * | sending    | back, choose another            | nothing                                |
 * | sending    | answered                        | answer handed over once, attempt gone  |
 * | sending    | option gone (409 with options)  | options, details typed stay, new id    |
 * | sending    | refused fields                  | details, fields named, new id          |
 * | sending    | 429, first try                  | details, wait in minutes, new id       |
 * | sending    | lost, 503, 5xx, login page      | unanswered: locked, attempt kept       |
 * | sending    | page left                       | attempt kept, nobody is taken away     |
 * | unanswered | send again                      | same id, same body                     |
 * | unanswered | 429 on sending again            | locked, attempt kept, wait in minutes  |
 * | unanswered | start over                      | wish, attempt gone                     |
 * | reloaded   | sent less than 2 min ago        | sends the same attempt by itself       |
 * | reloaded   | sent longer ago                 | unanswered, the guest decides          |
 */
const { fetched } = vi.hoisted(() => ({ fetched: vi.fn() }));
mockNuxtImport("$fetch", () => fetched);

const KEY = "shopbite-table-request";
const option = (at: string): TableOption =>
  ({
    day: "2027-01-08",
    startsAt: `2027-01-08T${at}:00+01:00`,
    endsAt: `2027-01-08T22:00:00+01:00`,
    room: { id: "r1", name: "Gastraum" },
  }) as TableOption;
const options = (values: Partial<TableOptions> = {}) =>
  ({
    timeZone: "Europe/Berlin",
    people: 4,
    wished: "taken",
    options: [option("18:30"), option("20:00")],
    reason: null,
    ...values,
  }) as TableOptions;
const refusal = (code: string, details = {}, statusCode = 409) =>
  Object.assign(new Error(code), {
    statusCode,
    data: { data: { code, details } },
  });
const lost = () => new TypeError("Failed to fetch");
const answered = { code: "c".repeat(32), state: "requested" };

let onAnswer: ReturnType<typeof vi.fn>;
let scopes: ReturnType<typeof effectScope>[] = [];
function setup() {
  const scope = effectScope();
  scopes.push(scope);
  const request = scope.run(() => useTableRequest(onAnswer as never))!;
  return { request, scope };
}
async function atDetails() {
  const { request, scope } = setup();
  Object.assign(request.wish, { people: 4, day: "2027-01-08", time: "19:00" });
  fetched.mockResolvedValueOnce(options());
  await request.findTables();
  request.choose(request.answer.value!.options[1]!);
  Object.assign(request.details, { name: " Ada ", phone: "030 1234567" });
  return { request, scope };
}
const sentBodies = () =>
  fetched.mock.calls
    .filter(([path]) => path === "/api/reservations")
    .map(([, init]) => init.body);

beforeEach(() => {
  sessionStorage.clear();
  fetched.mockReset();
  onAnswer = vi.fn();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  scopes.forEach((scope) => scope.stop());
  scopes = [];
  vi.restoreAllMocks();
});

describe("the search", () => {
  it("shows other times, and takes the wished one at once", async () => {
    const { request } = setup();
    fetched.mockResolvedValueOnce(options());
    await request.findTables();
    expect(request.step.value).toBe("options");
    fetched.mockResolvedValueOnce(
      options({ wished: "free", options: [option("19:00")] }),
    );
    await request.findTables();
    expect(request.step.value).toBe("details");
    expect(request.option.value?.startsAt).toContain("19:00");
  });

  it("asks once for two presses", async () => {
    const { request } = setup();
    fetched.mockResolvedValue(options());
    await Promise.all([request.findTables(), request.findTables()]);
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it("drops an answer the guest no longer waits for", async () => {
    const { request } = setup();
    let answer!: (value: TableOptions) => void;
    fetched.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    void request.findTables();
    request.goTo("wish");
    expect(request.isSearching.value).toBe(false);
    answer(options());
    await flushPromises();
    expect(request.step.value).toBe("wish");
    expect(request.answer.value).toBeNull();
  });

  it.each([
    ["lost", lost()],
    ["busy", refusal("backend_unavailable", {}, 503)],
  ])("keeps the wish when the answer is %s", async (_name, error) => {
    const { request } = setup();
    request.wish.people = 5;
    fetched.mockRejectedValueOnce(error);
    await request.findTables();
    expect(request.problem.value).toEqual({ kind: "failed" });
    expect(request.step.value).toBe("wish");
    expect(request.wish.people).toBe(5);
  });

  it("takes no login page for an answer", async () => {
    const { request } = setup();
    fetched.mockResolvedValueOnce("<html>");
    await request.findTables();
    expect(request.problem.value).toEqual({ kind: "failed" });
  });

  it("says how long to wait, or why there is nothing", async () => {
    const { request } = setup();
    fetched.mockRejectedValueOnce(
      refusal("rate_limited", { retryAfterSeconds: 61 }, 429),
    );
    await request.findTables();
    expect(request.problem.value).toEqual({ kind: "limited", minutes: 2 });
    fetched.mockResolvedValueOnce(
      options({ wished: null, options: [], reason: "group_too_large" }),
    );
    await request.findTables();
    expect(request.none.value).toBe("group_too_large");
    fetched.mockRejectedValueOnce(refusal("reservations_off"));
    request.goTo("wish");
    await request.findTables();
    expect(request.none.value).toBe("off");
  });
});

describe("the request", () => {
  it("is sent once for a double tap and handed over once", async () => {
    const { request } = await atDetails();
    fetched.mockResolvedValue(answered);
    await Promise.all([request.send(), request.send()]);
    expect(sentBodies()).toHaveLength(1);
    expect(sentBodies()[0]).toMatchObject({
      people: 4,
      startsAt: option("20:00").startsAt,
      roomId: "r1",
      name: "Ada",
      phone: "030 1234567",
      note: null,
    });
    expect(sentBodies()[0].attemptId).toMatch(/^[\w-]{20,64}$/);
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith(answered);
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it("cannot be changed while it is on its way", async () => {
    const { request } = await atDetails();
    fetched.mockReturnValueOnce(new Promise(() => {}));
    void request.send();
    request.goTo("wish");
    request.startOver();
    expect(request.step.value).toBe("details");
    expect(request.isLocked.value).toBe(true);
    expect(sessionStorage.getItem(KEY)).toContain("attemptId");
  });

  it("offers new times when its own is gone; nothing typed is lost", async () => {
    const { request } = await atDetails();
    const fresh = options({ options: [option("21:00")] });
    fetched.mockRejectedValueOnce(
      refusal("reservation_not_available", { options: fresh }),
    );
    await request.send();
    expect(request.step.value).toBe("options");
    expect(request.problem.value).toEqual({ kind: "gone" });
    expect(request.details.name).toBe(" Ada ");
    request.choose(request.answer.value!.options[0]!);
    fetched.mockResolvedValueOnce(answered);
    await request.send();
    const [first, second] = sentBodies();
    expect(second.startsAt).toBe(option("21:00").startsAt);
    expect(second.attemptId).not.toBe(first.attemptId);
  });

  it("names what was refused", async () => {
    const { request } = await atDetails();
    fetched.mockRejectedValueOnce(
      refusal("invalid_value", { field: "phone" }, 422),
    );
    await request.send();
    expect(request.refusedFields.value).toEqual(["phone"]);
    expect(request.isLocked.value).toBe(false);
  });

  it("can be sent later when it was limited", async () => {
    const { request } = await atDetails();
    fetched.mockRejectedValueOnce(
      refusal("rate_limited", { retryAfterSeconds: 86_000 }, 429),
    );
    await request.send();
    expect(request.problem.value).toEqual({ kind: "limited", minutes: null });
    expect(request.isLocked.value).toBe(false);
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it.each([
    ["lost", () => fetched.mockRejectedValueOnce(lost())],
    [
      "busy",
      () =>
        fetched.mockRejectedValueOnce(refusal("backend_unavailable", {}, 503)),
    ],
    ["a login page", () => fetched.mockResolvedValueOnce("<html>")],
  ])("goes out again as the same one: %s", async (_name, answer) => {
    const { request } = await atDetails();
    answer();
    await request.send();
    expect(request.problem.value).toEqual({ kind: "unanswered" });
    expect(request.isLocked.value).toBe(true);
    // the first may have arrived: a limit is no definite answer now
    fetched.mockRejectedValueOnce(
      refusal("rate_limited", { retryAfterSeconds: 60 }, 429),
    );
    await request.send();
    expect(request.problem.value).toEqual({ kind: "limited", minutes: 1 });
    expect(request.isLocked.value).toBe(true);
    fetched.mockResolvedValueOnce(answered);
    await request.send();
    const [first, ...others] = sentBodies();
    expect(others).toEqual([first, first]);
    expect(onAnswer).toHaveBeenCalledTimes(1);
  });

  it("is given up only by the guest", async () => {
    const { request } = await atDetails();
    fetched.mockRejectedValueOnce(lost());
    await request.send();
    request.startOver();
    expect(request.step.value).toBe("wish");
    expect(request.details.name).toBe(" Ada ");
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it("takes nobody away who has left the page", async () => {
    const { request, scope } = await atDetails();
    let answer!: (value: unknown) => void;
    fetched.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    void request.send();
    scope.stop();
    answer(answered);
    await flushPromises();
    expect(onAnswer).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(KEY)).toContain("attemptId");
  });

  it("writes no name, number or id to the console", async () => {
    const { request } = await atDetails();
    fetched.mockRejectedValueOnce(
      Object.assign(lost(), { options: { body: { phone: "030 1234567" } } }),
    );
    await request.send();
    expect(vi.mocked(console.error).mock.calls).toEqual([
      ["[reservation] request", "no answer"],
    ]);
  });
});

describe("after a reload", () => {
  async function reloaded(ago: number) {
    const before = await atDetails();
    fetched.mockReturnValueOnce(new Promise(() => {}));
    void before.request.send();
    before.scope.stop();
    const kept = JSON.parse(sessionStorage.getItem(KEY)!);
    sessionStorage.setItem(
      KEY,
      JSON.stringify({ ...kept, sentAt: Date.now() - ago }),
    );
    const { request } = setup();
    fetched.mockResolvedValue(answered);
    request.resume();
    await flushPromises();
    return request;
  }

  it("sends the same attempt again", async () => {
    await reloaded(5_000);
    const [first, second] = sentBodies();
    expect(second).toEqual(first);
    expect(onAnswer).toHaveBeenCalledTimes(1);
  });

  it("asks the guest after a longer time", async () => {
    const request = await reloaded(300_000);
    expect(sentBodies()).toHaveLength(1);
    expect(request.step.value).toBe("details");
    expect(request.problem.value).toEqual({ kind: "unanswered" });
    expect(request.details.phone).toBe("030 1234567");
  });

  it("starts empty without one, also with a broken one", () => {
    sessionStorage.setItem(KEY, "{");
    const { request } = setup();
    request.resume();
    expect(request.step.value).toBe("wish");
    expect(fetched).not.toHaveBeenCalled();
  });
});
