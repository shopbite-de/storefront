import { flushPromises, type VueWrapper } from "@vue/test-utils";
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import Page from "~/pages/reservieren.vue";

/**
 * The form for a table by what the page knows of the shop's configuration
 * (#749). A read that fails empties it.
 *
 * | configuration               | the page                                      |
 * | --------------------------- | --------------------------------------------- |
 * | never there                 | asks to call, and reads it again, see below   |
 * | never there, request open   | the request, locked                           |
 * | comes, with an offer        | the form, by itself: no scroll, focus stays,  |
 * |                             | and a screen reader is told once               |
 * | comes, without an offer     | asks to call                                  |
 * | with an offer, then a failed read | the form stays, with what was chosen    |
 * | then without an offer       | asks to call                                  |
 */
type Config = { reservations?: { largestGroup: number; daysAhead: number } };
const { shop } = vi.hoisted(() => ({
  shop: {
    config: null as unknown as { value: unknown },
    ask: vi.fn(),
    refresh: vi.fn(),
  },
}));
mockNuxtImport("useShopConfig", () => () => ({
  config: (shop.config ??= ref()),
  timeZone: ref("Europe/Berlin"),
  checkAcceptsOrders: shop.ask,
}));
mockNuxtImport("refreshShopData", () => shop.refresh);
mockNuxtImport("useServiceSchedule", () => () => ({ schedule: ref(null) }));
mockNuxtImport("useOpeningHours", () => () => ({ refresh: async () => {} }));
mockNuxtImport("useHolidays", () => () => ({ refresh: async () => {} }));
mockNuxtImport("useShopContact", () => () => ref({ telephone: "0123 456" }));

const OFFER = { reservations: { largestGroup: 3, daysAhead: 5 } };
const scroll = vi.fn();
let page: VueWrapper;

async function open(config?: Config) {
  shop.config = ref(config);
  page = await mountSuspended(Page, { attachTo: document.body });
  await flushPromises();
}
async function know(config?: Config) {
  shop.config.value = config;
  await flushPromises();
}
const asksToCall = () => page.text().includes("Bitte rufen Sie uns an");
const pickers = () => page.findAll("select");
const people = () => page.findAll<HTMLElement>('[role="radio"]');
const chosen = () =>
  people()
    .find((one) => one.attributes("aria-checked") === "true")
    ?.text();

