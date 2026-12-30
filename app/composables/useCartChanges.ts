import type { Cart, CartAnswer, Id } from "../../shared/domain";

// Only while the browser keeps nothing: else another tab may have seen a
// newer cart. Browser only: the server never loads the cart.
let seenHere: SeenCart | null = null;

/** The cart waits for it: shown at once, the message would push it down. */
const GONE_LIMIT_MS = 3_000;

/**
 * What the shop changed in the cart by itself (#660), as cart messages:
 * they are also among `useCartData().messages`. One stays, over reloads and
 * pages, until the guest has read it (`forget`) or it no longer applies.
 */
export function useCartChanges() {
  const changes = useState<readonly CartChange[]>("cart-changes", () => []);

  type Seen = SeenCart["lines"];

  /**
   * An answer of the BFF is shown; `change`: what the guest did for it,
   * `gone`: of `goneFrom`.
   */
  function see(next: Cart, change?: GuestChange, gone?: Seen) {
    const known = seenHere ?? storedSeenCart();
    keep(
      seeCart(
        next as CartAnswer,
        known,
        change,
        known?.changes ?? changes.value,
        undefined,
        gone,
      ),
    );
  }

  /**
   * The dishes missing in a cart loaded after a restart of the server that
   * the menu no longer has. Asked only then, and never fails: a message may
   * be missing, the cart is not.
   */
  async function goneFrom(next: Cart): Promise<Seen> {
    const known = seenHere ?? storedSeenCart();
    const lines = doubtfulLines(next as CartAnswer, known).slice(0, 50);
    if (!lines.length) return [];
    const keys = lines.map(({ dishId, variantId }) =>
      variantId ? `${dishId}~${variantId}` : dishId,
    );
    try {
      const gone = await answeredWithin(GONE_LIMIT_MS, (signal) =>
        $fetch<string[]>("/api/cart/unavailable", {
          query: { dish: keys },
          retry: false,
          signal,
        }),
      );
      return lines.filter((_line, index) => gone.includes(keys[index]!));
    } catch {
      return [];
    }
  }

  function keep(seen: SeenCart) {
    seenHere = storeSeenCart(seen) ? null : seen;
    changes.value = seen.changes;
  }

  /** The guest has read what is told of this line. */
  function forget(lineId: Id) {
    const others = withoutLine(changes.value, lineId);
    changes.value = others;
    const known = seenHere ?? storedSeenCart();
    if (known) keep({ ...known, changes: others });
  }

  return { changes: computed(() => changes.value), see, goneFrom, forget };
}
