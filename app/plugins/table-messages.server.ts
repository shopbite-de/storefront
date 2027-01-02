import { ROOM_FOR_CALENDAR, ROOM_FOR_MESSAGES } from "../utils/tableMessages";

/** Where a guest sees a table, or comes from right before. */
const PAGES = /^(reservier|konto|anmelden)/;

/**
 * Whether the page of a table needs room for the offer of messages (#748)
 * and for a calendar (#747): for the pages of tables and for a visitor whose device keeps one. In no
 * other page, and in none while the shop has neither.
 */
export default defineNuxtPlugin({
  name: "shopbite:table-messages",
  dependsOn: ["shopbite:kept-reservations"],
  async setup() {
    const { shopbiteTableMessages, shopbiteCalendarEntry } = (useRequestEvent()
      ?.context ?? {}) as {
      shopbiteTableMessages?: () => Promise<boolean>;
      shopbiteCalendarEntry?: () => boolean;
    };
    const isNeeded =
      PAGES.test(String(useRoute().name ?? "")) ||
      !!useState<unknown[] | undefined>("kept-reservations").value?.length;
    if (!isNeeded) return;
    const room = (key: string) => {
      useState<true | undefined>(key).value = true;
    };
    if (shopbiteCalendarEntry?.()) room(ROOM_FOR_CALENDAR);
    if (await shopbiteTableMessages?.()) room(ROOM_FOR_MESSAGES);
  },
});