beforeEach(() => {
  sessionStorage.clear();
  Element.prototype.scrollIntoView = scroll;
  scroll.mockClear();
  shop.ask.mockReset();
  shop.refresh.mockReset();
});
afterEach(() => {
  page.unmount();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("the form for a table without the shop's configuration", () => {
  it("asks to call while it was never there", async () => {
    await open();
    expect(asksToCall()).toBe(true);
    expect(pickers()).toHaveLength(0);
  });

  describe("reads it again", () => {
    const visibility = vi.spyOn(document, "visibilityState", "get");
    beforeEach(() => {
      visibility.mockReturnValue("visible");
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    });
    afterEach(() => {
      vi.useRealTimers();
      visibility.mockReset();
    });
    const pass = (seconds: number) =>
      vi.advanceTimersByTimeAsync(seconds * 1_000);

    it("with one question a round, and the rest once it has come", async () => {
      await open();
      await pass(65);
      expect(shop.ask.mock.calls).toEqual([[[]], [[]]]);
      expect(shop.refresh).not.toHaveBeenCalled();
      shop.ask.mockImplementation(async () => {
        shop.config.value = OFFER;
      });
      await pass(200);
      expect(shop.ask).toHaveBeenCalledTimes(3);
      expect(shop.refresh).toHaveBeenCalledTimes(1);
      expect(asksToCall()).toBe(false);
    });

    it("not while the page is hidden", async () => {
      await open();
      visibility.mockReturnValue("hidden");
      await pass(100);
      expect(shop.ask).not.toHaveBeenCalled();
      visibility.mockReturnValue("visible");
      await pass(32);
      expect(shop.ask).toHaveBeenCalledTimes(1);
    });

    it("not once it has come by itself", async () => {
      await open();
      await know(OFFER);
      await pass(100);
      expect(shop.ask).not.toHaveBeenCalled();
      expect(shop.refresh).not.toHaveBeenCalled();
    });

    it("not when it was there, and not after the guest has left", async () => {
      await open(OFFER);
      await pass(100);
      page.unmount();
      await open();
      page.unmount();
      await pass(100);
      expect(shop.ask).not.toHaveBeenCalled();
      expect(shop.refresh).not.toHaveBeenCalled();
    });
  });

  it.each(["the call button", "nothing"])(
    "tells a screen reader once that the form has come, focus on %s",
    async (focus) => {
      await open();
      const status = page.find('[role="status"]');
      expect(status.text()).toBe("");
      const said: string[] = [];
      const seen = new MutationObserver(() => said.push(status.text()));
      seen.observe(status.element, {
        childList: true,
        characterData: true,
        subtree: true,
      });
      if (focus !== "nothing") {
        page.find<HTMLElement>('a[href^="tel:"]').element.focus();
      }
      await know(OFFER);
      await know();
      await know(OFFER);
      expect(said).toEqual(["Sie können jetzt online einen Tisch anfragen."]);
      seen.disconnect();
    },
  );

  it("is there by itself once it offers tables", async () => {
    await open();
    const typing = document.createElement("input");
    document.body.append(typing);
    typing.focus();
    await know(OFFER);
    expect(asksToCall()).toBe(false);
    expect(people()).toHaveLength(3);
    expect(pickers()[0]!.findAll("option")).toHaveLength(6);
    expect(scroll).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(typing);
  });

  it("keeps the focus on the page when what had it goes", async () => {
    await open();
    const call = page.find<HTMLElement>(
      'main a[href^="tel:"], a[href^="tel:"]',
    );
    call.element.focus();
    expect(document.activeElement).toBe(call.element);
    await know(OFFER);
    expect(document.activeElement).toBe(page.find("h1").element);
    expect(scroll).not.toHaveBeenCalled();
  });

  it("has the room for its first sentence before, and after an answer", async () => {
    const sentence = () =>
      page.findAll("header p").map((one) => one.classes("invisible"));
    await open();
    expect(sentence()).toEqual([true]);
    await know({});
    expect(sentence()).toEqual([true]);
    await know(OFFER);
    expect(sentence()).toEqual([false]);
  });

  it("goes on asking to call when it offers none", async () => {
    await open();
    await know({});
    expect(asksToCall()).toBe(true);
    expect(scroll).not.toHaveBeenCalled();
  });

  it("stays as it is when a later read fails", async () => {
    await open(OFFER);
    await people()[2]!.trigger("click");
    expect(chosen()).toBe("3");
    await know();
    expect(asksToCall()).toBe(false);
    expect(people()).toHaveLength(3);
    expect(chosen()).toBe("3");
    await know(OFFER);
    expect(chosen()).toBe("3");
    await know({});
    expect(asksToCall()).toBe(true);
  });

  /** A request this tab has sent, without an answer. */
  const sent = (agoMs: number) => {
    const visit = Date.now() + 3 * 86_400_000;
    const startsAt = new Date(visit).toISOString();
    const day = startsAt.slice(0, 10);
    const at = Date.now() - agoMs;
    sessionStorage.setItem(
      "shopbite-table-request",
      JSON.stringify({
        request: {
          attemptId: "attempt-attempt-attempt",
          people: 2,
          startsAt,
          roomId: null,
          name: "Erika Muster",
          phone: "0123 4567",
          note: null,
        },
        option: {
          day,
          startsAt,
          endsAt: new Date(visit + 7_200_000).toISOString(),
          room: { id: "room", name: "Gastraum" },
          table: { name: "1" },
        },
        wish: { people: 2, day, time: "19:00" },
        startedAt: at,
        sentAt: at,
      }),
    );
  };

  it("keeps a request without an answer, and its name", async () => {
    sent(5 * 60_000);
    await open();
    const name = () =>
      page
        .findAll("input")
        .some(
          (one) => (one.element as HTMLInputElement).value === "Erika Muster",
        );
    expect(name()).toBe(true);
    await know(OFFER);
    expect(name()).toBe(true);
  });

  it("says that an older request may have arrived", async () => {
    sent(31 * 60_000);
    await open();
    expect(page.find('[role="alert"]').text()).toContain("angekommen");
    expect(asksToCall()).toBe(true);
  });
});
