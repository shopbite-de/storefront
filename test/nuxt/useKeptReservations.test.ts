import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime";
import { flushPromises } from "@vue/test-utils";
import Kept from "~/components/Reservation/Kept.vue";
import Forget from "~/components/Reservation/Forget.vue";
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
 * | switched off   | page                               | not shown                               |
 * | kept           | page opened                        | asked once, no more within a minute     |
 * | kept           | back to the page after a minute    | asked again                             |
 * | kept           | moved, confirmed                   | the new time and words, same place      |
 * | kept           | declined, cancelled, over          | told in its place without a link        |
 * | told           | next page                          | gone                                    |
 * | kept           | no answer                          | stays as last known                     |
 * | asked for      | the guest changes one meanwhile    | the late answer is dropped              |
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
  [...(page!.element as HTMLElement).querySelectorAll("a")].map((link) =>
    link.getAttribute("href"),
  );
/** The app of the test environment asks for other things. */
const asks = () =>
  fetched.mock.calls.filter(([path]) => path === "/api/reservations/kept");
const look = () => document.dispatchEvent(new Event("visibilitychange"));

beforeEach(() => {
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
    answers(one({ state: now }));
    await shown("bar", one());
    expect(text()).toContain(word);
    expect(text()).not.toContain("Ihr Tisch");
    expect(links()).toEqual([]);
    useKeptReservations().dropEnded();
    expect(state().value).toEqual([]);
  });

  it("stays as last known without an answer", async () => {
    await shown("bar", one());
    expect(fetched).toHaveBeenCalled();
    expect(text()).toContain("Ihr Tisch");
    expect(links()).toHaveLength(1);
  });

  it("drops an answer older than what the guest did", async () => {
    let answer!: (value: unknown) => void;
    fetched.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await shown("list", one(), later);
    useKeptReservations().note(one().id, null);
    answer({ reservations: [one(), later] });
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
