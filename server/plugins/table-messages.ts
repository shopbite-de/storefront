import { tableMessageOffer } from "../utils/tableMessages";

/**
 * Tells a page that shows a table whether its card needs room for the offer of
 * messages (#748; `app/plugins/table-messages.server.ts`), so that nothing
 * moves when the first answer brings it. No page gets the key.
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook("request", (event) => {
    event.context.shopbiteTableMessages = async () =>
      !!(await tableMessageOffer(event));
  });
});
