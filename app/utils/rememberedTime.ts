/**
 * The opening and time a guest chose in the checkout (#653), kept for this
 * tab only (sessionStorage): after a reload or a look at the menu an order
 * for the evening must not turn into one for now. Only the guest's own
 * choice, never the preselected time. The checkout drops it once it is
 * ordered or no longer possible. Browser only.
 */
const REMEMBERED_TIME_KEY = "shopbite-wished-time";

export type RememberedTime = Readonly<{
  /** `TodayOpening.key`: names the opening together with its day. */
  opening: number;
  /** `HH:MM` */
  time: string;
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
    const { opening, time } = Object(
      JSON.parse(sessionStorage.getItem(REMEMBERED_TIME_KEY) ?? "null"),
    ) as Record<string, unknown>;
    return Number.isInteger(opening) &&
      typeof time === "string" &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(time)
      ? { opening: opening as number, time }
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
