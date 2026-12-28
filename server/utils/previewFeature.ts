/**
 * Features that wait for their acceptance on the demo: off in a shop until
 * it sets `shopBite.feature.<name>` (NUXT_SHOP_BITE_FEATURE_…), on in a
 * demo shop (`public.shopBite.feature.demoBanner`), where they are tried.
 * An accepted feature leaves this list; `never` while it is empty.
 *
 * - `laterToday`: the checkout offers every later opening of the same day,
 *   and an order for later is not "in the kitchen" yet (#653)
 * - `orderAgain`: one press on an earlier order in the account puts its
 *   dishes into the cart again (#674)
 *
 * The switches are private runtime config: the server decides and tells
 * the app with the data, so a page with the feature off is the same as
 * before the feature.
 */
export type PreviewFeature = "laterToday" | "orderAgain";

type PreviewConfig = Readonly<{
  shopBite?: { feature?: Partial<Record<PreviewFeature, boolean>> };
  public: { shopBite?: { feature?: { demoBanner?: boolean } } };
}>;

export function isFeatureOn(
  feature: PreviewFeature,
  config: PreviewConfig,
): boolean {
  return (
    config.shopBite?.feature?.[feature] === true ||
    config.public.shopBite?.feature?.demoBanner === true
  );
}
