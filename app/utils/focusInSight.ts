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
 * change may move the target out of sight. After a pointer (its click
 * counts, `detail`) nothing scrolls, as in `useRowFocus`.
 */
export async function passFocusOn(
  target: HTMLElement | null | undefined,
  change: () => void,
  press: MouseEvent,
) {
  target?.focus({ preventScroll: true });
  change();
  if (press.detail > 0) return;
  await nextTick();
  if (target?.isConnected) bringInSight(target);
}

function bringInSight(target: HTMLElement) {
  const sheet = target.closest("[role=dialog]");
  // a sheet lies over the header
  const header = sheet ? null : document.querySelector("header");
  const covered = header?.getBoundingClientRect().bottom ?? 0;
  const room = sheet
    ? (around(target, "overflowY", "auto")?.clientHeight ?? innerHeight)
    : innerHeight - covered;
  const isSeen = () => {
    const { top, bottom } = target.getBoundingClientRect();
    return bottom > covered && top < innerHeight;
  };
  // higher than the room for it: no place shows it all, so it stays
  if (target.offsetHeight + 2 * RING > room && isSeen()) return;

  const { scrollY } = window;
  target.scrollIntoView({ block: "nearest", behavior: "instant" });
  if (sheet) return;
  // whole pixels: the browser may drop the fraction of a scroll
  const scroll = (top: number) =>
    window.scrollBy({ top: Math.ceil(top), behavior: "instant" });
  const above = covered + RING - target.getBoundingClientRect().top;
  if (above > 0) scroll(-Math.ceil(above));
  const below = target.getBoundingClientRect().bottom + RING - innerHeight;
  const card = around(target, "position", "sticky");
  if (below > 0 && card) scroll(below + roomBelow(card));
  // out of reach: better where the guest was than anywhere else
  if (!isSeen()) window.scrollTo({ top: scrollY, behavior: "instant" });
}

/**
 * How far a sticky card still goes along with the page: what stands below
 * the window in one that is higher comes into view only after that.
 */
function roomBelow(card: HTMLElement) {
  const parent = card.parentElement!;
  const end =
    parent.getBoundingClientRect().bottom -
    (parseFloat(getComputedStyle(parent).paddingBottom) || 0);
  return Math.max(0, end - card.getBoundingClientRect().bottom);
}

/** The closest element around this one with such a style. */
function around(
  element: HTMLElement,
  property: "overflowY" | "position",
  value: string,
) {
  let parent = element.parentElement;
  while (parent && getComputedStyle(parent)[property] !== value) {
    parent = parent.parentElement;
  }
  return parent;
}
