import { flushPromises } from "@vue/test-utils";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSSRApp, h, ref, type App } from "vue";
import { renderToString } from "vue/server-renderer";
import {
  noteServerMoment,
  SERVER_MOMENT_KEY,
  useTableClock,
} from "~/composables/useTableClock";
import { useTableRequest } from "~/composables/useTableRequest";
import Wish from "~/components/TableRequest/Wish.vue";
import { forgetShopTime, noteShopTime, readClocks } from "~/utils/shopClock";
import { addReservationMessages } from "../../i18n/runtime/reservation";

/**
 * The day in the form for a table on a device with a wrong clock (#727). The
 * page is rendered at the server's time and taken over at the device's; the
 * first live answer comes later. "Accepted": the guest chose the day, or a
 * time of it; the number of people says nothing about the day.
 *
 * | event                          | day preselected     | accepted by its time | chosen by hand |
 * | ------------------------------ | ------------------- | -------------------- | -------------- |
 * | time told, as reckoned         | stays               | stays                | stays          |
 * | time told or moved: another    | the first open day  | stays                | stays          |
 * | hours: an earlier day opens    | stays               | stays                | stays          |
 * | hours, holiday: the day closes | the next open day   | the next open day    | the same       |
 * | no answer; tab hidden, shown   | stays: counted on from the server's moment            |||
 * | the device slept 2 minutes     | stays               | stays                | stays          |
 * | it slept past midnight         | the next open day   | the next open day    | the same       |
 * | midnight, its last time passes | the next open day   | the next open day    | the same       |
 *
 * A sleep: the device's clock goes on, `performance.now()` stands still. Both
 * rows hold before and after the first answer.
 *
 * A later step and back changes none of the three; what happens meanwhile
 * counts as if the form had been there. A new visit starts with a day
 * preselected from the present moment: the shop's time, before an answer the
 * server's moment counted on, and the device's clock only when the server
 * rendered no page. A day that is not in the list any more is closed.
 */
const { state } = vi.hoisted(() => ({
  state: { schedule: null as unknown as { value: unknown } },
}));
mockNuxtImport("useShopConfig", () => () => ({
  config: ref({}),
  timeZone: ref("Europe/Berlin"),
}));
mockNuxtImport("useServiceSchedule", () => () => ({
  schedule: (state.schedule ??= ref(daily(11, 22))),
}));

const daily = (opens: number, closes: number, ...holidays: string[]) => ({
  timeZone: "Europe/Berlin",
  openingHours: {
    intervals: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
      weekday,
      interval: {
        opens: { minutes: opens * 60 },
        closes: { minutes: closes * 60 },
      },
    })),
  },
  holidays: holidays.map((day) => ({ firstDay: day, lastDay: day })),
});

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

