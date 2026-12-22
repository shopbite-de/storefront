import type { Salutation } from "../customer";
import type {
  CalendarDate,
  CurrencyCode,
  Id,
  Money,
  TimeOfDay,
  TimeZone,
} from "../kernel";

/** Whether the restaurant is open right now ("Geöffnet"/"Geschlossen"). */
export type StoreStatus =
  | Readonly<{ open: true; closesAt: TimeOfDay }>
  | Readonly<{
      open: false;
      /** Next opening in the restaurant's time zone, null if none is known. */
      nextOpening: Readonly<{ date: CalendarDate; time: TimeOfDay }> | null;
    }>;

/**
 * Another location of the same restaurant with its own storefront
 * ("Filiale"); the guest switches by opening its URL.
 */
export type Branch = Readonly<{
  id: Id;
  name: string;
  url: string;
  /** This storefront's own branch. */
  current: boolean;
}>;

export type PostalAddress = Readonly<{
  street: string;
  postalCode: string;
  city: string;
}>;

/**
 * A part of the town the restaurant delivers to ("Liefergebiet"), with its
 * own minimum order value and delivery fee. Which addresses it covers is
 * the backend's knowledge (`CheckoutPort.getDeliveryArea`).
 */
export type DeliveryArea = Readonly<{
  id: Id;
  name: string;
  /** Value of the dishes after discounts, without delivery; 0: none. */
  minimumOrderValue: Money;
  /** 0: free. The cart's `shippingCosts` say what an order really costs. */
  deliveryFee: Money;
}>;

/**
 * What the restaurant has configured in its backend for the storefront.
 * Contact data from the storefront's own configuration wins over it.
 */
export type ShopConfig = Readonly<{
  /** The checkout switch: the restaurant takes online orders now. */
  acceptsOrders: boolean;
  /** IANA time zone of opening hours, holidays and wished times. */
  timeZone: TimeZone;
  telephone: string | null;
  address: PostalAddress | null;
  googleBusinessProfileUrl: string | null;
  /** ISO 4217 code of the shop's prices ("EUR"). */
  currency: CurrencyCode;
  /** BCP 47 tag in which prices are written ("de-DE": "9,50 €"). */
  locale: string;
  /**
   * The restaurant delivers only to these areas, in its order. Left out
   * when it delivers everywhere (no areas, or they are not in effect).
   */
  deliveryAreas?: readonly DeliveryArea[];
}>;

/**
 * A message from a visitor to the restaurant ("Kontakt"). Null for a field
 * the visitor left empty; the contact form asks for no salutation.
 */
export type ContactMessage = Readonly<{
  salutation: Salutation | null;
  firstName: string | null;
  lastName: string | null;
  email: string;
  phone: string | null;
  subject: string;
  message: string;
}>;

/**
 * What the restaurant's contact form asks for beside e-mail, subject and
 * message: whether first name, last name and phone are required.
 */
export type ContactForm = Readonly<{
  required: Readonly<{ firstName: boolean; lastName: boolean; phone: boolean }>;
}>;
