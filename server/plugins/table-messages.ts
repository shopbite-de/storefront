import { isFeatureOn } from "../utils/previewFeature";
import { tableMessageOffer } from "../utils/tableMessages";

/**
 * Tells a page that shows a table whether its ticket needs room for messages
 * (#748) and for a calendar (#747; `app/plugins/table-messages.server.ts`), so
 * that nothing moves when the first answer brings them. No page gets the key.
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook("request", (event) => {
    event.context.shopbiteTableMessages = async () =>
      !!(await tableMessageOffer(event));
    event.context.shopbiteCalendarEntry = () =>
      isFeatureOn("calendarEntry", useRuntimeConfig(event));
  });
});
