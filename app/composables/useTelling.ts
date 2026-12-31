import type { ObjectDirective } from "vue";

/** So long in view and it was seen. */
const SEEN_AFTER_MS = 1_000;

/**
 * `v-telling="id"` on what shows a reservation that has ended (#714; without
 * an id nothing is told): the guest is told once, when it was in view for a
 * moment in a tab the guest looks at. Not in a background or prerendered tab,
 * and not on a page just passed. Another page tries again what got no answer.
 */
export function useTelling(): ObjectDirective<HTMLElement, string | undefined> {
  const { tell } = useKeptReservations();
  const route = useRoute();
  const ids = new Map<Element, string>();
  const inView = new Set<Element>();
  let observer: IntersectionObserver | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function check() {
    clearTimeout(timer);
    const seen = [...inView].flatMap((element) => ids.get(element) ?? []);
    if (!seen.length || document.visibilityState !== "visible") return;
    timer = setTimeout(() => void tell(seen), SEEN_AFTER_MS);
  }
  function show(element: HTMLElement, id: string | undefined) {
    if (ids.get(element) === id) return;
    if (id) ids.set(element, id);
    else ids.delete(element);
    check();
  }

  onMounted(() => document.addEventListener("visibilitychange", check));
  watch(() => route.path, check);
  onBeforeUnmount(() => {
    clearTimeout(timer);
    observer?.disconnect();
    document.removeEventListener("visibilitychange", check);
  });
  return {
    mounted(element, { value }) {
      observer ??= new IntersectionObserver(
        (entries) => {
          for (const { target, isIntersecting } of entries) {
            if (isIntersecting) inView.add(target);
            else inView.delete(target);
          }
          check();
        },
        { threshold: 0.5 },
      );
      show(element, value);
      observer.observe(element);
    },
    updated: (element, { value }) => show(element, value),
    beforeUnmount(element) {
      observer?.unobserve(element);
      inView.delete(element);
      show(element, undefined);
    },
  };
}
