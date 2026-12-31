/** So long in view and it was seen. */
const SEEN_AFTER_MS = 1_000;

/**
 * Reservations that have ended (`ids`) are told once (#714): when `place`,
 * which shows them, was in view for a moment in a tab the guest looks at.
 * Not in a background or prerendered tab, and not on a page just passed.
 */
export function useTelling(
  place: Readonly<Ref<HTMLElement | null>>,
  ids: () => readonly string[],
) {
  const { tell } = useKeptReservations();
  let observer: IntersectionObserver | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let isInView = false;

  function check() {
    clearTimeout(timer);
    if (!isInView || document.visibilityState !== "visible" || !ids().length) {
      return;
    }
    timer = setTimeout(() => void tell(ids()), SEEN_AFTER_MS);
  }

  onMounted(() => {
    observer = new IntersectionObserver(
      (entries) => {
        isInView = entries.at(-1)!.isIntersecting;
        check();
      },
      { threshold: 0.5 },
    );
    if (place.value) observer.observe(place.value);
    document.addEventListener("visibilitychange", check);
  });
  watch(place, (now, before) => {
    if (before) observer?.unobserve(before);
    isInView = false;
    if (now) observer?.observe(now);
    check();
  });
  watch(() => ids().join(), check);
  onBeforeUnmount(() => {
    clearTimeout(timer);
    observer?.disconnect();
    document.removeEventListener("visibilitychange", check);
  });
}
