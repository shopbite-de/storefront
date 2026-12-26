import type { PostalAddress, ShopConfig } from "../../shared/domain";

/** Contact data as `runtimeConfig.public.site` has them; empty = not set. */
export type SiteContact = Readonly<{
  address: Readonly<{
    street: string;
    postalCode: string;
    city: string;
    country: string;
  }>;
  telephone: string;
  googleBusinessProfileUrl: string;
  /** Coordinates of the address; left out when they are not known to fit. */
  geo?: Readonly<{ latitude: string | number; longitude: string | number }>;
}>;

/** One line of text: no line breaks or control characters. */
const line = (value: string | number | null | undefined): string =>
  String(value ?? "")
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim();

/** The address only when it is complete: never mixed from two sources. */
function completeAddress(address: PostalAddress | null | undefined) {
  const street = line(address?.street);
  const postalCode = line(address?.postalCode);
  const city = line(address?.city);
  return street && postalCode && city ? { street, postalCode, city } : null;
}

/** A street with its house number, reduced to what tells it from another. */
const streetKey = (street: string): string =>
  line(street)
    .normalize("NFC")
    .toLowerCase()
    .replace(/ß/g, "ss")
    // "Straße", "Strasse", "Str.", "Str" at the end of a word
    .replace(/str(?:asse(?!\p{L})|\.|(?!\p{L}))/gu, "str")
    // spaces and hyphens do not count, but between two digits they part
    // numbers: "6-8" is not "68" (no lookbehind: Safari has it since 16.4)
    .replace(/(\d?)[\s\p{Pd}]+(?=(\d?))/gu, (_, before, after) =>
      before && after ? `${before}-` : before,
    );

/**
 * The same street and house number in another spelling: "Marktstr. 6" is
 * "Marktstraße 6", but not "Marktstraße 6a". Only for comparing.
 */
export const isSameStreet = (a: string, b: string): boolean =>
  streetKey(a) === streetKey(b);

/** The same place, whatever the case, the spaces and the street's spelling. */
const sameAddress = (a: PostalAddress, b: PostalAddress): boolean =>
  isSameStreet(a.street, b.street) &&
  // Nuxt parses a numeric postal code of the environment into a number
  (["postalCode", "city"] as const).every(
    (part) => line(a[part]).toLowerCase() === line(b[part]).toLowerCase(),
  );

/** A telephone number has a digit to dial (`toTelHref`). */
const telephoneOf = (value: string | null | undefined): string =>
  /\d/.test(value ?? "") ? line(value) : "";

/** An absolute http(s) URL in its escaped form, else nothing. */
function webUrl(value: string | null | undefined): string {
  if (!value) return "";
  try {
    // no URL.canParse(): Safari has it since 17 only
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

/**
 * The one place that decides where the shop's contact data come from
 * (#298): the backend's (the restaurant's Administration) win, each of
 * address, telephone and Google link that is missing there is taken from
 * the environment (`NUXT_PUBLIC_SITE_*`), so are all of them without a
 * configuration (backend unreachable). The country is always the
 * environment's, and so are the coordinates: they are left out next to an
 * address of the Administration that is another one. Pure, also used by
 * /llms.txt.
 */
export function shopContact(
  site: SiteContact,
  config: ShopConfig | null | undefined,
): SiteContact {
  const address = completeAddress(config?.address);
  return {
    address: address
      ? { ...address, country: site.address.country }
      : site.address,
    telephone: telephoneOf(config?.telephone) || site.telephone,
    googleBusinessProfileUrl:
      webUrl(config?.googleBusinessProfileUrl) || site.googleBusinessProfileUrl,
    geo: address && !sameAddress(address, site.address) ? undefined : site.geo,
  };
}
