import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isSameStreet,
  shopContact,
  type SiteContact,
} from "../../app/utils/shopContact";
import type { ShopConfig } from "../../shared/domain";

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
  geo: { latitude: 50.1, longitude: 8.9 },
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
const config = (values: Partial<ShopConfig>): ShopConfig => ({
  acceptsOrders: true,
  timeZone: "Europe/Berlin",
  currency: "EUR",
  locale: "de-DE",
  telephone: null,
  address: null,
  googleBusinessProfileUrl: null,
  ...values,
});

describe("the shop's contact data", () => {
  it("are the Administration's when it has all of them", () => {
    expect(shopContact(site, config(admin))).toEqual({
      ...admin,
      // the plugin has no country
      address: { ...admin.address, country: "AT" },
      // the environment's coordinates are those of another address
      geo: undefined,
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
          geo: site.geo,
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
      geo: undefined,
    });
  });

  it("are empty when neither has them", () => {
    expect(shopContact(nothing, config({}))).toEqual(nothing);
  });

  it("are the environment's while the backend does not answer", () => {
    expect(shopContact(site, null)).toEqual(site);
    expect(shopContact(site, undefined)).toEqual(site);
  });

  it("are the same from an answer that still has the mark of the preview", () => {
    // `contactFromAdmin`, in an answer cached before the update
    const marked = { ...config(admin), contactFromAdmin: true };
    expect(shopContact(site, marked)).toEqual(shopContact(site, config(admin)));
  });

  it("are the environment's from a backend that sends no contact data", () => {
    const { telephone, address, googleBusinessProfileUrl, ...older } = config(
      {},
    );
    expect(shopContact(site, older as ShopConfig)).toEqual(site);
    expect([telephone, address, googleBusinessProfileUrl]).toEqual([
      null,
      null,
      null,
    ]);
  });
});

describe("the coordinates of the environment", () => {
  const geoWith = (address: ShopConfig["address"]) =>
    shopContact(
      // Nuxt parses a numeric env value into a number
      {
        ...site,
        address: { ...site.address, postalCode: 11111 as unknown as string },
      },
      config({ address }),
    ).geo;

  it("stay with the same address in the Administration", () => {
    const { street, postalCode, city } = site.address;
    expect(geoWith({ street, postalCode, city })).toEqual(site.geo);
    expect(
      geoWith({
        street: " umgebungsweg  1",
        postalCode,
        city: "UMGEBUNGSSTADT ",
      }),
    ).toEqual(site.geo);
  });

  it.each(["street", "postalCode", "city"] as const)(
    "are left out when the %s in the Administration differs",
    (part) => {
      const { street, postalCode, city } = site.address;
      const address = { street, postalCode, city, [part]: "2" };
      expect(geoWith(address)).toBeUndefined();
    },
  );

  it("stay while the environment's address is used", () => {
    expect(geoWith(null)).toEqual(site.geo);
    expect(geoWith({ ...admin.address, city: "" })).toEqual(site.geo);
    expect(shopContact(site, null).geo).toEqual(site.geo);
  });

  it("stay with another spelling of the street, which is shown as maintained", () => {
    const environment = {
      ...site,
      address: { ...site.address, street: "Marktstraße 6" },
    };
    const contact = (address: Partial<typeof site.address>) => {
      const { postalCode, city } = site.address;
      return shopContact(
        environment,
        config({
          address: { street: "Marktstr. 6", postalCode, city, ...address },
        }),
      );
    };
    expect(contact({}).geo).toEqual(site.geo);
    expect(contact({}).address.street).toBe("Marktstr. 6");
    for (const other of [
      { street: "Marktstr. 6a" },
      { street: "Marktstr. 7" },
      { street: "Parkstr. 6" },
      { postalCode: "11112" },
      { city: "Umgebungsdorf" },
    ]) {
      expect(contact(other).geo, JSON.stringify(other)).toBeUndefined();
    }
  });
});

describe("the same street", () => {
  it.each([
    ["Marktstr. 6", "Marktstraße 6"],
    ["Marktstrasse 6", "Marktstraße 6"],
    ["Marktstr 6", "Marktstraße 6"],
    ["Marktstr.6", "Marktstraße 6"],
    ["MARKTSTRASSE 6", "Marktstraße 6"],
    ["MARKTSTRAẞE 6", "marktstr. 6"],
    ["Lange Str. 1", "Lange Strasse 1"],
    ["Lange Straße 1", "Langestr. 1"],
    ["Str. des Friedens 3", "Straße des Friedens 3"],
    ["Karl-Marx-Str. 6", "Karl Marx Straße 6"],
    ["Karl\u2011Marx\u2013Straße 6", "Karl-Marx-Straße 6"],
    ["  Am   Markt 6 ", "am markt 6"],
    ["Am Markt 6 a", "Am Markt 6A"],
    ["Am Markt 6 - 8", "Am Markt 6-8"],
    ["Am Markt 6\u20138", "Am Markt 6-8"],
    ["Mu\u0308hlweg 6", "M\u00fchlweg 6"],
  ])("is %j and %j", (a, b) => {
    expect(isSameStreet(a, b)).toBe(true);
    expect(isSameStreet(b, a)).toBe(true);
  });

  it.each([
    ["Marktstr. 6", "Marktstr. 6a"],
    ["Marktstr. 6", "Marktstr. 7"],
    ["Marktstr. 6", "Marktstr. 66"],
    ["Marktstr. 6", "Marktstr."],
    ["Marktstr. 6-8", "Marktstr. 68"],
    ["Marktstr. 6 8", "Marktstr. 68"],
    ["Marktstr. 6-8-10", "Marktstr. 6-810"],
    ["Marktstr. 6/1", "Marktstr. 61"],
    ["Marktstr. 6", "Parkstr. 6"],
    ["Marktstr. 6", "Marktweg 6"],
    ["Marktstr. 6", "Markt 6"],
    ["Am Strand 6", "Am Straßend 6"],
    ["Straßenweg 6", "Strweg 6"],
  ])("is not %j and %j", (a, b) => {
    expect(isSameStreet(a, b)).toBe(false);
    expect(isSameStreet(b, a)).toBe(false);
  });
});

describe("contact data as untrusted text", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("read the link in a browser without URL.canParse (Safari 16)", () => {
    vi.stubGlobal(
      "URL",
      class extends URL {
        static override canParse = undefined as never;
      },
    );
    const link = (googleBusinessProfileUrl: string) =>
      shopContact(site, config({ googleBusinessProfileUrl }))
        .googleBusinessProfileUrl;
    expect(link("https://maps.example/admin")).toBe(
      "https://maps.example/admin",
    );
    expect(link("maps.example")).toBe(site.googleBusinessProfileUrl);
  });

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
