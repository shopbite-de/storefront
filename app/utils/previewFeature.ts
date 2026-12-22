/**
 * Features that wait for their acceptance on the demo: off in a shop until
 * it sets `shopBite.feature.<name>` (NUXT_PUBLIC_SHOP_BITE_FEATURE_…), on
 * in a demo shop (`shopBite.feature.demoBanner`), where they are tried. An
 * accepted feature leaves this list. Pure, also imported by the server.
 */
export type PreviewFeature = "deliveryAreas";

export type FeatureSwitches = Readonly<
  Partial<Record<PreviewFeature | "demoBanner", boolean>>
>;

export function isFeatureOn(
  feature: PreviewFeature,
  switches: FeatureSwitches | undefined,
): boolean {
  return switches?.[feature] === true || switches?.demoBanner === true;
}
