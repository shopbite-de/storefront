import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  forgetShopTime,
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

  it("learns nothing when the clock is set while an answer is under way", () => {
    const asked = readClocks();
    setDevice(-HOUR);
    noteShopTime(new Date(real).toUTCString(), asked);
    expect(shopNow().getTime()).toBe(device());
  });
});
