import { isFeatureOn } from "../utils/previewFeature";

/**
 * Tells the pages of a feature in preview, while the server renders them,
 * whether this shop has it on: with it off they are a 404 as before
 * (`app/utils/assertReservationsOn.ts`).
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook("request", (event) => {
    event.context.shopbiteHasReservations = isFeatureOn(
      "reservations",
      useRuntimeConfig(event),
    );
  });
});
