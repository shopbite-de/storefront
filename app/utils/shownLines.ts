import type { Cart, ShownLine } from "../../shared/domain";

/** The most lines an order names; a longer cart is ordered without. */
export const MAX_SHOWN_LINES = 200;

/** The lines of a cart as an order names them (`ShownOrder`). */
export const shownLines = (lines: Cart["lines"]): ShownLine[] =>
  lines.map(({ id, quantity, extras }) => ({
    id,
    quantity,
    extraIds: extras.map((extra) => extra.id),
  }));

/** The same dishes, quantities and extras, in any order. */
export function isSameLines(
  a: readonly ShownLine[],
  b: readonly ShownLine[],
): boolean {
  const said = (lines: readonly ShownLine[]) =>
    lines
      .map(({ id, quantity, extraIds }) =>
        JSON.stringify([id, quantity, [...extraIds].sort()]),
      )
      .sort()
      .join();
  return said(a) === said(b);
}