/** The page as far as the day goes: the request, the clock, the first step. */
function form() {
  let request!: ReturnType<typeof useTableRequest>;
  const isThere = ref(true);
  const made = createSSRApp({
    setup() {
      request = useTableRequest(() => {});
      const { wish } = request;
      const { now } = useTableClock(request.preselectAgain);
      return () =>
        isThere.value
          ? h(Wish, {
              ...wish,
              now: now.value,
              largestGroup: 4,
              daysAhead: 14,
              loading: false,
              "onUpdate:people": (people: number) => (wish.people = people),
              "onUpdate:day": (day: string) => (wish.day = day),
              "onUpdate:time": (time: string) => (wish.time = time),
              onAcceptDay: request.acceptDay,
            })
          : h("p", "a later step");
    },
  });
  const { _context: shop } = useNuxtApp().vueApp;
  Object.assign(made._context.provides, shop.provides);
  Object.assign(made._context.components, shop.components);
  Object.assign(made.config.globalProperties, shop.config.globalProperties);
  return { made, isThere, wish: () => request.wish };
}
function mount(page: Element) {
  const { made, isThere, wish } = form();
  app = made;
  app.mount(page);
  const picker = (index: number) => page.querySelectorAll("select")[index]!;
  const choose = async (index: number, value: string) => {
    picker(index).value = value;
    picker(index).dispatchEvent(new Event("change"));
    await flushPromises();
  };
  return {
    get wish() {
      return wish();
    },
    /** The days as the guest reads them, the one selected first. */
    days: () => [
      picker(0).selectedOptions[0]?.text.trim(),
      ...[...picker(0).options].map(({ text }) => text.trim()),
    ],
    choose: (day: string) => choose(0, day),
    chooseTime: (time: string) => choose(1, time),
    goOn: async () => {
      isThere.value = false;
      await flushPromises();
    },
    goBack: async () => {
      isThere.value = true;
      await flushPromises();
    },
  };
}
type Form = ReturnType<typeof mount>;
/** What `plugins/server-moment.ts` puts into every page. */
const renderedAt = (moment: number) => {
  useState(SERVER_MOMENT_KEY).value = moment;
};
/** The server's page, taken over by a device whose clock is `wrong` off. */
async function open(wrong: number, moment = NOON) {
  useNuxtApp().isHydrating = true;
  vi.setSystemTime(NOON);
  renderedAt(moment);
  const page = document.createElement("div");
  page.innerHTML = await renderToString(form().made);
  vi.setSystemTime(NOON + wrong);
  noteServerMoment(moment);
  const shown = mount(page);
  await flushPromises();
  useNuxtApp().isHydrating = false;
  return shown;
}
async function pass(ms: number) {
  vi.advanceTimersByTime(ms);
  await flushPromises();
}
const screen = vi.spyOn(document, "visibilityState", "get");
async function show(tab: "hidden" | "visible") {
  screen.mockReturnValue(tab);
  document.dispatchEvent(new Event("visibilitychange"));
  await flushPromises();
}
/** The device's clock goes on, the steady one stands still. */
async function sleep(ms: number) {
  await show("hidden");
  vi.setSystemTime(Date.now() + ms);
  await show("visible");
}
async function hours(schedule: unknown) {
  state.schedule.value = schedule;
  await flushPromises();
}
async function answer(at: number) {
  noteShopTime(new Date(at).toUTCString(), readClocks());
  await flushPromises();
}

beforeEach(() => {
  addReservationMessages();
  forgetShopTime();
  noteServerMoment(undefined);
  clearNuxtState();
  state.schedule = ref(daily(11, 22));
  screen.mockReturnValue("visible");
  warn.mockReset();
  error.mockReset();
  vi.useFakeTimers({
    toFake: ["Date", "performance", "setInterval", "clearInterval"],
  });
});
afterEach(() => {
  app?.unmount();
  vi.useRealTimers();
  forgetShopTime();
  noteServerMoment(undefined);
  clearNuxtState();
  useNuxtApp().isHydrating = false;
});

