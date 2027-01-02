import { ROOM_FOR_MESSAGES } from "../utils/tableMessages";

/** Where a guest sees a table, or comes from right before. */
const PAGES = /^(reservier|konto|anmelden)/;

/**
 * Whether the page of a table needs room for the offer of messages (#748):
 * for the pages of tables and for a visitor whose device keeps one. In no
 * other page, and in none while there are no messages.
 */
export default defineNuxtPlugin({
  name: "shopbite:table-messages",
  dependsOn: ["shopbite:kept-reservations"],
  async setup() {
    const ask = useRequestEvent()?.context.shopbiteTableMessages as
      (() => Promise<boolean>) | undefined;
    const isNeeded =
      PAGES.test(String(useRoute().name ?? "")) ||
      !!useState<unknown[] | undefined>("kept-reservations").value?.length;
    if (!isNeeded || !(await ask?.())) return;
    useState<true | undefined>(ROOM_FOR_MESSAGES).value = true;
  },
});
