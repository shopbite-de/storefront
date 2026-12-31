import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime";
import { flushPromises } from "@vue/test-utils";
import Kept from "~/components/Reservation/Kept.vue";
import Forget from "~/components/Reservation/Forget.vue";
import { useCustomer } from "~/composables/useCustomer";
import { useKeptReservations } from "~/composables/useKeptReservations";
import type { KeptReservation, Reservation } from "../../shared/domain";

/**
 * The tables this device keeps, in the browser (#714). They come with the
 * page; the server's side is the table in `test/unit/keptReservations.spec.ts`.
 *
 * | state          | event                              | then                                    |
 * | -------------- | ---------------------------------- | --------------------------------------- |
 * | none           | any page                           | nothing shown, nothing asked            |
 * | confirmed      | page                               | "Ihr Tisch" with day and time           |
 * | asked, expired | page                               | "Ihre Tischanfrage", never "Ihr Tisch"  |
 * | several        | bar                                | the next one and how many more          |
 * | several        | list                               | each with its own link                  |
 * | switched off   | page                               | not shown, but asked as any other       |
 * | kept           | page opened                        | asked once, no more within a minute     |
 * | kept           | next page, back to the tab         | asked again, once a minute at the most  |
 * | kept           | tab hidden or prerendered          | nothing asked, nothing told             |
 * | kept           | moved, confirmed                   | the new time and words, same place      |
 * | kept           | declined, cancelled, over          | told in its place without a link        |
 * | ended          | in view for a second               | told: only its own page has it then     |
 * | several ended  | some in view, a list of any height | only these are told                     |
 * | ended          | passed by, or hidden               | the next page has it                    |
 * | ended          | telling got no answer              | the next page has it and tells it again |
 * | told           | next page                          | gone                                    |
 * | told           | its page: the staff has restored it| kept again                              |
 * | kept           | no answer                          | stays as last known                     |
 * | asked for      | the guest changes one meanwhile    | that one stays, the others are answered |
 * | asked for      | logout, account deleted meanwhile  | the late answer is dropped              |
 * | kept           | taken off the device               | gone                                    |
 * | kept           | that got no answer                 | stays, and the question says so         |
 * | storage blocked| page opened                        | asked, once per page                    |
 */
const { fetched } = vi.hoisted(() => ({ fetched: vi.fn() }));
mockNuxtImport("$fetch", () => fetched);

const one = (values: Partial<KeptReservation> = {}): KeptReservation => ({
  id: "a".repeat(16),
  state: "confirmed",
  day: "2027-01-08" as KeptReservation["day"],
  startsAt: "2027-01-08T19:00:00+01:00",
  ...values,
});
const later = one({
  id: "b".repeat(16),
  state: "requested",
  day: "2027-01-10" as KeptReservation["day"],
  startsAt: "2027-01-10T20:00:00+01:00",
});
const state = () =>
  useState<KeptReservation[] | undefined>("kept-reservations");
const answers = (...reservations: KeptReservation[]) =>
  fetched.mockResolvedValue({ reservations });

type Page = Awaited<ReturnType<typeof mountSuspended>>;
let page: Page | undefined;
async function shown(variant: "bar" | "list", ...kept: KeptReservation[]) {
  state().value = kept;
  page = await mountSuspended(Kept, { props: { variant } });
  await flushPromises();
  return page;
}
const text = () => page!.text().replace(/\s+/g, " ");
const links = () =>
  page!
    .findAll("a")
    .map((link: { attributes(name: string): string | undefined }) =>
      link.attributes("href"),
    );
/** The app of the test environment asks for other things. */
const asks = () =>
  fetched.mock.calls.filter(([path]) => path === "/api/reservations/kept");
const look = () => document.dispatchEvent(new Event("visibilitychange"));

let visibility: DocumentVisibilityState = "visible";
/** Whether an element with these words is in view. */
let isInView: (text: string) => boolean;
let scroll = () => {};
/** The browser of the tests has none. */
class InView {
  private readonly targets = new Set<Element>();
  constructor(private readonly tell: (entries: unknown[]) => void) {
    scroll = () => this.targets.forEach((target) => this.look(target));
  }
  private look(target: Element) {
    const isIntersecting = isInView(target.textContent ?? "");
    this.tell([{ target, isIntersecting }]);
  }
  observe(target: Element) {
    this.targets.add(target);
    this.look(target);
  }
  unobserve(target: Element) {
    this.targets.delete(target);
  }
  disconnect() {
    this.targets.clear();
  }
}
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const forgets = () =>
  fetched.mock.calls
    .filter(([path]) => path === "/api/reservations/forget")
    .map(([, { body }]) => body.kept);