/** By hand: another day and back, as the same one again is no choice. */
async function chooseToday(page: Form) {
  await page.choose("2026-11-22");
  await page.choose("2026-11-19");
}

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
    await pass(24 * HOUR);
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

  it.each(CLOCKS)("is today before any answer: clock %s", async (_, off) => {
    const page = await open(off);
    const first = page.days();
    await show("hidden");
    await show("visible");
    expect(page.days()).toEqual(first);
    await pass(61_000);
    expect(page.days()).toEqual(first);
    // and it is over when it is over at the restaurant
    await pass(9 * HOUR);
    expect(page.wish.day).toBe("2026-11-20");
  });

  it.each(CLOCKS)(
    "is today on a visit from another page before any answer: clock %s",
    async (_, off) => {
      vi.setSystemTime(NOON + off);
      renderedAt(NOON);
      noteServerMoment(NOON);
      vi.advanceTimersByTime(5_000);
      const page = mount(document.createElement("div"));
      await flushPromises();
      expect(page.wish.day).toBe("2026-11-19");
      await answer(NOON + 5_000);
      expect(page.wish.day).toBe("2026-11-19");
    },
  );

  it("is put right after a later step, when nobody chose it", async () => {
    vi.setSystemTime(NOON + 24 * HOUR);
    const page = mount(document.createElement("div"));
    await flushPromises();
    expect(page.wish.day).toBe("2026-11-20");
    await page.goOn();
    await answer(NOON);
    await page.goBack();
    expect(page.wish).toMatchObject({ day: "2026-11-19", time: "19:00" });
  });

  it("is put right on a page that a cache kept since yesterday", async () => {
    const page = await open(0, NOON - 24 * HOUR);
    expect(page.wish.day).toBe("2026-11-18");
    await answer(NOON);
    expect(page.wish.day).toBe("2026-11-19");
  });

  describe("when today turns out to be open", () => {
    // the hours the server had kept say that today is over
    beforeEach(() => {
      state.schedule = ref(daily(8, 12));
    });

    it.each([
      ["untouched", async () => {}],
      ["accepted", (page: Form) => page.chooseTime("08:00")],
      ["chosen", (page: Form) => page.choose("2026-11-20")],
    ])("tomorrow stays: %s", async (_, touch) => {
      const page = await open(0);
      expect(page.wish.day).toBe("2026-11-20");
      await touch(page);
      const { time } = page.wish;
      await answer(NOON);
      await hours(daily(8, 22));
      expect(page.wish).toMatchObject({ day: "2026-11-20", time });
      await page.goOn();
      await page.goBack();
      await pass(2 * 60_000);
      expect(page.wish).toMatchObject({ day: "2026-11-20", time });
    });
  });

  it.each([
    ["untouched", async () => {}],
    ["accepted", (page: Form) => page.chooseTime("20:00")],
    ["chosen", chooseToday],
  ])("gives way to the next when it is a holiday: %s", async (_, touch) => {
    const page = await open(0);
    await touch(page);
    await answer(NOON);
    await hours(daily(11, 22, "2026-11-19"));
    expect(page.wish.day).toBe("2026-11-20");
  });

  it("stays when a time was chosen and the time is another one", async () => {
    vi.setSystemTime(NOON - 24 * HOUR);
    const page = mount(document.createElement("div"));
    await flushPromises();
    await page.choose("2026-11-20");
    await page.chooseTime("20:00");
    await page.goOn();
    await answer(NOON);
    await page.goBack();
    expect(page.wish).toMatchObject({ day: "2026-11-20", time: "20:00" });
  });

  describe("when the device slept", () => {
    const TOUCHES = [
      ["untouched", async () => {}],
      ["accepted", (page: Form) => page.chooseTime("20:00")],
      ["chosen", chooseToday],
    ] as const;
    const CELLS = (["before", "after"] as const).flatMap((when) =>
      TOUCHES.map(([name, touch]) => [when, name, touch] as const),
    );

    it.each(CELLS)(
      "stays for a short sleep %s the first answer, also at a later step: %s",
      async (when, _, touch) => {
        const page = await open(0);
        if (when === "after") await answer(NOON);
        await touch(page);
        const wished = { ...page.wish };
        await sleep(2 * 60_000);
        expect(page.wish).toEqual(wished);
        await page.goOn();
        await sleep(2 * 60_000);
        // what the free times were asked with: "back" leads to them
        expect(page.wish).toEqual(wished);
        await answer(NOON + 4 * 60_000);
        await pass(61_000);
        expect(page.wish).toEqual(wished);
        await page.goBack();
        expect(page.wish).toEqual(wished);
      },
    );

    it.each(CELLS)(
      "is the new day after a night %s the first answer: %s",
      async (when, _, touch) => {
        const page = await open(0);
        if (when === "after") await answer(NOON);
        await touch(page);
        await sleep(14 * HOUR);
        expect(page.wish.day).toBe("2026-11-20");
        await answer(NOON + 14 * HOUR);
        expect(page.wish.day).toBe("2026-11-20");
      },
    );

    it.each(["before", "after"])(
      "keeps a later day the guest chose, %s the first answer",
      async (when) => {
        const page = await open(0);
        if (when === "after") await answer(NOON);
        await page.choose("2026-11-22");
        await sleep(14 * HOUR);
        expect(page.wish.day).toBe("2026-11-22");
      },
    );

    it.each(CLOCKS)(
      "is the new day before any answer: clock %s",
      async (_, off) => {
        const page = await open(off);
        await sleep(14 * HOUR);
        expect(page.wish.day).toBe("2026-11-20");
      },
    );
  });

  it.each(CLOCKS)(
    "stays today when the clock is put right before any answer: clock %s",
    async (_, off) => {
      const page = await open(off);
      await sleep(-off);
      expect(page.wish.day).toBe("2026-11-19");
      expect(page.days()).toContain("Heute, 19. Nov.");
    },
  );
});
