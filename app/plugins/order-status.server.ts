import { isFeatureOn } from "../../server/utils/previewFeature";

/**
 * Tells the app that the order pages follow the state of the order (#647,
 * in preview) before they have read it: they then hold the room of the
 * order while it loads. Not set while the feature is off, so every page
 * and its payload are the same as before.
 */
export default defineNuxtPlugin(() => {
  if (isFeatureOn("orderStatus", useRuntimeConfig()))
    useState(ORDER_ROOM_KEY).value = true;
});
