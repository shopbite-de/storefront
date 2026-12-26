/**
 * Features that wait for their acceptance on the demo: off in a shop until
 * it sets `shopBite.feature.<name>` (NUXT_SHOP_BITE_FEATURE_…), on in a
 * demo shop (`public.shopBite.feature.demoBanner`), where they are tried.
 * An accepted feature leaves this list; `never` while it is empty.
 *
 * - `orderStatus`: the confirmation and the order page follow the state of
 *   the order (#647)
 *
 * The switches are private runtime config: the server decides and tells
 * the app with the data, so a page with the feature off is the same as
 * before the feature.
 */
export type PreviewFeature = "orderStatus";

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
