import { flushPromises } from "@vue/test-utils";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSSRApp, h, ref, type App } from "vue";
import { renderToString } from "vue/server-renderer";
import Footer from "~/components/Footer.vue";
import { forgetShopTime, noteShopTime, readClocks } from "~/utils/shopClock";

/**
 * The year in the footer around New Year (#724): the restaurant's, taken over
 * from the server's page as it is, whatever year the device believes in. The
 * page is rendered at the server's time and hydrated at the device's.
 */
mockNuxtImport("useNavigation", () => () => ({ footerMenu: ref([]) }));
mockNuxtImport("useOpeningHours", () => () => ({
  openingHours: ref(null),
  refresh: vi.fn().mockResolvedValue(undefined),
}));
mockNuxtImport("useShopConfig", () => () => ({
  timeZone: ref("Europe/Berlin"),
}));

const HOUR = 3_600_000;
// 00:30 on 1 January in Berlin, still the old year in UTC
const NEW_YEAR = "2026-12-31T23:30:00Z";
const OLD_YEAR = "2026-12-31T22:30:00Z";

let app: App | undefined;
const warn = vi.spyOn(console, "warn");
const error = vi.spyOn(console, "error");

function footer(): App {
  const made = createSSRApp({ render: () => h(Footer) });
  const { _context: shop } = useNuxtApp().vueApp;
  Object.assign(made._context.provides, shop.provides);
  Object.assign(made._context.components, shop.components);
  Object.assign(made.config.globalProperties, shop.config.globalProperties);
  return made;
}
const yearIn = (html: string) => /©\s*(\d{4})/.exec(html)?.[1];

/** The server's page, taken over by a device whose clock is `wrong` off. */
async function open(at: string, wrong: number) {
  vi.setSystemTime(Date.parse(at));
  const page = document.createElement("div");
  page.innerHTML = await renderToString(footer());
  const sent = yearIn(page.innerHTML);
  vi.setSystemTime(Date.parse(at) + wrong);
  app = footer();
  app.mount(page);
  await flushPromises();
  return { sent, year: () => yearIn(page.innerHTML) };
}
/** A live answer of the server. */
async function answer(at: string) {
  noteShopTime(new Date(at).toUTCString(), readClocks());
  await flushPromises();
}
const mismatches = () =>
  [...warn.mock.calls, ...error.mock.calls].filter(([said]) =>
    /hydration/i.test(String(said)),
  );

beforeEach(() => {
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
});

describe("the year in the footer", () => {
  it.each([
    ["old year, right device", OLD_YEAR, 0, "2026"],
    ["old year, device in the new one", OLD_YEAR, 12 * HOUR, "2026"],
    ["new year, right device", NEW_YEAR, 0, "2027"],
    ["new year, device in the old one", NEW_YEAR, -12 * HOUR, "2027"],
  ])("is the restaurant's: %s", async (_, at, wrong, year) => {
    const page = await open(at, wrong);
    expect(page.sent).toBe(year);
    expect(page.year()).toBe(year);
    expect(mismatches()).toEqual([]);

    await answer(at);
    expect(page.year()).toBe(year);
    vi.advanceTimersByTime(2 * 60_000);
    await flushPromises();
    expect(page.year()).toBe(year);
  });

  it("changes at the restaurant's midnight on an open page", async () => {
    const page = await open("2026-12-31T22:59:30Z", 0);
    await answer("2026-12-31T22:59:30Z");
    expect(page.year()).toBe("2026");
    vi.advanceTimersByTime(60_000);
    await flushPromises();
    expect(page.year()).toBe("2027");
  });

  it("is put right by the first answer where no server rendered it", async () => {
    vi.setSystemTime(Date.parse(OLD_YEAR) + 12 * HOUR);
    const page = document.createElement("div");
    app = footer();
    app.mount(page);
    await answer(OLD_YEAR);
    expect(yearIn(page.innerHTML)).toBe("2026");
  });
});
