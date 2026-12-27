import { defineNuxtRouteMiddleware, navigateTo } from "#app";

/**
 * Up to 3.1.8 the search forms sent their term as `?search=` to the page they
 * stand on, when the browser sent them before the scripts ran (#659). Such an
 * address (a bookmark, a page still open) leads to the results, which read
 * `?q=`.
 */
export default defineNuxtRouteMiddleware((to) => {
  const { search, ...query } = to.query;
  const term = Array.isArray(search) ? search[0] : search;
  if (!term || query.q !== undefined) return;
  // the pages with a search form: the results and the menu sections
  if (to.name !== "suche" && to.name !== "all") return;

  return navigateTo(
    { name: "suche", query: { ...query, q: term } },
    { replace: true },
  );
});
