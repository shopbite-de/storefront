/**
 * When the server rendered the page. The form for a table (`useTableClock`)
 * counts on from it until a live answer tells the shop's time, also when the
 * guest goes there from another page.
 */
export default defineNuxtPlugin(() => {
  const moment = useState<number | undefined>(SERVER_MOMENT_KEY, () =>
    import.meta.server ? Date.now() : undefined,
  );
  if (import.meta.client) noteServerMoment(moment.value);
});
