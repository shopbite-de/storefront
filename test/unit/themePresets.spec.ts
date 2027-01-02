import { describe, it, expect } from "vitest";
import {
  contrastFailures,
  contrastRatio,
  isThemePresetName,
  presetCss,
  readableOn,
  resolvePreset,
  THEME_PRESETS,
} from "../../shared/theme/presets";

describe("theme presets", () => {
  it("computes WCAG contrast ratios", () => {
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 5);
    expect(contrastRatio("#FFFFFF", "#FFFFFF")).toBeCloseTo(1, 5);
    // order of the arguments does not matter
    expect(contrastRatio("#3F7D20", "#FFFFFF")).toBeCloseTo(
      contrastRatio("#FFFFFF", "#3F7D20"),
      10,
    );
  });

  it.each(Object.keys(THEME_PRESETS))(
    "preset %s passes every contrast pair (WCAG AA)",
    (name) => {
      const preset = THEME_PRESETS[name as keyof typeof THEME_PRESETS];
      expect(contrastFailures(preset.colors)).toEqual([]);
    },
  );

  it("reports overrides that break a contrast pair", () => {
    const preset = resolvePreset("trattoria", { primary: "#9CCB7E" });
    expect(contrastFailures(preset.colors)).toContainEqual(
      expect.objectContaining({ fg: "onPrimary", bg: "primary", min: 4.5 }),
    );
  });

  it("applies colour overrides without changing the preset", () => {
    const preset = resolvePreset("trattoria", { primary: "#2E6B1A" });
    expect(preset.colors.primary).toBe("#2E6B1A");
    expect(preset.colors.bg).toBe(THEME_PRESETS.trattoria.colors.bg);
    expect(THEME_PRESETS.trattoria.colors.primary).toBe("#3F7D20");
  });

  it.each([
    "#9CCB7E",
    "#FFD54F",
    "#FFFFFF",
    "#777777",
    "#F4A3B5",
    "#000000",
    "#3F7D20",
  ])("has text that can be read on a shop's own %s", (color) => {
    for (const name of Object.keys(THEME_PRESETS)) {
      const { colors } = resolvePreset(name as "trattoria", {
        primary: color,
        primaryTint: color,
        muted: color,
        accent: color,
      });
      for (const wanted of [colors.onPrimary, colors.primaryInk, color]) {
        const text = readableOn(color, wanted, colors);
        expect(contrastRatio(text, color)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("keeps the preset's own text where it can be read", () => {
    const { colors } = THEME_PRESETS.trattoria;
    expect(readableOn(colors.primary, colors.onPrimary, colors)).toBe(
      colors.onPrimary,
    );
    const light = resolvePreset("trattoria", { primary: "#9CCB7E" });
    expect(presetCss(light)).toContain(`--sb-primary-text: ${colors.ink};`);
  });

  it("knows the preset names", () => {
    expect(isThemePresetName("grill")).toBe(true);
    expect(isThemePresetName("toString")).toBe(false);
    expect(isThemePresetName("")).toBe(false);
  });

  it("scopes the stylesheet to the preset", () => {
    const css = presetCss(resolvePreset("grill"));
    expect(css).toContain(':root[data-preset="grill"] {');
    expect(css).toContain("--sb-primary-tint: #3A2E1E;");
    expect(css).toContain(
      '--font-sb-display: "Bricolage Grotesque", sans-serif;',
    );
    expect(css).toContain("--font-sans: var(--font-sb-body);");
    expect(css).not.toContain("--ui-");
    expect(css).toContain("color-scheme: dark;");
  });
});
