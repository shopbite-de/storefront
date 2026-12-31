import type { KeptReservation } from "../../shared/domain";

/**
 * The reservations this device keeps (#714), rendered with the page: from
 * the request's cookies alone, no backend is asked, and nothing is added to
 * the page of a visitor without one.
 */
export default defineNuxtPlugin({
  name: "shopbite:kept-reservations",
  setup() {
    const { context } = useRequestEvent() ?? {};
    const read = context?.shopbiteKeptReservations as
      (() => KeptReservation[]) | undefined;
    const kept = read?.();
    if (kept?.length) {
      useState<KeptReservation[]>("kept-reservations").value = kept;
    }
  },
});
