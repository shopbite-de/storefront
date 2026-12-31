import { flushPromises } from "@vue/test-utils";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSSRApp, h, reactive, ref, type App } from "vue";
import { renderToString } from "vue/server-renderer";
import Wish from "~/components/TableRequest/Wish.vue";
import { forgetShopTime, noteShopTime, readClocks } from "~/utils/shopClock";
import { addReservationMessages } from "../../i18n/runtime/reservation";

/**
 * The day in the form for a table on a device with a wrong clock (#727). The
 * page is rendered at the server's time and taken over at the device's; the
 * first live answer comes later.
 */
const { schedule } = vi.hoisted(() => ({
  schedule: {
    timeZone: "Europe/Berlin",
    openingHours: {
      intervals: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        interval: { opens: { minutes: 660 }, closes: { minutes: 1320 } },
      })),
    },
    holidays: [],
  },
}));
mockNuxtImport("useShopConfig", () => () => ({
  config: ref({}),
  timeZone: ref("Europe/Berlin"),
}));
mockNuxtImport("useServiceSchedule", () => () => ({ schedule: ref(schedule) }));

const HOUR = 3_600_000;
// 13:00 in Berlin
const NOON = Date.parse("2026-11-19T12:00:00Z");
const CLOCKS = [
  ["right", 0],
  ["12 hours fast", 12 * HOUR],
  ["24 hours fast", 24 * HOUR],
  ["12 hours slow", -12 * HOUR],
  ["24 hours slow", -24 * HOUR],
  ["400 days fast", 9600 * HOUR],
  ["400 days slow", -9600 * HOUR],
] as const;

let app: App | undefined;
const warn = vi.spyOn(console, "warn");
const error = vi.spyOn(console, "error");

function form() {
  const wish = reactive({ people: 2, day: "", time: "" });
  const made = createSSRApp({
    render: () =>
      h(Wish, {
        ...wish,
        largestGroup: 4,
        daysAhead: 14,
        loading: false,
        "onUpdate:people": (people: number) => (wish.people = people),
        "onUpdate:day": (day: string) => (wish.day = day),
        "onUpdate:time": (time: string) => (wish.time = time),
      }),
  });
  const { _context: shop } = useNuxtApp().vueApp;
  Object.assign(made._context.provides, shop.provides);
  Object.assign(made._context.components, shop.components);
  Object.assign(made.config.globalProperties, shop.config.globalProperties);
  return { made, wish };
}
function mount(page: Element) {
  const { made, wish } = form();
  app = made;
  app.mount(page);
  const picker = page.querySelector("select")!;
  return {
    wish,
    /** The days as the guest reads them, the one selected first. */
    days: () => [
      picker.selectedOptions[0]?.text.trim(),
      ...[...picker.options].map(({ text }) => text.trim()),
    ],
    choose: async (day: string) => {
      picker.value = day;
      picker.dispatchEvent(new Event("change"));
      await flushPromises();
    },
  };
}
/** The server's page, taken over by a device whose clock is `wrong` off. */
async function open(wrong: number) {
  useNuxtApp().isHydrating = true;
  vi.setSystemTime(NOON);
  const page = document.createElement("div");
  page.innerHTML = await renderToString(form().made);
  vi.setSystemTime(NOON + wrong);
  const shown = mount(page);
  await flushPromises();
  useNuxtApp().isHydrating = false;
  return shown;
}
async function answer(at: number) {
  noteShopTime(new Date(at).toUTCString(), readClocks());
  await flushPromises();
}

beforeEach(() => {
  addReservationMessages();
  forgetShopTime();
  clearNuxtState();
  warn.mockReset();
  error.mockReset();
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
});
afterEach(() => {
  app?.unmount();
  vi.useRealTimers();
  forgetShopTime();
  clearNuxtState();
  useNuxtApp().isHydrating = false;
});

describe("the day in the form for a table", () => {
  it.each(CLOCKS)(
    "is today, in a list that stays: clock %s",
    async (_, off) => {
      const page = await open(off);
      const first = page.days();
      expect(page.wish.day).toBe("2026-11-19");
      expect(first[0]).toBe("Heute, 19. Nov.");
      expect(first).toHaveLength(16);
      await answer(NOON);
      expect(page.days()).toEqual(first);
      vi.advanceTimersByTime(2 * 60_000);
      await flushPromises();
      expect(page.days()).toEqual(first);
      expect(page.wish.day).toBe("2026-11-19");
      expect(
        [...warn.mock.calls, ...error.mock.calls].filter(([said]) =>
          /hydration/i.test(String(said)),
        ),
      ).toEqual([]);
    },
  );

  it.each(CLOCKS)("stays the one the guest chose: clock %s", async (_, off) => {
    const page = await open(off);
    await page.choose("2026-11-21");
    await answer(NOON);
    vi.advanceTimersByTime(2 * 60_000);
    await flushPromises();
    expect(page.wish.day).toBe("2026-11-21");
  });

  it("starts from the present moment on a later visit", async () => {
    await open(0);
    app!.unmount();
    vi.setSystemTime(NOON + 24 * HOUR);
    const later = mount(document.createElement("div"));
    await flushPromises();
    expect(later.wish.day).toBe("2026-11-20");
    expect(later.days()[0]).toBe("Heute, 20. Nov.");
  });

  it.each(CLOCKS)(
    "is put right when the page is opened before the first answer: clock %s",
    async (_, off) => {
      vi.setSystemTime(NOON + off);
      const page = mount(document.createElement("div"));
      await answer(NOON);
      // not the picker's own selection: happy-dom keeps a stale one when
      // options are put in before it (device-clock.feature has the browser's)
      expect(page.wish.day).toBe("2026-11-19");
      expect(page.days()[1]).toBe("Heute, 19. Nov.");
    },
  );

  it("moves on when today is over, but a chosen one never moves back", async () => {
    const page = await open(0);
    await answer(NOON);
    vi.advanceTimersByTime(9 * HOUR);
    await flushPromises();
    expect(page.wish.day).toBe("2026-11-20");
    await page.choose("2026-11-22");
    vi.advanceTimersByTime(2 * 60_000);
    await flushPromises();
    expect(page.wish.day).toBe("2026-11-22");
  });
});
