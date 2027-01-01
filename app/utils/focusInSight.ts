/** The focus ring around an element, 3 px wide and 2 px away from it. */
const RING = 5;

/**
 * Focuses an element and brings it into full view, without smooth motion.
 * What is in full view stays where it is. `focus()` alone takes an element
 * behind the sticky header for visible (#733), and a scroll margin would
 * also move what is merely near the header, or in the cart sheet.
 */
export function focusInSight(target: HTMLElement) {
  target.focus({ preventScroll: true });
  bringInSight(target);
}

/**
 * For a button that goes away with what it changes (#742): the focus moves
 * on before, or it would be lost, and the page scrolls after, since the
 * change may move the target behind the header or out of it.
 */
export async function passFocusOn(
  target: HTMLElement | null | undefined,
  change: () => void,
) {
  target?.focus({ preventScroll: true });
  change();
  await nextTick();
  if (target?.isConnected) bringInSight(target);
}

function bringInSight(target: HTMLElement) {
  // a sheet lies over the header
  const header = target.closest("[role=dialog]")
    ? null
    : document.querySelector("header");
  const covered = header?.getBoundingClientRect().bottom ?? 0;
  const { top, bottom } = target.getBoundingClientRect();
  // higher than the room for it: no place shows it all, so it stays
  const fits = bottom - top <= innerHeight - covered;
  if (!fits && bottom > covered && top < innerHeight) return;

  target.scrollIntoView({ block: "nearest", behavior: "instant" });
  if (!header) return;
  // whole pixels: the browser may drop the fraction of a scroll
  const hidden = Math.ceil(covered + RING - target.getBoundingClientRect().top);
  if (hidden > 0) window.scrollBy({ top: -hidden, behavior: "instant" });
}
