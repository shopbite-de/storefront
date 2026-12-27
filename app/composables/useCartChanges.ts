import type { Cart, CartAnswer, CartMessage } from "../../shared/domain";

// browser only: the server never loads the cart
let seenHere: SeenCart | null = null;

/**
 * What the shop changed in the cart by itself (#660), as cart messages:
 * they are also among `useCartData().messages`. One stays, over reloads and
 * pages, until the guest has read it (`forget`) or it no longer applies.
 */
export function useCartChanges() {
  const changes = useState<readonly CartMessage[]>("cart-changes", () => []);

  /** An answer of the BFF is shown; `change`: what the guest did for it. */
  function see(next: Cart, change?: GuestChange) {
    const stored = storedSeenCart();
    seenHere = seeCart(
      next as CartAnswer,
      [seenHere, stored],
      change,
      stored?.changes ?? changes.value,
    );
    storeSeenCart(seenHere);
    changes.value = seenHere.changes;
  }

  function forget() {
    changes.value = [];
    if (!seenHere) return;
    seenHere = { ...seenHere, changes: [] };
    storeSeenCart(seenHere);
  }

  return { changes: computed(() => changes.value), see, forget };
}
