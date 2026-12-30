/**
 * The opening and time a guest chose in the checkout (#653), kept for this
 * tab only (sessionStorage): after a reload or a look at the menu an order
 * for the evening must not turn into one for now. Only what the guest chose:
 * an opening, with the time that was filled in for it or the one they typed,
 * never the preselection of a guest who chose nothing. The checkout drops it
 * once it is ordered or its opening is over; a typed time that is no longer
 * possible stays (#708). Browser only. The states are in
 * `test/nuxt/DeliveryTimeSelect.test.ts` (#692).
 */
const REMEMBERED_TIME_KEY = "shopbite-wished-time";

export type RememberedTime = Readonly<{
  /** `TodayOpening.key`: names the opening together with its day. */
  opening: number;
  /** `HH:MM` */
  time: string;
  /** The earliest time of the opening, filled in by the page: it goes on. */
  isFilledIn: boolean;
  /**
   * It was an order for a later day (#694): asked for again when that is not
   * possible any more, never left out without a word.
   */
  isLaterDay?: boolean;
}>;

export function rememberTime(chosen: RememberedTime): void {
  try {
    sessionStorage.setItem(REMEMBERED_TIME_KEY, JSON.stringify(chosen));
  } catch {
    // no storage (private mode, blocked): a reload starts anew
  }
}

export function rememberedTime(): RememberedTime | null {
  try {
    const { opening, time, isFilledIn, isLaterDay } = Object(
      JSON.parse(sessionStorage.getItem(REMEMBERED_TIME_KEY) ?? "null"),
    ) as Record<string, unknown>;
    return Number.isInteger(opening) &&
      typeof time === "string" &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(time)
      ? {
          opening: opening as number,
          time,
          // versions before #692 did not keep it: a time the guest may have typed
          // must not change without a word
          isFilledIn: isFilledIn === true,
          ...(isLaterDay === true && { isLaterDay }),
        }
      : null;
  } catch {
    return null;
  }
}

export function forgetTime(): void {
  try {
    sessionStorage.removeItem(REMEMBERED_TIME_KEY);
  } catch {
    // no storage: nothing was kept
  }
}
