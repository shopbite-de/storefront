import type { KeptReservation } from "../../shared/domain";

/**
 * The reservations this device keeps (#714), rendered with the page: from
 * the request's cookies alone, no backend is asked, and nothing is added to
 * the page of a visitor without one. The event is the one of this render, not
 * of the visitor's request: a page the shop caches is rendered without
 * cookies (`server/plugins/kept-reservations.ts`).
 */
export default defineNuxtPlugin({
  name: "shopbite:kept-reservations",
  setup() {
    const event = useRequestEvent();
    if (!event) return;
    const read = event.context.shopbiteKeptReservations as
      ((of: typeof event) => KeptReservation[]) | undefined;
    const kept = read?.(event);
    if (kept?.length) {
      useState<KeptReservation[]>("kept-reservations").value = kept;
    }
  },
});
