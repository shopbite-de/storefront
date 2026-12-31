import { keptReservations } from "../utils/keptReservations";
import { isFeatureOn } from "../utils/previewFeature";

/**
 * Tells the pages of a feature in preview, while the server renders them,
 * whether this shop has it on: with it off they are a 404 as before
 * (`app/utils/assertReservationsOn.ts`).
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook("request", (event) => {
    const hasReservations = isFeatureOn(
      "reservations",
      useRuntimeConfig(event),
    );
    event.context.shopbiteHasReservations = hasReservations;
    // for `app/plugins/kept-reservations.server.ts`; no backend is asked
    event.context.shopbiteKeptReservations = () =>
      hasReservations ? keptReservations(event) : [];
  });
});
