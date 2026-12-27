import { versionedKey } from "../../utils/cacheKeys";
import { askListing } from "../../utils/catalogData";

/**
 * One page of the dishes of a menu section (MenuListing): `order` (a key
 * of `listingSortings`), `filters` (option ids, `|`-separated), `p`,
 * `onMenu=1` (only what is on the menu, for the suggestions of the search).
 * Validated before they become the key (400 otherwise).
 */
export default defineCachedEventHandler(
  async (event) => {
    const sectionId = idParam(getRouterParam(event, "sectionId"), "sectionId");
    const params = listingParams(getQuery(event) as Record<string, unknown>);
    return askListing(event, (catalog) =>
      catalog.listDishes(sectionId, toListingQuery(params)),
    );
  },
  {
    maxAge: useRuntimeConfig().public.shopBite.cacheTtl.listing,
    name: "listing",
    getKey: (event) => {
      const sectionId = idParam(
        getRouterParam(event, "sectionId"),
        "sectionId",
      );
      const { order, filters, p, onMenu } = listingParams(
        getQuery(event) as Record<string, unknown>,
      );
      return versionedKey(
        [
          sectionId,
          order ?? "",
          filters ?? "",
          p ?? 1,
          ...(onMenu ? ["onmenu"] : []),
        ].join("|"),
      );
    },
  },
);
