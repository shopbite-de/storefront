/** After the last visit its messages end (#748), on whatever page. */
export default defineNuxtPlugin({
  name: "shopbite:table-messages",
  setup: () => onNuxtReady(() => endPastMessages()),
});