beforeEach(() => {
  visibility = "visible";
  isInView = () => true;
  vi.stubGlobal("IntersectionObserver", InView);
  vi.spyOn(document, "visibilityState", "get").mockImplementation(
    () => visibility,
  );
  sessionStorage.clear();
  fetched.mockReset();
  fetched.mockRejectedValue(new TypeError("Failed to fetch"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  state().value = undefined;
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("what is shown", () => {
  it("has day and time, and leads to the page by an id, not a code", async () => {
    await shown("bar", one());
    expect(text()).toContain("Ihr Tisch");
    expect(text()).toContain("Freitag, 8. Januar, 19:00 Uhr");
    expect(links()).toEqual([`/reservierung#~${"a".repeat(16)}`]);
  });

  it.each(["requested", "expired"] as const)(
    "calls nothing a table that is only %s",
    async (now) => {
      await shown("bar", one({ state: now }));
      expect(text()).toContain("Ihre Tischanfrage");
      expect(text()).not.toContain("Ihr Tisch ");
    },
  );

  it("names the next one in the bar, and all in the list", async () => {
    await shown("bar", one(), later);
    expect(text()).toContain("Ihr Tisch und 1 weiterer");
    expect(text()).toContain("8. Januar");
    // where the guest chooses
    expect(links()).toEqual(["/reservierung"]);
    page!.unmount();
    await shown("list", one(), later);
    expect(links()).toEqual([
      `/reservierung#~${"a".repeat(16)}`,
      `/reservierung#~${"b".repeat(16)}`,
    ]);
    expect(text()).toContain("Sonntag, 10. Januar, 20:00 Uhr");
  });

  it("is nothing while the restaurant takes no tables at all", async () => {
    await shown("list", one({ state: "off" }));
    expect(links()).toEqual([]);
    expect(text()).toBe("");
  });
});

describe("how they stand now", () => {
  it("is asked for once a minute at the most, also after a reload", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    answers(one());
    await shown("bar", one());
    expect(asks()).toHaveLength(1);
    look();
    page!.unmount();
    await shown("bar", one());
    expect(asks()).toHaveLength(1);
    vi.setSystemTime(Date.now() + 60_000);
    look();
    expect(asks()).toHaveLength(2);
  });

  it("is never asked for without one", async () => {
    await useKeptReservations().refresh();
    state().value = [];
    await useKeptReservations().refresh();
    expect(asks()).toHaveLength(0);
    expect(sessionStorage).toHaveLength(0);
  });

  it("is asked for when the tab may store nothing", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    answers(one());
    await shown("bar", one({ state: "requested" }));
    expect(text()).toContain("Ihr Tisch");
  });

  it("changes the words in their place", async () => {
    answers(one({ startsAt: "2027-01-08T20:30:00+01:00" }));
    await shown("bar", one({ state: "requested" }));
    expect(text()).toContain("Ihr Tisch");
    expect(text()).toContain("20:30 Uhr");
  });

  it.each([
    ["declined", "Abgelehnt"],
    ["cancelled", "Storniert"],
    ["over", "Vorbei"],
  ] as const)("tells %s once and offers it no more", async (now, word) => {
    const id = word.padEnd(16, "x");
    answers(one({ id, state: now }));
    await shown("bar", one({ id }));
    expect(text()).toContain(word);
    expect(text()).not.toContain("Ihr Tisch");
    expect(links()).toEqual([]);
    expect(forgets()).toEqual([]);
    await pause(1_100);
    expect(fetched).toHaveBeenLastCalledWith(
      "/api/reservations/forget",
      expect.objectContaining({ body: { kept: id, isTold: true } }),
    );
    expect(forgets()).toEqual([id]);
    // it stays where it is, the next page has it no more
    expect(text()).toContain(word);
    useKeptReservations().dropTold();
    expect(state().value).toEqual([]);
  });

  it("is told only when the guest could see it", async () => {
    const ended = one({ id: "seen".padEnd(16, "x"), state: "declined" });
    answers(ended);
    visibility = "hidden";
    await shown("bar", ended);
    await pause(1_100);
    expect(asks()).toEqual([]);
    expect(forgets()).toEqual([]);
    page!.unmount();
    // passed by, on the way to another page
    visibility = "visible";
    await shown("bar", ended);
    await pause(200);
    page!.unmount();
    // scrolled out of view
    isInView = () => false;
    await shown("bar", ended);
    await pause(1_100);
    expect(forgets()).toEqual([]);
    useKeptReservations().dropTold();
    expect(state().value).toEqual([ended]);
  });

  it("shows one again that the staff restored after it was told", async () => {
    fetched.mockResolvedValue({ kept: null });
    const ended = one({ id: "restored".padEnd(16, "x"), state: "cancelled" });
    await shown("bar", ended);
    await pause(1_100);
    expect(forgets()).toEqual([ended.id]);
    const { note, dropTold } = useKeptReservations();
    dropTold();
    expect(state().value).toEqual([]);
    // its page was opened and says so
    note(ended.id, { ...ended, state: "confirmed" } as unknown as Reservation);
    dropTold();
    expect(state().value).toEqual([{ ...ended, state: "confirmed" }]);
  });

  it("tells only what was in view of a list", async () => {
    fetched.mockResolvedValue({ kept: null });
    const above = one({ id: "above".padEnd(16, "x"), state: "declined" });
    const below = { ...later, id: "below".padEnd(16, "x"), state: "cancelled" };
    isInView = (row) => row.includes("Abgelehnt");
    await shown("list", above, later, below as KeptReservation);
    await pause(1_100);
    expect(forgets()).toEqual([above.id]);
    // scrolled on: never both at once
    isInView = (row) => row.includes("Storniert");
    scroll();
    await pause(1_100);
    expect(forgets()).toEqual([above.id, below.id]);
    useKeptReservations().dropTold();
    expect(state().value).toEqual([later]);
  });

  it("tells one that comes into view while another is being told", async () => {
    let answer!: (value: unknown) => void;
    fetched.mockImplementation(() => new Promise((done) => (answer = done)));
    const first = one({ id: "first".padEnd(16, "x"), state: "declined" });
    const next = { ...later, id: "next".padEnd(16, "x"), state: "cancelled" };
    isInView = (row) => row.includes("Abgelehnt");
    await shown("list", first, next as KeptReservation);
    await pause(1_100);
    isInView = () => true;
    scroll();
    await pause(1_100);
    expect(forgets()).toEqual([first.id]);
    fetched.mockResolvedValue({ kept: null });
    answer({ kept: null });
    await flushPromises();
    expect(forgets()).toEqual([first.id, next.id]);
  });

  it("is told again on the next page when that got no answer, by the bar alone", async () => {
    const ended = one({ id: "lost".padEnd(16, "x"), state: "declined" });
    await shown("bar", ended);
    await pause(1_100);
    expect(forgets()).toHaveLength(1);
    await useRouter().push("/kontakt");
    await flushPromises();
    expect(state().value).toEqual([ended]);
    fetched.mockResolvedValue({ kept: null });
    await pause(1_100);
    expect(forgets()).toHaveLength(2);
    await useRouter().push("/");
    await flushPromises();
    expect(state().value).toEqual([]);
  });

  it("asks again while none is known because reservations are off", async () => {
    answers(one());
    await shown("bar", one({ state: "off" }));
    expect(asks()).toHaveLength(1);
    expect(text()).toContain("Ihr Tisch");
  });

  it("asks again on the next page, once a minute at the most", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    answers(one());
    await shown("bar", one());
    const router = useRouter();
    await router.push("/kontakt");
    await flushPromises();
    expect(asks()).toHaveLength(1);
    vi.setSystemTime(Date.now() + 60_000);
    await router.push("/impressum");
    await flushPromises();
    expect(asks()).toHaveLength(2);
    await router.push("/");
  });

  it("stays as last known without an answer", async () => {
    await shown("bar", one());
    expect(fetched).toHaveBeenCalled();
    expect(text()).toContain("Ihr Tisch");
    expect(links()).toHaveLength(1);
  });

  it("answers the others when the guest changed one meanwhile", async () => {
    let answer!: (value: unknown) => void;
    fetched.mockImplementation(async (path: string) =>
      path === "/api/reservations/kept"
        ? new Promise((resolve) => (answer = resolve))
        : null,
    );
    await shown("bar", one(), later);
    useKeptReservations().note(one().id, null);
    answer({ reservations: [one(), { ...later, state: "declined" }] });
    await flushPromises();
    expect(state().value).toEqual([{ ...later, state: "declined" }]);
  });

  it("drops an answer from before a logout", async () => {
    let answer!: (value: unknown) => void;
    fetched.mockImplementation((path: string) =>
      path === "/api/reservations/kept"
        ? new Promise((resolve) => (answer = resolve))
        : Promise.resolve(null),
    );
    await shown("bar", one());
    await useCustomer().logout();
    // a new one, asked for at once
    const { id, ...visit } = later;
    useKeptReservations().note(id, visit as unknown as Reservation);
    answer({ reservations: [one()] });
    await flushPromises();
    expect(state().value).toEqual([later]);
  });

  it("notes a new one in the order of the visits", () => {
    state().value = [later];
    const { id, ...visit } = one();
    useKeptReservations().note(id, visit as unknown as Reservation);
    expect(state().value!.map((kept) => kept.id)).toEqual([id, later.id]);
  });
});

describe("taking one off this device", () => {
  const press = async (name: string) => {
    const button = [...document.querySelectorAll("button")].findLast(
      (element) => element.textContent?.trim() === name,
    );
    button!.click();
    await flushPromises();
  };

  it("asks first, says when it failed, and then it is gone", async () => {
    state().value = [one(), later];
    page = await mountSuspended(Forget, {
      props: { id: one().id },
      attachTo: document.body,
    });
    await press("Auf diesem Gerät nicht mehr anzeigen");
    expect(document.body.textContent).toContain(
      "Ihre Reservierung bleibt bestehen.",
    );
    expect(fetched).not.toHaveBeenCalled();
    await press("Nicht mehr anzeigen");
    expect(document.body.textContent).toContain("Das hat nicht geklappt.");
    expect(state().value).toHaveLength(2);
    fetched.mockResolvedValue({ kept: null });
    await press("Nicht mehr anzeigen");
    expect(fetched).toHaveBeenLastCalledWith(
      "/api/reservations/forget",
      expect.objectContaining({ body: { kept: one().id } }),
    );
    expect(page.emitted("forgotten")).toHaveLength(1);
    expect(state().value).toEqual([later]);
  });
});
