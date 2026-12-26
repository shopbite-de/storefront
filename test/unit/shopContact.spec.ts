import { describe, expect, it } from "vitest";
import {
  shopContact,
  type ShopConfigAnswer,
  type SiteContact,
} from "../../app/utils/shopContact";

/** What the environment (`NUXT_PUBLIC_SITE_*`) says. */
const site: SiteContact = {
  address: {
    street: "Umgebungsweg 1",
    postalCode: "11111",
    city: "Umgebungsstadt",
    country: "AT",
  },
  telephone: "0111 111111",
  googleBusinessProfileUrl: "https://maps.example/environment",
};
const nothing: SiteContact = {
  address: { street: "", postalCode: "", city: "", country: "DE" },
  telephone: "",
  googleBusinessProfileUrl: "",
};

const admin = {
  address: { street: "Musterstraße 1", postalCode: "12345", city: "Musterort" },
  telephone: "+49 123 456789",
  googleBusinessProfileUrl: "https://maps.example/admin",
};
const config = (
  values: Partial<ShopConfigAnswer>,
  contactFromAdmin: true | undefined = true,
): ShopConfigAnswer => ({
  acceptsOrders: true,
  timeZone: "Europe/Berlin",
  currency: "EUR",
  locale: "de-DE",
  telephone: null,
  address: null,
  googleBusinessProfileUrl: null,
  contactFromAdmin,
  ...values,
});

describe("the shop's contact data", () => {
  it("are the Administration's when it has all of them", () => {
    expect(shopContact(site, config(admin))).toEqual({
      ...admin,
      // the plugin has no country
      address: { ...admin.address, country: "AT" },
    });
  });

  it.each(["street", "postalCode", "city"] as const)(
    "take the whole address from the environment without the %s",
    (part) => {
      for (const missing of ["", "  "]) {
        const address = { ...admin.address, [part]: missing };
        expect(shopContact(site, config({ ...admin, address }))).toEqual({
          ...admin,
          address: site.address,
        });
      }
    },
  );

  it("fall back one by one: only the telephone set", () => {
    expect(shopContact(site, config({ telephone: admin.telephone }))).toEqual({
      ...site,
      telephone: admin.telephone,
    });
  });

  it("fall back one by one: only the Google link set", () => {
    const { googleBusinessProfileUrl } = admin;
    expect(shopContact(site, config({ googleBusinessProfileUrl }))).toEqual({
      ...site,
      googleBusinessProfileUrl,
    });
  });

  it("fall back one by one: only the address set", () => {
    const { address } = admin;
    expect(shopContact(site, config({ address }))).toEqual({
      ...site,
      address: { ...address, country: "AT" },
    });
  });

  it("are empty when neither has them", () => {
    expect(shopContact(nothing, config({}))).toEqual(nothing);
  });

  it("are the environment's while the backend does not answer", () => {
    expect(shopContact(site, null)).toEqual(site);
    expect(shopContact(site, undefined)).toEqual(site);
  });

  it("are the environment's while the feature is switched off", () => {
    expect(
      shopContact(site, { ...config(admin), contactFromAdmin: undefined }),
    ).toEqual(site);
  });

  it("are the environment's from a backend that sends no contact data", () => {
    const { telephone, address, googleBusinessProfileUrl, ...older } = config(
      {},
    );
    expect(shopContact(site, older as ShopConfigAnswer)).toEqual(site);
    expect([telephone, address, googleBusinessProfileUrl]).toEqual([
      null,
      null,
      null,
    ]);
  });
});

describe("contact data as untrusted text", () => {
  it("link only to http and https", () => {
    for (const googleBusinessProfileUrl of [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "java\nscript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "//maps.example/admin",
      "maps.example/admin",
      "https://",
    ]) {
      expect(
        shopContact(site, config({ googleBusinessProfileUrl }))
          .googleBusinessProfileUrl,
        googleBusinessProfileUrl,
      ).toBe(site.googleBusinessProfileUrl);
    }
    expect(
      shopContact(
        site,
        config({ googleBusinessProfileUrl: 'http://maps.example/"><b>' }),
      ).googleBusinessProfileUrl,
    ).toBe("http://maps.example/%22%3E%3Cb%3E");
  });

  it("take no telephone without a digit", () => {
    expect(
      shopContact(site, config({ telephone: "auf Anfrage" })).telephone,
    ).toBe(site.telephone);
  });

  it("are one line each, so they cannot add lines to /llms.txt", () => {
    const { address, telephone } = shopContact(
      site,
      config({
        telephone: "+49 123\n## Neu",
        address: { ...admin.address, city: " Musterort\r\n\n- x\u0000y " },
      }),
    );
    expect(telephone).toBe("+49 123 ## Neu");
    expect(address.city).toBe("Musterort - x y");
  });
});
