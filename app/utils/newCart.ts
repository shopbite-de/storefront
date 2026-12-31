import { shallowRef } from "vue";
import type { Cart, CartAnswer } from "../../shared/domain";
import type { GuestChange } from "./cartChanges";

/**
 * The time a guest wished for (`rememberedTime.ts`) belongs to the cart it
 * was chosen for and never goes into a later order (#716). Apart from the
 * rest of it: every page reads the cart, only the checkout knows the time.
 */
export const REMEMBERED_TIME_KEY = "shopbite-wished-time";

let drops = 0;
/** Goes up when the time is dropped: ordered, or its cart is gone. */
export const timeDrops = () => drops;
/** Goes up when the cart is gone: an open checkout starts anew. */
export const cartsGone = shallowRef(0);

export function forgetTime(): void {
  try {
    sessionStorage.removeItem(REMEMBERED_TIME_KEY);
  } catch {
    // no storage: nothing was kept
  }
}

/** Nothing takes the time up again. */
export function dropTime(): void {
  drops++;
  forgetTime();
}

export function dropTimeOfCart(): void {
  dropTime();
  cartsGone.value++;
}

/**
 * Whether this answer ends the cart the guest had. It is empty, or it was
 * empty before what the guest has just added (another tab ordered, or an
 * order without an answer landed). It was when all of this holds:
 *
 * - The answer does not follow `known`, the cart shown until now.
 * - Every line is one of the dishes just added.
 * - The cart holds no more dishes in all than were added.
 *
 * A load says nothing of an add before it, so only an empty one ends a cart.
 */
export function isNewCart(
  next: Cart,
  known: Cart | null,
  change?: GuestChange,
): boolean {
  if (!next.lines.length) return true;
  if (typeof change !== "object" || "lineId" in change) return false;
  const { revision } = (known ?? {}) as Partial<CartAnswer>;
  if (
    known?.lines.length &&
    revision &&
    (next as CartAnswer).follows === revision
  ) {
    return false;
  }
  const [dishIds, added] =
    "added" in change
      ? [[change.added.dishId], change.added.quantity]
      : [change.reordered, change.quantity];
  const count = next.lines.reduce((sum, line) => sum + line.quantity, 0);
  return (
    count <= added &&
    next.lines.every(
      ({ configuration: { dishId, variantId } }) =>
        dishIds.includes(dishId) ||
        // a variant may be ordered as the dish itself (the upsell)
        (variantId !== null && dishIds.includes(variantId)),
    )
  );
}
