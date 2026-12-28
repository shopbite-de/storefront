/**
 * Where the focus goes when the message in this row of the cart is read
 * (#660) and its button goes: to the next message, else to the name of a
 * dish, its own before the neighbour's. Never to a button that changes the
 * cart, since a second Enter would press it. `null`: there is neither, the
 * cart itself takes the focus. Ask before the message goes.
 */
export function focusAfterReading(row: Element): HTMLElement | null {
  const rows = [...(row.parentElement?.children ?? [])];
  const at = rows.indexOf(row);
  const others = [...rows.slice(at + 1), ...rows.slice(0, at).reverse()];
  const first = (selector: string, among: readonly Element[]) =>
    among
      .map((entry) => entry.querySelector<HTMLElement>(selector))
      .find((found) => found) ?? null;
  return (
    first("[data-reads-change]", others) ??
    first("[data-dish-name]", [row, ...others])
  );
}
