import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  forgetShopTime,
  isShopTimeKnown,
  noteShopTime,
  readClocks,
  shopNow,
  shopTimeMoved,
} from "../../app/utils/shopClock";

/**
 * What time the page takes it to be in the shop (#682).
 *
 * | state                                  | the page goes by                   |
 * | -------------------------------------- | ---------------------------------- |
 * | no answer yet, or none with a time     | the device's clock, as before      |
 * | the device's clock is right            | the device's clock, as before      |
 * | slow or fast, by minutes or by hours   | the shop's time                    |
 * | the page stays open for hours          | the shop's time, by either clock   |
 * | the device slept (its clock went on)   | the shop's time                    |
 * | a wrong clock is put right             | the device's clock, at once        |
 * | a right clock is set back              | the shop's time, at once           |
 * | a right clock is set ahead             | the device's, until the next answer |
 * | the answer was long under way          | what was known before              |
 * | about a minute off, answers vary (#685) | the shop's time from the first     |
 * |                                        | answer that is a minute off, until |
 * |                                        | one says less than half a minute   |
 * | the next answer is up to a second or   | what was known before: the time    |
 * | so behind (`Date` has whole seconds)   | does not go back                   |
 *
 * Midnight, a closed shop and both ways to choose a time (with orders for
 * later today and without) build on it: `test/nuxt/CheckoutDeviceClock.test.ts`.
 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** The shop's time, the device's error, and the clock nobody can set. */
let real: number;
let error: number;
let steady: number;

