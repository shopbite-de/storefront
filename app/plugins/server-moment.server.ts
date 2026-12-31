/**
 * When the server rendered the page. The form for a table (`useTableClock`)
 * counts on from it until a live answer tells the shop's time, also when the
 * guest goes there from another page.
 */
export default defineNuxtPlugin(() => {
  useState(SERVER_MOMENT_KEY, () => Date.now());
});
