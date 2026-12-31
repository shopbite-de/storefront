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
 * Whether this answer ends the cart the guest had: it is empty, or it holds
 * no more than what the guest has just added, so it was empty before that
 * (another tab ordered, or an order without an answer landed). `known`: the
 * cart shown until now. An answer that follows it is the same cart, however
 * little of the dish the shop sells.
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
  if ("reordered" in change) {
    return next.lines.every(({ configuration }) =>
      change.reordered.includes(configuration.dishId),
    );
  }
  const count = next.lines.reduce((sum, line) => sum + line.quantity, 0);
  return count <= change.added.quantity;
}