const device = () => real + error;
/** Time goes on for everyone. */
function pass(ms: number) {
  real += ms;
  steady += ms;
  vi.setSystemTime(device());
}
/** The device sleeps: the steady clock may stand still. */
function sleep(ms: number) {
  real += ms;
  vi.setSystemTime(device());
}
function setDevice(to: number) {
  error = to;
  vi.setSystemTime(device());
}
/** An answer of the server; `there` and `back` are its ways. */
function answer({ there = 40, back = 40 } = {}) {
  const asked = readClocks();
  pass(there);
  const date = new Date(real).toUTCString();
  pass(back);
  noteShopTime(date, asked);
}
/** How far the page is off, in seconds. */
const off = () => Math.round((shopNow().getTime() - real) / 1000);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  real = Date.parse("2026-11-19T12:00:00+01:00");
  error = 0;
  steady = 5_000;
  vi.setSystemTime(device());
  vi.spyOn(performance, "now").mockImplementation(() => steady);
  forgetShopTime();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the shop's time on a device", () => {
  it("is the device's before an answer has told it, and without a time in it", () => {
    setDevice(-10 * MINUTE);
    expect(shopNow().getTime()).toBe(device());
    noteShopTime(null, readClocks());
    noteShopTime("soon", readClocks());
    expect(shopNow().getTime()).toBe(device());
  });

  it.each([0, 20_000, -20_000])(
    "stays the device's own while that is right (%i ms off)",
    (wrong) => {
      setDevice(wrong);
      const moved = shopTimeMoved.value;
      for (let index = 0; index < 5; index++) {
        answer({ there: index * 2_000 });
        expect(shopNow().getTime()).toBe(device());
        pass(3 * HOUR);
        sleep(8 * HOUR);
      }
      // nothing on the page is told to look again
      expect(shopTimeMoved.value).toBe(moved);
    },
  );

  describe.each([
    ["10 minutes slow", -10 * MINUTE],
    ["10 minutes fast", 10 * MINUTE],
    ["3 hours slow", -3 * HOUR],
    ["3 hours fast", 3 * HOUR],
    ["days slow", -50 * HOUR],
  ])("with a clock %s", (_, wrong) => {
    beforeEach(() => setDevice(wrong));

    it("is the server's, told once", () => {
      const moved = shopTimeMoved.value;
      answer();
      expect(Math.abs(off())).toBeLessThanOrEqual(1);
      expect(shopTimeMoved.value).toBe(moved + 1);
      pass(10_000);
      answer();
      expect(shopTimeMoved.value).toBe(moved + 1);
    });

    it("goes on for hours, past midnight and through a sleep", () => {
      answer();
      pass(13 * HOUR);
      expect(Math.abs(off())).toBeLessThanOrEqual(1);
      sleep(7 * HOUR);
      expect(Math.abs(off())).toBeLessThanOrEqual(1);
    });

    it("is right at once when the clock is put right", () => {
      answer();
      pass(HOUR);
      setDevice(0);
      expect(off()).toBe(0);
      pass(HOUR);
      expect(off()).toBe(0);
    });

    it("takes half of the way of a slow answer into account", () => {
      answer({ there: 12_000, back: 12_000 });
      expect(Math.abs(off())).toBeLessThanOrEqual(1);
    });

    it("learns nothing from an answer that was under way through a sleep", () => {
      const asked = readClocks();
      const date = new Date(real).toUTCString();
      sleep(HOUR);
      noteShopTime(date, asked);
      expect(shopNow().getTime()).toBe(device());
      answer();
      const later = readClocks();
      sleep(HOUR);
      noteShopTime(date, later);
      expect(Math.abs(off())).toBeLessThanOrEqual(1);
    });
  });

  it("takes a sleep about as long as the clock is slow for a sleep", () => {
    setDevice(-10 * MINUTE);
    answer();
    sleep(10 * MINUTE + 20_000);
    expect(Math.abs(off())).toBeLessThanOrEqual(1);
  });

  it("stays right when a right clock is set back", () => {
    answer();
    pass(MINUTE);
    setDevice(-2 * HOUR);
    expect(Math.abs(off())).toBeLessThanOrEqual(1);
  });

  it("is right again with the next answer when a right clock is set ahead", () => {
    answer();
    pass(MINUTE);
    setDevice(2 * HOUR);
    expect(off()).toBe(7200);
    answer();
    expect(Math.abs(off())).toBeLessThanOrEqual(1);
  });

  // the same clock looks a second more or less off with each answer
  describe.each([
    ["a minute slow", -MINUTE],
    ["a minute fast", MINUTE],
  ])("with a clock %s (#685)", (_, wrong) => {
    const slowThere = () => answer({ there: 2_000, back: 0 });
    const slowBack = () => answer({ there: 0, back: 2_000 });
    const isDevice = () => shopNow().getTime() === device();

    it("does not change between two times", () => {
      setDevice(wrong);
      const moved = shopTimeMoved.value;
      const sources: boolean[] = [isDevice()];
      for (let index = 0; index < 12; index++) {
        if (index % 2) slowBack();
        else slowThere();
        sources.push(isDevice());
        pass(8_000);
        sources.push(isDevice());
      }
      const changes = sources.filter(
        (one, at) => at && one !== sources[at - 1],
      );
      expect(changes).toEqual([false]);
      expect(shopTimeMoved.value).toBe(moved + 1);
    });

    it("goes by the device again once that is right to half a minute", () => {
      setDevice(wrong);
      slowThere();
      slowBack();
      slowThere();
      setDevice(wrong * 0.7);
      answer();
      expect(isDevice()).toBe(false);
      setDevice(wrong * 0.3);
      answer();
      expect(isDevice()).toBe(true);
      // and stays there up to the minute
      setDevice(wrong * 0.7);
      answer();
      expect(isDevice()).toBe(true);
    });
  });

  it("does not go back by the part of a second that a Date leaves out", () => {
    setDevice(-10 * MINUTE);
    answer();
    for (let index = 0; index < 20; index++) {
      pass(15_270);
      const before = shopNow().getTime();
      noteShopTime(new Date(real).toUTCString(), readClocks());
      expect(shopNow().getTime()).toBeGreaterThanOrEqual(before);
      expect(Math.abs(off())).toBeLessThanOrEqual(1);
    }
    // and a clock put right is still told from one that slept
    setDevice(0);
    expect(shopNow().getTime()).toBe(device());
  });

  it("learns nothing when the clock is set while an answer is under way", () => {
    const asked = readClocks();
    setDevice(-HOUR);
    noteShopTime(new Date(real).toUTCString(), asked);
    expect(shopNow().getTime()).toBe(device());
  });

  it("is known from the first answer with a time, right clock or not", () => {
    expect(isShopTimeKnown.value).toBe(false);
    noteShopTime(null, readClocks());
    expect(isShopTimeKnown.value).toBe(false);
    answer();
    expect(isShopTimeKnown.value).toBe(true);
  });
});
