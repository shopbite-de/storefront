import type { Cart, CartAnswer, Id } from "../../shared/domain";

// Only while the browser keeps nothing: else another tab may have seen a
// newer cart. Browser only: the server never loads the cart.
let seenHere: SeenCart | null = null;

/**
 * What the shop changed in the cart by itself (#660), as cart messages:
 * they are also among `useCartData().messages`. One stays, over reloads and
 * pages, until the guest has read it (`forget`) or it no longer applies.
 */
export function useCartChanges() {
  const changes = useState<readonly CartChange[]>("cart-changes", () => []);

  /** An answer of the BFF is shown; `change`: what the guest did for it. */
  function see(next: Cart, change?: GuestChange) {
    const known = seenHere ?? storedSeenCart();
    keep(
      seeCart(
        next as CartAnswer,
        known,
        change,
        known?.changes ?? changes.value,
      ),
    );
  }

  function keep(seen: SeenCart) {
    seenHere = storeSeenCart(seen) ? null : seen;
    changes.value = seen.changes;
  }

  /** The guest has read what is told of this line. */
  function forget(lineId: Id) {
    const others = changes.value.filter(
      ({ subjectId }) => subjectId !== lineId,
    );
    changes.value = others;
    const known = seenHere ?? storedSeenCart();
    if (known) keep({ ...known, changes: others });
  }

  return { changes: computed(() => changes.value), see, forget };
}
