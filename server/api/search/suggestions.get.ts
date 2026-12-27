import type { Dish, MenuListing } from "../../../shared/domain";
import { bypassOutageBreaker } from "../../utils/outageBreaker";

/**
 * What the results page suggests when a search has found nothing: the
 * dishes of the section `public.shopBite.searchFallbackCategoryId` (Dish[],
 * none without one), from the cached listing of that section.
 *
 * Suggestions are optional, so they never cost the shop anything (#659):
 * one attempt with the backend's usual deadline, and one without an answer
 * does not open the outage breaker, which would fail healthy requests.
 * Requests that come in the meantime wait for the same attempt, and an
 * answer nobody waits for any more is in the cache for the next guest.
 */
export default defineEventHandler(async (): Promise<readonly Dish[]> => {
  const { searchFallbackCategoryId } = useRuntimeConfig().public.shopBite;
  if (!searchFallbackCategoryId) return [];
  try {
    const { dishes } = await bypassOutageBreaker(() =>
      $fetch<MenuListing>(`/api/listing/${searchFallbackCategoryId}`, {
        retry: 0,
      }),
    );
    // a section may list by a rule (a product group) that extras match too
    return dishes.filter((dish) => dish.sectionIds.length > 0);
  } catch (error) {
    // the listing's route has logged it
    throw createError({
      statusCode: (error as { statusCode?: number }).statusCode ?? 503,
    });
  }
});
