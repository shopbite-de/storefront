import type { Address } from "../customer";
import type { Id, Media, Money } from "../kernel";
import type { DishConfiguration } from "../menu";
import type { LeadTime, WishedTime } from "./time";

/** How the order reaches the guest: "Lieferung" or "Abholung". */
export type Fulfillment = "delivery" | "pickup";

/** A way to get the order ("Lieferung", "Abholung"), with its lead time. */
export type ShippingMethod = Readonly<{
  id: Id;
  name: string;
  description: string | null;
  fulfillment: Fulfillment;
  /** Unknown lead time: the storefront assumes its default. */
  leadTime: LeadTime | null;
  /**
   * The backend's lead time is a whole day, which `LeadTime` does not hold:
   * no opening of today or of a later day is long enough for it.
   */
  needsWholeDay?: true;
  media: Media | null;
}>;

/** A way to pay ("Barzahlung", "PayPal"). */
export type PaymentMethod = Readonly<{
  id: Id;
  name: string;
  description: string | null;
  media: Media | null;
  /** Payment happens on another site after the order (redirect). */
  redirects: boolean;
  /** The shop's default, chosen when the selected one cannot be used. */
  preferred: boolean;
}>;

/**
 * The shipping and payment method the visitor's next order uses, also
 * before anything is in the cart (null where the backend has none).
 */
export type CheckoutSelection = Readonly<{
  shippingMethodId: Id | null;
  paymentMethodId: Id | null;
}>;

/**
 * The wished times the guest can choose today: from the earliest wished
 * time to the end of the current or next opening interval.
 */
export type OrderingWindow = Readonly<{
  earliest: WishedTime;
  latest: WishedTime;
}>;

/** An extra on a cart line, as it was priced. */
export type CartLineExtra = Readonly<{
  id: Id;
  name: string;
  /** For one dish. */
  unitPrice: Money;
}>;

/** The chosen option of one variant group ("Größe: Groß 40 cm"). */
export type VariantChoice = Readonly<{ group: string; option: string }>;

/**
 * One configured dish in the cart with its quantity: the dish (variant),
 * its extras and its removed ingredients are one line, priced together.
 * Two lines never hold the same configuration.
 */
export type CartLine = Readonly<{
  id: Id;
  configuration: DishConfiguration;
  /** Menu number of the dish or the chosen variant. */
  dishNumber: string;
  /** The dish's name as ordered, without extras and removals. */
  name: string;
  /** The chosen variant's options, in the dish's group order. */
  variant: readonly VariantChoice[];
  /** In the order the guest chose them. */
  extras: readonly CartLineExtra[];
  /** Names of the removed main ingredients, in the guest's order. */
  removedIngredients: readonly string[];
  quantity: number;
  /** Dish plus extras, for one. */
  unitPrice: Money;
  totalPrice: Money;
  media: Media | null;
}>;

export type CartMessageCode =
  | "dish_unavailable"
  | "quantity_adjusted"
  | "price_changed"
  | "shipping_method_blocked"
  | "payment_method_blocked"
  | "voucher_invalid"
  | "minimum_order_value"
  | "ordering_closed"
  | "other";

/**
 * What the backend says about the cart ("Pizza Hawaii ist nicht mehr
 * verfügbar"). `error` messages block the order.
 */
export type CartMessage = Readonly<{
  code: CartMessageCode;
  severity: "info" | "warning" | "error";
  /** The backend's text, in the backend's language; the app shows its own message for the code (ADR 0002). */
  text: string;
  /** Line, voucher code or method the message is about. */
  subjectId: Id | null;
  /**
   * The blocked method's name, which the lists of methods may lack; the
   * dish as its line names it, which the cart may no longer hold.
   */
  subjectName?: string;
  /** `dish_unavailable`: only this extra has left the dish. */
  extraName?: string;
  /** `quantity_adjusted`: what the line holds now. */
  quantity?: number;
  /** `price_changed`: for one, with its extras. */
  price?: Readonly<{ now: Money; before: Money }>;
}>;

/**
 * A price reduction of the cart: from a voucher the guest entered (`code`)
 * or applied automatically (`code` null). `amount` is negative.
 */
export type CartDiscount = Readonly<{
  code: string | null;
  name: string;
  amount: Money;
}>;

/** The guest's cart ("Warenkorb"). */
export type Cart = Readonly<{
  /** In the order they were added. */
  lines: readonly CartLine[];
  discounts: readonly CartDiscount[];
  /** Sum of the lines and the discounts, before shipping. */
  subtotal: Money;
  shippingCosts: Money;
  /** What the guest pays: subtotal plus shipping. */
  total: Money;
  /** Taxes included in the total, per rate (percent). */
  taxes: readonly Readonly<{ rate: number; amount: Money }>[];
  shippingMethodId: Id | null;
  paymentMethodId: Id | null;
  messages: readonly CartMessage[];
}>;

/**
 * Which cart an answer of the BFF is about (#660). `follows`: the revision
 * the guest's change, if any, was made to; null: there was no cart before.
 */
export type CartRevision = Readonly<{
  revision: string | null;
  follows: string | null;
}>;
/** The cart as the BFF's cart routes answer it. */
export type CartAnswer = Cart & CartRevision;

/** Our own order status; adapters map their backend states onto it. */
export type OrderStatus = "open" | "in_progress" | "completed" | "cancelled";

export type PaymentStatus =
  "open" | "paid" | "failed" | "cancelled" | "refunded";

