import { describe, expect, it } from "vitest";
import { isFeatureOn } from "../../server/utils/previewFeature";

const config = (contactFromAdmin?: boolean, demoBanner?: boolean) => ({
  shopBite: { feature: { contactFromAdmin } },
  public: { shopBite: { feature: { demoBanner } } },
});

describe("features in preview", () => {
  it("are off until the shop switches them on", () => {
    expect(isFeatureOn("contactFromAdmin", { public: {} })).toBe(false);
    expect(isFeatureOn("contactFromAdmin", config(false, false))).toBe(false);
    expect(isFeatureOn("contactFromAdmin", config(true, false))).toBe(true);
  });

  it("are on in a demo shop, without a setting of their own", () => {
    expect(isFeatureOn("contactFromAdmin", config(false, true))).toBe(true);
    expect(isFeatureOn("contactFromAdmin", config(undefined, true))).toBe(true);
  });
});
