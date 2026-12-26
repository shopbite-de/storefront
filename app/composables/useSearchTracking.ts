import type { Ref } from "vue";
import type { Dish } from "../../shared/domain";

/**
 * Reports a site search to Matomo once its answer is there, once per search
 * term: a term that is still loading or whose load failed found nothing yet.
 *
 * Runs immediately on the client so a page loaded directly (results already
 * in the SSR payload, so nothing changes any more) is tracked too (#296).
 * Sorting changes re-fetch the same term and are not reported again.
 */
export function useSearchTracking(
  query: Ref<string>,
  dishes: Ref<readonly Dish[]>,
  isAnswered: Ref<boolean>,
) {
  const { trackSearch } = useTrackEvent();
  let lastTrackedTerm: string | null = null;

  watch(
    [query, isAnswered],
    ([term, answered]) => {
      if (!term || !answered || term === lastTrackedTerm) return;
      lastTrackedTerm = term;
      trackSearch(
        term,
        dishes.value.map((dish) => dish.number),
      );
    },
    { immediate: import.meta.client },
  );
}
