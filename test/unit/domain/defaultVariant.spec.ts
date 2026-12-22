import { describe, expect, it } from "vitest";
import { defaultVariant } from "../../../shared/domain";

const group = (id: string, ...options: string[]) => ({
  id,
  name: id,
  options: options.map((option) => ({ id: option, name: option })),
});
const GROUPS = [
  group("beilage", "pommes", "reis"),
  group("garstufe", "medium", "durch"),
];
const variant = (
  number: string,
  optionIds: string[],
  amountMinor = 2400,
  available = true,
) => ({
  id: `id-${number}`,
  number,
  optionIds,
  price: { amountMinor },
  available,
});

describe("defaultVariant", () => {
  const variants = [
    variant("1", ["durch", "reis"]),
    variant("2", ["medium", "reis"]),
    variant("3", ["pommes", "durch"]),
    variant("4", ["pommes", "medium"]),
  ];

  it("takes the first option of each group, whatever the listed order", () => {
    expect(defaultVariant(variants, GROUPS)?.number).toBe("4");
    expect(defaultVariant([...variants].reverse(), GROUPS)?.number).toBe("4");
    expect(defaultVariant(variants, [...GROUPS].reverse())?.number).toBe("4");
    // the first group decides before the second
    expect(defaultVariant(variants.slice(0, 3), GROUPS)?.number).toBe("3");
  });

  it("takes the cheapest, the listing's price, before the option order", () => {
    const cheap = variant("5", ["reis", "durch"], 2300);
    expect(defaultVariant([...variants, cheap], GROUPS)).toBe(cheap);
  });

  it("goes by menu number, numerically, when the options do not decide", () => {
    const unknown = ["12", "9", "10"].map((number) => variant(number, []));
    expect(defaultVariant(unknown, GROUPS)?.number).toBe("9");
  });

  it("takes the main variant unless it is sold out and another is not", () => {
    expect(defaultVariant(variants, GROUPS, "id-1")?.number).toBe("1");
    expect(defaultVariant(variants, GROUPS, "unknown")?.number).toBe("4");
    const soldOut = variant("6", ["reis", "medium"], 2400, false);
    expect(defaultVariant([soldOut, ...variants], GROUPS, "id-6")?.number).toBe(
      "4",
    );
    expect(defaultVariant([soldOut], GROUPS, "id-6")).toBe(soldOut);
  });

  it("has none without variants", () => {
    expect(defaultVariant([], GROUPS)).toBeUndefined();
  });
});
