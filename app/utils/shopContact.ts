import type { PostalAddress, ShopConfig } from "../../shared/domain";

/**
 * What `/api/shop/config` answers: the backend's configuration, marked
 * while the storefront shows the contact data in it (the switch
 * `shopBite.feature.contactFromAdmin`, decided on the server).
 */
export type ShopConfigAnswer = ShopConfig &
  Readonly<{ contactFromAdmin?: true }>;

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
}>;

/** One line of text: no line breaks or control characters. */
const line = (value: string | null | undefined): string =>
  (value ?? "").replace(/[\s\p{Cc}]+/gu, " ").trim();

/** The address only when it is complete: never mixed from two sources. */
function completeAddress(address: PostalAddress | null | undefined) {
  const street = line(address?.street);
  const postalCode = line(address?.postalCode);
  const city = line(address?.city);
  return street && postalCode && city ? { street, postalCode, city } : null;
}

/** A telephone number has a digit to dial (`toTelHref`). */
const telephoneOf = (value: string | null | undefined): string =>
  /\d/.test(value ?? "") ? line(value) : "";

/** An absolute http(s) URL in its escaped form, else nothing. */
function webUrl(value: string | null | undefined): string {
  if (!value || !URL.canParse(value)) return "";
  const url = new URL(value);
  return /^https?:$/.test(url.protocol) ? url.href : "";
}

/**
 * The one place that decides where the shop's contact data come from
 * (#298): the backend's (the restaurant's Administration) win, each of
 * address, telephone and Google link that is missing there is taken from
 * the environment (`NUXT_PUBLIC_SITE_*`), so are all of them without a
 * configuration (backend unreachable, feature off). The country is always
 * the environment's. Pure, also used by /llms.txt.
 */
export function shopContact(
  site: SiteContact,
  config: ShopConfigAnswer | null | undefined,
): SiteContact {
  const admin = config?.contactFromAdmin ? config : undefined;
  const address = completeAddress(admin?.address);
  return {
    address: address
      ? { ...address, country: site.address.country }
      : site.address,
    telephone: telephoneOf(admin?.telephone) || site.telephone,
    googleBusinessProfileUrl:
      webUrl(admin?.googleBusinessProfileUrl) || site.googleBusinessProfileUrl,
  };
}
