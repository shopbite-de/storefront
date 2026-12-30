import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  mockNuxtImport,
  mountSuspended,
  registerEndpoint,
} from "@nuxt/test-utils/runtime";
import { ref } from "vue";
import { SHOP_CONFIG_KEY } from "~/composables/useShopConfig";
import HomePage from "~/pages/index.vue";

// Title, description and JSON-LD of the start page as they reach the
// document (#298): nothing between the page and the head is mocked.
mockNuxtImport("useNavigation", () => () => ({
  mainMenu: ref([]),
  footerMenu: ref([]),
  menuCardMenu: ref([]),
}));
registerEndpoint("/api/payment-methods", () => []);
registerEndpoint("/api/content/home", () => ({
  title: "Start",
  description: "",
  hero: {},
}));

const config = {
  acceptsOrders: true,
  timeZone: "Europe/Berlin",
  currency: "EUR",
  locale: "de-DE",
  telephone: "+49 123 456789",
  address: { street: "Musterstraße 1", postalCode: "12345", city: "Musterort" },
  googleBusinessProfileUrl: null,
};
// the first mount asks for it itself
let live: object = config;
registerEndpoint("/api/shop/config", () => live);
function answers(value: object) {
  live = value;
  const nuxtApp = useNuxtApp();
  nuxtApp.payload.data[SHOP_CONFIG_KEY] = value;
  const loaded = nuxtApp._asyncData[SHOP_CONFIG_KEY];
  if (loaded) loaded.data.value = value;
}
const meta = (key: string) =>
  document.head
    .querySelector(`meta[name="${key}"], meta[property="${key}"]`)
    ?.getAttribute("content");

describe("head of the start page (#298)", () => {
  beforeEach(() => {
    Object.assign(useRuntimeConfig().public.site, {
      name: "Esempio",
      cuisine: "Italienisch",
      telephone: "0111 111111",
      address: {
        street: "Umgebungsweg 1",
        postalCode: "11111",
        city: "Umgebungsstadt",
        country: "DE",
      },
    });
  });

  it.each([
    ["Administration's", config, "Musterort"],
    [
      "environment's while the Administration has none",
      { ...config, address: null },
      "Umgebungsstadt",
    ],
  ])("names the city: the %s", async (_, answer, city) => {
    answers(answer);
    const wrapper = await mountSuspended(HomePage);
    await vi.waitFor(() =>
      expect(document.title).toMatch(new RegExp(`^Esempio ${city} \\| `)),
    );
    expect(meta("og:title")).toBe(document.title);
    for (const key of ["description", "og:description"]) {
      expect(meta(key)).toContain(`Italienisch in ${city}:`);
    }
    wrapper.unmount();
  });

  it("keeps markup in the contact data inside the JSON-LD's strings", async () => {
    const street = "</script><script>alert(1)</script><!--";
    answers({ ...config, address: { ...config.address, street } });
    const wrapper = await mountSuspended(HomePage);
    const schema = await vi.waitFor(() => {
      const found = [
        ...document.querySelectorAll('script[type="application/ld+json"]'),
      ].find((script) => script.textContent?.includes("alert(1)"));
      expect(found).toBeDefined();
      return found!.textContent!;
    });
    expect(schema).not.toContain("<");
    expect(JSON.parse(schema).address.streetAddress).toBe(street);
    wrapper.unmount();
  });

  it.each([
    ["yes, while guests can ask online (#714)", "", true],
    ["yes, instead of a sentence", "Nur telefonisch", true],
    ["the shop's own address", "https://tisch.example/", undefined],
  ])("says how tables are reserved: %s", async (_, set, expected) => {
    Object.assign(useRuntimeConfig().public.site, { acceptsReservations: set });
    const street = `Tischweg ${set.length}`;
    answers({
      ...config,
      address: { ...config.address, street },
      reservations: { largestGroup: 6, daysAhead: 60 },
    });
    const wrapper = await mountSuspended(HomePage);
    await vi.waitFor(() => {
      const found = [
        ...document.querySelectorAll('script[type="application/ld+json"]'),
      ].find((script) => script.textContent?.includes(street));
      expect(JSON.parse(found!.textContent!).acceptsReservations).toBe(
        expected ?? set,
      );
    });
    Object.assign(useRuntimeConfig().public.site, { acceptsReservations: "" });
    wrapper.unmount();
  });
});
