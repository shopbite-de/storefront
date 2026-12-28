import { useDocumentVisibility, useIntervalFn } from "@vueuse/core";

/**
 * Looks at the shop's clock (`shopNow`) again and again for what a page
 * shows: every `everyMs`, when the guest comes back to the page (its timers
 * stood still meanwhile), and at once when an answer moves the shop's time,
 * before anything is worked out from the data of that answer.
 */
export function followShopClock(look: () => void, everyMs: number): void {
  useIntervalFn(look, everyMs);
  watch(shopTimeMoved, look, { flush: "sync" });
  watch(useDocumentVisibility(), (state) => {
    if (state === "visible") look();
  });
}
