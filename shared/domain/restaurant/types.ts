import type { Salutation } from "../customer";
import type { ReservationOffer, TableMessageOffer } from "../reservations";
import type {
  CalendarDate,
  CurrencyCode,
  Id,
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
 * What the restaurant has configured in its backend for the storefront.
 * Contact data in it win over the storefront's own configuration
 * (`shopContact()`); null: not set, an address is there only as a whole.
 */
export type ShopConfig = Readonly<{
  /** The checkout switch: the restaurant takes online orders now. */
  acceptsOrders: boolean;
  /**
   * How many days ahead of today a guest may order (1 to 14, #694); missing
   * while the restaurant takes orders for today only.
   */
  preorderDays?: number;
  /** Guests can ask for a table online (#714); missing while they cannot. */
  reservations?: ReservationOffer;
  /**
   * The restaurant sends messages about a table (#748); missing while it does
   * not. For the server only: no page gets it with the configuration.
   */
  tableMessages?: TableMessageOffer;
  /** IANA time zone of opening hours, holidays and wished times. */
  timeZone: TimeZone;
  telephone: string | null;
  address: PostalAddress | null;
  googleBusinessProfileUrl: string | null;
  /** ISO 4217 code of the shop's prices ("EUR"). */
  currency: CurrencyCode;
  /** BCP 47 tag in which prices are written ("de-DE": "9,50 €"). */
  locale: string;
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
