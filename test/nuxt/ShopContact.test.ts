import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  mockNuxtImport,
  mountSuspended,
  registerEndpoint,
} from "@nuxt/test-utils/runtime";
import { flushPromises } from "@vue/test-utils";
import { computed, defineComponent, h, ref } from "vue";
import Footer from "~/components/Footer.vue";
import Header from "~/components/Header.vue";
import HomeRestaurant from "~/components/Home/Restaurant.vue";
import Confirmation from "~/components/Order/Confirmation.vue";
import FoodLabels from "~/components/Product/FoodLabels.vue";
import { SHOP_CONFIG_KEY } from "~/composables/useShopConfig";
import HomePage from "~/pages/index.vue";
import ContactPage from "~/pages/kontakt.vue";

// Contact data from the Administration (#298) wherever the shop shows them;
// the environment's values fill in for what is missing there.
const { pageSeo } = vi.hoisted(() => ({ pageSeo: vi.fn() }));
mockNuxtImport("usePageSeo", () => pageSeo);
mockNuxtImport("useOrder", () => () => ({
  order: ref(null),
  load: async () => null,
}));
mockNuxtImport("useNavigation", () => () => ({
  mainMenu: ref([]),
  footerMenu: ref([]),
  menuCardMenu: ref([]),
}));
mockNuxtImport("useCartData", () => () => ({
  count: computed(() => 0),
  isLoading: computed(() => false),
  hasFailed: computed(() => false),
}));
mockNuxtImport("useOpeningHours", () => () => ({
  openingHours: ref({ intervals: [] }),
  refresh: async () => {},
}));
mockNuxtImport("useHolidays", () => () => ({
  holidays: ref([]),
  refresh: async () => {},
}));
registerEndpoint("/api/payment-methods", () => []);
registerEndpoint("/api/contact/form", () => ({ required: {} }));
registerEndpoint("/api/content/home", () => ({
  title: "Start",
  description: "",
  hero: {},
}));
const configRequests = vi.fn();
registerEndpoint("/api/shop/config", () => {
  configRequests();
  return config.value;
});

const env = {
  name: "Esempio",
  telephone: "0111 111111",
  googleBusinessProfileUrl: "https://maps.example/environment",
  cuisine: "",
  address: {
    street: "Umgebungsweg 1",
    postalCode: "11111",
    city: "Umgebungsstadt",
    country: "DE",
  },
  geo: { latitude: 50.1, longitude: 8.9 },
};
const admin = {
  telephone: "+49 123 456789",
  googleBusinessProfileUrl: "https://maps.example/admin",
  address: { street: "Musterstraße 1", postalCode: "12345", city: "Musterort" },
};
const base = {
  acceptsOrders: true,
  timeZone: "Europe/Berlin",
  currency: "EUR",
  locale: "de-DE",
  telephone: null,
  address: null,
  googleBusinessProfileUrl: null,
};
/** What `/api/shop/config` answered; null: the backend is unreachable. */
const config = ref<object | null>(null);

function answers(value: object | null) {
  config.value = value;
  const nuxtApp = useNuxtApp();
  if (nuxtApp._asyncData[SHOP_CONFIG_KEY]) {
    nuxtApp._asyncData[SHOP_CONFIG_KEY]!.data.value = value ?? undefined;
  }
  if (value) nuxtApp.payload.data[SHOP_CONFIG_KEY] = value;
  else Reflect.deleteProperty(nuxtApp.payload.data, SHOP_CONFIG_KEY);
}

const Schema = defineComponent({
  setup() {
    const { schema } = useRestaurantSchema();
    return () => h("pre", JSON.stringify(schema.value));
  },
});

/** Everything the places show, as text and links. */
async function shown() {
  const footer = await mountSuspended(Footer);
  const header = await mountSuspended(Header);
  const restaurant = await mountSuspended(HomeRestaurant);
  const confirmation = await mountSuspended(Confirmation, {
    props: { orderId: "o-1", kind: "success" },
  });
  const contact = await mountSuspended(ContactPage);
  const schema = JSON.parse(
    (await mountSuspended(Schema)).get("pre").text(),
  ) as Record<string, unknown>;
  const labels = await mountSuspended(FoodLabels, {
    props: { labels: { allergens: [], additives: [], checked: false } },
    attachTo: document.body,
  });
  await labels.get("button").trigger("click");
  await flushPromises();
  await mountSuspended(HomePage);
  const { title, description } = pageSeo.mock.lastCall![0];
  const tel = (wrapper: { findAll: typeof footer.findAll }) =>
    wrapper
      .findAll('a[href^="tel:"]')
      .map((link) => [link.attributes("href"), link.text()]);
  const result = {
    footer: footer.get("address").text(),
    google: footer.find("address a[target]").exists()
      ? footer.get("address a[target]").attributes("href")
      : null,
    restaurant: restaurant.findAll("p").map((p) => p.text()),
    tel: {
      footer: tel(footer),
      header: header
        .findAll('a[href^="tel:"]')
        .map((link) => [
          link.attributes("href"),
          link.attributes("aria-label"),
        ]),
      confirmation: tel(confirmation),
      contact: tel(contact),
      labels: tel(labels),
    },
    schema: {
      telephone: schema.telephone,
      address: schema.address,
      sameAs: schema.sameAs,
      geo: schema.geo,
    },
    title: toValue(title) as string,
    description: toValue(description) as string,
  };
  labels.unmount();
  return result;
}

const everywhere = (href: string, telephone: string) => ({
  footer: [[href, telephone]],
  header: [[href, `Anrufen: ${telephone}`]],
  confirmation: [[href, expect.stringContaining(telephone)]],
  contact: [[href, expect.stringContaining(telephone)]],
  labels: [[href, telephone]],
});

