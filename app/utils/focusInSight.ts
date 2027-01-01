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
  target.scrollIntoView({ block: "nearest", behavior: "instant" });
  // a sheet lies over the header
  if (target.closest("[role=dialog]")) return;
  const header = document.querySelector("header");
  if (!header) return;
  // whole pixels: the browser may drop the fraction of a scroll
  const covered = Math.ceil(
    header.getBoundingClientRect().bottom +
      RING -
      target.getBoundingClientRect().top,
  );
  if (covered > 0) window.scrollBy({ top: -covered, behavior: "instant" });
}
