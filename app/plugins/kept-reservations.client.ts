import type { KeptReservation } from "../../shared/domain";

/**
 * The reservations this device keeps (#714) on a page the server does not
 * render: from its `<meta>` (`server/plugins/kept-reservations.ts`), so that
 * nothing is asked for.
 */
export default defineNuxtPlugin({
  name: "shopbite:kept-reservations",
  setup({ payload }) {
    if (payload.serverRendered) return;
    const kept = document.querySelector<HTMLMetaElement>(
      'meta[name="shopbite-kept"]',
    );
    if (!kept) return;
    useState<KeptReservation[]>("kept-reservations").value = JSON.parse(
      kept.content,
    ) as KeptReservation[];
  },
});
