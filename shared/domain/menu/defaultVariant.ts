import type { Id } from "../kernel";
import type { Variant, VariantGroup } from "./types";

type Candidate = Pick<Variant, "id" | "number" | "optionIds" | "available"> & {
  price: Pick<Variant["price"], "amountMinor">;
};

const byNumber = new Intl.Collator("en", { numeric: true });

/**
 * The variant a dish's sheet starts with when the guest named none: the
 * restaurant's main variant, else the cheapest one (the "from" price of the
 * listing). Variants at one price go by their options, in the order the
 * sheet offers them, then by menu number, never by the order a backend
 * happens to list them in. A sold-out variant only if all are.
 */
export function defaultVariant<V extends Candidate>(
  variants: readonly V[],
  groups: readonly VariantGroup[],
  mainVariantId?: Id | null,
): V | undefined {
  const positions = (variant: V) =>
    groups.map((group) => {
      const position = group.options.findIndex((option) =>
        variant.optionIds.includes(option.id),
      );
      return position < 0 ? group.options.length : position;
    });
  const byOptions = (a: V, b: V) => {
    const other = positions(b);
    return (
      positions(a)
        .map((position, index) => position - other[index]!)
        .find((difference) => difference !== 0) ?? 0
    );
  };
  const [first] = [...variants].sort(
    (a, b) =>
      Number(b.available) - Number(a.available) ||
      a.price.amountMinor - b.price.amountMinor ||
      byOptions(a, b) ||
      byNumber.compare(a.number, b.number),
  );
  const main = variants.find((variant) => variant.id === mainVariantId);
  return main && (main.available || !first?.available) ? main : first;
}
