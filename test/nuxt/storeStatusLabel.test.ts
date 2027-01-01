import { describe, it, expect, vi, beforeEach } from "vitest";
import { mountSuspended, mockNuxtImport } from "@nuxt/test-utils/runtime";
import { ref } from "vue";
import Header from "~/components/Header.vue";
import Hero from "~/components/Home/Hero.vue";
import FooterStoreStatus from "~/components/Footer/StoreStatus.vue";
import type { StoreStatusText } from "~/utils/restaurantTime";

// Within the opening hours a green "open" reads as "you can order now":
// header, home page and footer say when online ordering is paused (#642).
const { state } = vi.hoisted(() => ({
  state: {
    status: null as StoreStatusText | null,
    config: null as { acceptsOrders: boolean } | null,
  },
}));

mockNuxtImport("useStoreStatus", () => () => ({ status: ref(state.status) }));
mockNuxtImport("useShopConfig", () => () => ({
  config: ref(state.config),
  acceptsOrders: ref(state.config?.acceptsOrders ?? false),
}));
mockNuxtImport("useShippingMethods", () => () => ({
  deliveryTime: ref(30),
  pickupTime: ref(15),
}));
mockNuxtImport("useNavigation", () => () => ({ mainMenu: ref([]) }));

const OPEN: StoreStatusText = { open: true, closesAt: "22:00" };
const CLOSED: StoreStatusText = { open: false, nextOpening: "17:30 Uhr" };

async function statusIn(place: "header" | "home page" | "footer") {
  const wrapper =
    place === "header"
      ? await mountSuspended(Header)
      : place === "footer"
        ? await mountSuspended(FooterStoreStatus)
        : await mountSuspended(Hero, { props: { title: "Pizza" } });
  return wrapper.get('[role="status"]');
}

describe("store status while online ordering is paused (#642)", () => {
  beforeEach(() => {
    state.status = OPEN;
    state.config = { acceptsOrders: false };
  });

  it.each([
    ["header", "Online-Bestellpause, geöffnet bis 22:00"],
    ["home page", "Online-Bestellung gerade pausiert, geöffnet bis 22:00"],
    ["footer", "Geöffnet bis 22:00 Uhr,\nOnline-Bestellung gerade pausiert"],
  ] as const)(
    "the %s says so next to the closing time, not in green",
    async (place, text) => {
      const status = await statusIn(place);
      expect(status.text()).toBe(text);
      expect(status.html()).not.toMatch(/bg-sb-primary|text-sb-primary/);
    },
  );

  it.each([
    ["header", "Geöffnet bis 22:00"],
    ["home page", "Jetzt geöffnet bis 22:00"],
    ["footer", "Geöffnet\nbis 22:00 Uhr"],
  ] as const)(
    "the %s only says open without a pause, or while nobody knows",
    async (place, text) => {
      for (const config of [{ acceptsOrders: true }, null]) {
        state.config = config;
        const status = await statusIn(place);
        expect(status.text()).toContain(text);
        expect(status.text()).not.toContain("paus");
        expect(status.html()).toContain("bg-sb-primary");
      }
    },
  );

  it.each([
    ["header", "Öffnet 17:30 Uhr"],
    ["home page", "Geschlossen, öffnet 17:30 Uhr"],
    ["footer", "Geschlossen, wir öffnen wieder\n17:30 Uhr"],
  ] as const)(
    "the %s says closed outside the opening hours, paused or not",
    async (place, text) => {
      state.status = CLOSED;
      const status = await statusIn(place);
      expect(status.text()).toContain(text);
      expect(status.text()).not.toContain("paus");
    },
  );

  it("the home page keeps the lead times but for the pause", async () => {
    expect((await statusIn("home page")).text()).not.toContain("ca.");
    state.config = { acceptsOrders: true };
    expect((await statusIn("home page")).text()).toContain(
      "Lieferung ca. 30 Min",
    );
  });
});
