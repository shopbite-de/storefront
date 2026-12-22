import { describe, expect, it } from "vitest";
import { isFeatureOn } from "../../app/utils/previewFeature";

describe("features in preview", () => {
  it("are off until the shop switches them on", () => {
    expect(isFeatureOn("deliveryAreas", undefined)).toBe(false);
    expect(
      isFeatureOn("deliveryAreas", { deliveryAreas: false, demoBanner: false }),
    ).toBe(false);
    expect(isFeatureOn("deliveryAreas", { deliveryAreas: true })).toBe(true);
  });

  it("are on in a demo shop", () => {
    expect(
      isFeatureOn("deliveryAreas", { deliveryAreas: false, demoBanner: true }),
    ).toBe(true);
  });
});