/** A line of a placed order: one dish configuration, as it was priced. */
export type OrderLine = Readonly<{
  id: Id;
  /** What was ordered, so the order can be repeated. */
  configuration: DishConfiguration;
  dishNumber: string;
  name: string;
  /** The chosen variant's options, as on the cart line. */
  variant: readonly VariantChoice[];
  extras: readonly Readonly<{ name: string; unitPrice: Money }>[];
  removedIngredients: readonly string[];
  /**
   * Only when the backend stored the dish without all of its extras: the
   * dish as it was ordered, in the backend's words. The line's other parts
   * then say less than was ordered.
   */
  orderedAs?: string;
  quantity: number;
  unitPrice: Money;
  totalPrice: Money;
}>;

/**
 * Why a dish of an earlier order cannot be ordered as it was. A dish that
 * now has variants, or no longer the ordered one, is `variant_gone`: it
 * has to be chosen anew.
 */
export type ReorderProblem =
  | "dish_gone"
  | "dish_sold_out"
  | "variant_gone"
  | "extra_gone"
  | "extra_sold_out"
  | "ingredient_gone"
  /** `orderedAs`: the order no longer says exactly what was ordered. */
  | "extras_unknown";

/** What today's menu says to a line of an earlier order. */
export type ReorderOffer =
  | Readonly<{
      problem: null;
      /** The ordered configuration in today's ids. */
      configuration: DishConfiguration;
      /** The most one cart line of it can hold. */
      maxQuantity: number;
    }>
  | Readonly<{
      problem: ReorderProblem;
      /** The extra or ingredient it is about, as it was ordered. */
      subject: string | null;
      /** Where the dish can be chosen anew; null when it cannot. */
      dishNumber: string | null;
    }>;

/**
 * A line of an earlier order after "order again" (#674): what of it went
 * into the cart, and why not all of it.
 */
export type ReorderedLine = Readonly<
  Pick<
    OrderLine,
    "id" | "name" | "variant" | "removedIngredients" | "orderedAs" | "quantity"
  > & {
    /** The dish as today's menu has it, also where it was not added. */
    dishId: Id;
    extras: readonly Readonly<{ name: string }>[];
    /** How many are in the cart beyond what the guest had there before. */
    added: number;
    /**
     * `more_in_cart`: more than ordered, which may be the guest's own or an
     * earlier request that came through late; `quantity_limited`: fewer
     * than ordered, more cannot be ordered now; `unavailable`: the backend
     * did not take it; `too_many_lines`: beyond what one press repeats.
     */
    problem:
      | ReorderProblem
      | "more_in_cart"
      | "quantity_limited"
      | "unavailable"
      | "too_many_lines"
      | null;
    subject: string | null;
    dishNumber: string | null;
    /**
     * What has come into the cart as well: the dish without an extra, sold
     * out at the write or chosen by the guest.
     */
    changed: readonly Readonly<
      Pick<
        OrderLine,
        "name" | "variant" | "removedIngredients" | "quantity"
      > & { extras: readonly Readonly<{ name: string }>[] }
    >[];
    /** For one, when today's price is another than the order's. */
    price: Readonly<{ before: Money; now: Money }> | null;
  }
>;

/** The answer to "order again": the cart and what became of each line. */
export type Reorder = Readonly<{
  orderNumber: string;
  cart: Cart;
  lines: readonly ReorderedLine[];
  /** An earlier request got no answer and may still change the cart. */
  isUnsettled: boolean;
}>;

/** A placed order ("Bestellung"). */
export type Order = Readonly<{
  id: Id;
  /** Order number shown to the guest. */
  number: string;
  /** ISO 8601 date-time. */
  placedAt: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  fulfillment: Fulfillment;
  wishedTime: WishedTime | null;
  /** Placed for a later day than its own (#694). */
  isForLaterDay?: true;
  shippingMethod: Readonly<{ id: Id; name: string }>;
  paymentMethod: Readonly<{ id: Id; name: string }>;
  lines: readonly OrderLine[];
  discounts: readonly CartDiscount[];
  /** Sum of the lines and the discounts, before shipping. */
  subtotal: Money;
  shippingCosts: Money;
  total: Money;
  /** Taxes per rate (percent): included in the total, or on top of it. */
  taxes: readonly Readonly<{ rate: number; amount: Money }>[];
  /** Gross prices (restaurants); false for a net (business) order. */
  taxIncluded: boolean;
  billingAddress: Address;
  /** Null for pickup. */
  deliveryAddress: Address | null;
  email: string;
  /** The guest's note to the restaurant, without the wished time. */
  note: string | null;
  /**
   * Only this browser opens it still: the shop no longer knows the guest
   * who ordered (#700).
   */
  isKeptInBrowser?: true;
}>;

/** A cart line as far as it says what is ordered. */
export type ShownLine = Readonly<{
  id: Id;
  quantity: number;
  extraIds: readonly Id[];
}>;

/**
 * What the page showed the guest who pressed the order button: the total,
 * the lines and the methods the order is placed by. Null: not known, not
 * compared.
 */
export type ShownOrder = Readonly<{
  total: Money | null;
  /** Missing in the request of a page from before #660. */
  lines?: readonly ShownLine[] | null;
  shippingMethodId: Id | null;
  paymentMethodId: Id | null;
}>;

/** The answer to placing an order: the order and where to pay, if elsewhere. */
export type PlacedOrder = Readonly<{
  order: Order;
  /** A payment on another site: send the guest there. */
  redirectUrl: string | null;
  /** The order is placed, but its payment could not be started. */
  paymentFailed: boolean;
}>;
