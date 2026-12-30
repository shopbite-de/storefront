// A guest's name and number, kept for a table request without an answer
// (#714), go after half an hour on every page, not only on the form. The rest
// is loaded only in a tab that has one.
export default defineNuxtPlugin({
  name: "shopbite:table-attempt",
  setup() {
    try {
      if (!sessionStorage.getItem(TABLE_ATTEMPT_KEY)) return;
    } catch {
      return; // no storage, so nothing is kept
    }
    onNuxtReady(async () => {
      const { followTableAttempt } =
        await import("~/utils/tableRequestAttempt");
      followTableAttempt();
    });
  },
});