describe("contact data from the Administration (#298)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(useRuntimeConfig().public.site, structuredClone(env));
    useRuntimeConfig().public.shopBite.feature.contactForm = true;
  });

  it("are shown in every place", async () => {
    answers({ ...base, ...admin, contactFromAdmin: true });
    const page = await shown();
    expect(page.footer).toContain("Musterstraße 1");
    expect(page.footer).toContain("12345 Musterort");
    expect(page.google).toBe("https://maps.example/admin");
    expect(page.restaurant).toContain("Musterstraße 1, 12345 Musterort");
    expect(page.tel).toEqual(everywhere("tel:+49123456789", "+49 123 456789"));
    expect(page.schema).toEqual({
      telephone: "+49 123 456789",
      address: {
        "@type": "PostalAddress",
        streetAddress: "Musterstraße 1",
        postalCode: "12345",
        addressLocality: "Musterort",
        addressCountry: "DE",
      },
      sameAs: ["https://maps.example/admin"],
    });
    expect(page.title).toContain("Esempio Musterort |");
    expect(page.description).toContain("Musterort");
    expect(JSON.stringify(page)).not.toMatch(/Umgebung|0111/);
  });

  it("fall back one by one: an incomplete address as a whole", async () => {
    // the port answers an address only when it is complete
    answers({
      ...base,
      telephone: admin.telephone,
      contactFromAdmin: true,
    });
    const page = await shown();
    expect(page.footer).toContain("11111 Umgebungsstadt");
    expect(page.restaurant).toContain("Umgebungsweg 1, 11111 Umgebungsstadt");
    expect(page.title).toContain("Esempio Umgebungsstadt |");
    expect(page.tel).toEqual(everywhere("tel:+49123456789", "+49 123 456789"));
    expect(page.google).toBe("https://maps.example/environment");
  });

  it.each([
    ["while the feature is off", { ...base, ...admin }],
    ["while the backend is unreachable", null],
  ])("are the environment's %s", async (_, answer) => {
    answers(answer);
    const page = await shown();
    expect(page.footer).toContain("Umgebungsweg 1");
    expect(page.google).toBe("https://maps.example/environment");
    expect(page.tel).toEqual(everywhere("tel:0111111111", "0111 111111"));
    expect(page.schema.telephone).toBe("0111 111111");
    expect(page.schema.geo).toMatchObject({ latitude: 50.1, longitude: 8.9 });
    expect(page.title).toContain("Esempio Umgebungsstadt |");
    expect(JSON.stringify(page)).not.toMatch(/Muster|456789/);
  });

  it("stay hidden when they are set nowhere", async () => {
    Object.assign(useRuntimeConfig().public.site, {
      telephone: "",
      googleBusinessProfileUrl: "",
      address: { street: "", postalCode: "", city: "", country: "DE" },
      geo: { latitude: "", longitude: "" },
    });
    answers({ ...base, contactFromAdmin: true });
    const page = await shown();
    expect(page.footer).toBe("Esempio");
    expect(page.google).toBeNull();
    expect(page.restaurant).toEqual([]);
    expect(page.schema).toEqual({});
    expect(page.tel).toEqual({
      footer: [],
      header: [],
      confirmation: [],
      contact: [],
      labels: [],
    });
    expect(page.title).toMatch(/^Esempio \|/);
  });

  it("are text, never markup", async () => {
    answers({
      ...base,
      contactFromAdmin: true,
      telephone: '+49 1"><img src=x>',
      address: { ...admin.address, street: "<script>alert(1)</script>" },
    });
    const footer = await mountSuspended(Footer);
    expect(footer.find("script, img").exists()).toBe(false);
    expect(footer.text()).toContain("<script>alert(1)</script>");
    expect(footer.get('a[href^="tel:"]').attributes("href")).toBe("tel:+491");
  });

  it("follow a change without a reload and without a request of their own", async () => {
    answers({ ...base, ...admin, contactFromAdmin: true });
    const footer = await mountSuspended(Footer);
    answers({
      ...base,
      ...admin,
      telephone: "0999 1",
      contactFromAdmin: true,
    });
    await nextTick();
    expect(footer.get('a[href^="tel:"]').attributes("href")).toBe("tel:09991");
    expect(configRequests).not.toHaveBeenCalled();
  });

  it("stay as they were when the browser's live load fails", async () => {
    answers({ ...base, ...admin, contactFromAdmin: true });
    const footer = await mountSuspended(
      defineComponent({
        setup() {
          useShopConfig();
          return () => h(Footer);
        },
      }),
    );
    // what useAsyncData does with a failed refresh
    useNuxtApp()._asyncData[SHOP_CONFIG_KEY]!.data.value = undefined;
    await nextTick();
    expect(footer.get("address").text()).toContain("Musterstraße 1");
  });

  it("hydrate with what the server rendered, then show the live values", async () => {
    const nuxtApp = useNuxtApp();
    answers({ ...base, ...admin, contactFromAdmin: true });
    const seen: string[] = [];
    const Late = defineComponent({
      setup() {
        const contact = useShopContact();
        return () => {
          seen.push(contact.value.telephone);
          return h("p", contact.value.telephone);
        };
      },
    });
    // the header, while the page hydrates
    nuxtApp.isHydrating = true;
    (await mountSuspended(Late)).unmount();
    nuxtApp.isHydrating = false;
    // the footer hydrates when it scrolls into view, after the live load
    answers({ ...base, ...admin, telephone: "0999 1", contactFromAdmin: true });
    seen.length = 0;
    const late = await mountSuspended(Late);
    await nextTick();
    expect(seen[0]).toBe("+49 123 456789");
    expect(late.text()).toBe("0999 1");
  });
});
