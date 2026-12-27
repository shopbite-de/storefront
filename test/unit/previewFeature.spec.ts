import { describe, expect, it } from "vitest";
import {
  isFeatureOn,
  type PreviewFeature,
} from "../../server/utils/previewFeature";

// a name of its own, so the rule is tested while no feature is in preview
const example = "example" as string as PreviewFeature;

const config = (on?: boolean, demoBanner?: boolean) => ({
  shopBite: { feature: { [example]: on } },
  public: { shopBite: { feature: { demoBanner } } },
});

describe("features in preview", () => {
  it("are off until the shop switches them on", () => {
    expect(isFeatureOn(example, { public: {} })).toBe(false);
    expect(isFeatureOn(example, config(false, false))).toBe(false);
    expect(isFeatureOn(example, config(true, false))).toBe(true);
  });

  it("are on in a demo shop, without a setting of their own", () => {
    expect(isFeatureOn(example, config(false, true))).toBe(true);
    expect(isFeatureOn(example, config(undefined, true))).toBe(true);
  });
});
