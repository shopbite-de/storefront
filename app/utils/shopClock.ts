import { shallowRef } from "vue";

/**
 * What time it is in the shop (#682), for everything that depends on the
 * moment: the opening state and the wished time. Not simply the device's
 * clock, which may be wrong: the server refuses a time that only this device
 * believes in. The time comes with the live answers the page asks for anyway
 * (`loadShopData`, their HTTP `Date`), so it is known whenever live hours are,
 * and the order button has just read it; on the pages of an order also with
 * the order itself (`useOrder`, `useOrderStatus`).
 *
 * A device clock that agrees with it to the minute stays the source. The
 * states are in `test/unit/shopClock.spec.ts`. Browser only; the server's own
 * clock is right.
 */
const AGREES_MS = 60_000;
/**
 * A clock found wrong is the source again only this close: one about a minute
 * off would change sides with each answer (#685).
 */
const AGREES_AGAIN_MS = 30_000;
/**
 * `Date` leaves out the parts of a second, so two answers differ by up to
 * one: that does not turn the time back.
 */
const SAME_TIME_MS = 1_500;
/**
 * A clock put right by itself is right to the second. Closer than above, or
 * the sleep of a device just as long as its clock is slow would look the same.
 */
const PUT_RIGHT_MS = 3_000;
/**
 * An answer under way for longer says too little about now. It also means
 * that the device slept meanwhile, or that its clock was set.
 */
const LONGEST_TRIP_MS = 30_000;

/** The device's clock, and one that nobody can set. */
export type Clocks = Readonly<{ device: number; steady: number }>;

export const readClocks = (): Clocks => ({
  device: Date.now(),
  steady: performance.now(),
});

/** The last time the server told, and the clocks at that moment. */
let told: (Clocks & { time: number }) | undefined;
/** The device's clock was too far off when the last answer came. */
let isDeviceWrong = false;

/** Goes up when an answer moves the shop's time: what is shown follows. */
export const shopTimeMoved = shallowRef(0);

/** An answer has told the time: `shopNow()` is more than the device's word. */
export const isShopTimeKnown = shallowRef(false);

const agree = (one: number, other: number, within = AGREES_MS) =>
  Math.abs(one - other) < within;

function reckon(from = told, wasDeviceWrong = isDeviceWrong): number {
  const { device, steady } = readClocks();
  if (!from) return device;
  const onSteady = from.time + steady - from.steady;
  const onDevice = from.time + device - from.device;
  // When they no longer go together: with the device's ahead, it slept (the
  // steady clock may stand still then) or was put right; behind, it was set.
  const time = Math.max(onSteady, onDevice);
  const isPutRight = agree(onSteady, device, PUT_RIGHT_MS);
  const within = wasDeviceWrong ? AGREES_AGAIN_MS : AGREES_MS;
  return isPutRight || agree(time, device, within) ? device : time;
}

/**
 * Counts on from a time known now, by the same rules as from an answer's
 * (#727). `shopNow()` knows nothing of it.
 */
export function countOnFrom(time: number): () => number {
  const from = { ...readClocks(), time };
  const isWrong = !agree(time, from.device);
  return () => reckon(from, isWrong);
}

/** The time in the shop. A computed that reads it follows `shopTimeMoved`. */
export function shopNow(): Date {
  void shopTimeMoved.value;
  return new Date(reckon());
}

/** Takes the time from an answer's `Date`; `asked` is when it was asked for. */
export function noteShopTime(date: string | null, asked: Clocks): void {
  if (import.meta.server) return;
  const time = Date.parse(date ?? "");
  if (Number.isNaN(time)) return;
  const heard = readClocks();
  const trip = heard.device - asked.device;
  if (trip < 0 || Math.max(trip, heard.steady - asked.steady) > LONGEST_TRIP_MS)
    return;
  const before = reckon();
  const answered = time + trip / 2;
  const isSame = isDeviceWrong && agree(before, answered, SAME_TIME_MS);
  told = { ...heard, time: isSame ? before : answered };
  const within = isDeviceWrong ? AGREES_AGAIN_MS : AGREES_MS;
  isDeviceWrong = !agree(told.time, heard.device, within);
  if (!agree(before, reckon())) shopTimeMoved.value++;
  // last: whoever watches both can tell the first answer from a later one
  isShopTimeKnown.value = true;
}

/**
 * The hooks of a `$fetch` whose answer tells the shop's time. `isAnswer`: the
 * data are the server's, not those of a hotspot's login page. Never for an
 * answer that a cache may have kept.
 */
export function tellsShopTime(
  isAnswer: (data: unknown) => boolean = () => true,
) {
  let asked = readClocks();
  return {
    // again for each attempt
    onRequest: () => {
      asked = readClocks();
    },
    onResponse: ({
      response,
    }: {
      response: Response & { _data?: unknown };
    }) => {
      if (response.ok && isAnswer(response._data))
        noteShopTime(response.headers.get("date"), asked);
    },
  };
}

/** Back to the device's clock alone (tests). */
export function forgetShopTime(): void {
  told = undefined;
  isDeviceWrong = false;
  isShopTimeKnown.value = false;
}
