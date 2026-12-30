import { describe, it, expect, vi, beforeEach } from "vitest";
import { mountSuspended, mockNuxtImport } from "@nuxt/test-utils/runtime";
import { ref } from "vue";
import Hero from "~/components/Home/Hero.vue";
import Facts from "~/components/Home/Facts.vue";

// The home page shows the lead times of the delivery and pickup methods
// (shopbite#6) and leaves out a time no shipping method has.
const { times } = vi.hoisted(() => ({
  times: {
    delivery: 45 as number | null,
    pickup: 20 as number | null,
    isOpen: true as boolean | null,
  },
}));

mockNuxtImport("useShippingMethods", () => () => ({
  deliveryTime: ref(times.delivery),
  pickupTime: ref(times.pickup),
}));

mockNuxtImport("useStoreStatus", () => () => ({
  status: ref(
    times.isOpen === null
      ? null
      : times.isOpen
        ? { open: true, closesAt: "22:00" }
        : { open: false, nextOpening: "17:30 Uhr" },
  ),
}));

mockNuxtImport("useOpeningHours", () => () => ({
  openingHours: ref(null),
}));

const features = [
  {
    title: "Lieferung",
    kind: "delivery" as const,
    description: "Liefergebiet",
  },
  { title: "Abholung", kind: "pickup" as const, description: "Im Restaurant" },
];

describe("lead times on the home page", () => {
  beforeEach(() => {
    times.delivery = 45;
    times.pickup = 20;
    times.isOpen = true;
  });

  /** What the guest reads, without the texts that only keep their room. */
  const visible = (wrapper: { element: Element }) => {
    const root = wrapper.element.cloneNode(true) as HTMLElement;
    root.querySelectorAll(".invisible").forEach((kept) => kept.remove());
    return root.textContent!;
  };

  it("names no minutes while closed, and keeps their room (#707)", async () => {
    times.isOpen = false;
    const hero = await mountSuspended(Hero, { props: { title: "Pizza" } });
    expect(visible(hero)).toContain("Geschlossen, öffnet 17:30 Uhr");
    expect(visible(hero)).not.toContain(" ca. ");
    expect(hero.findAll(".invisible").map((kept) => kept.text())).toEqual([
      "Lieferung ca. 45 Min",
      "Abholung ca. 20 Min",
    ]);
    const facts = await mountSuspended(Facts, { props: { features } });
    expect(visible(facts)).toContain("Zur Wunschzeit bei Ihnen");
    expect(visible(facts)).toContain("Abholbereit zur Wunschzeit");
    expect(visible(facts)).not.toContain(" ca. ");
    expect(facts.findAll(".invisible").map((kept) => kept.text())).toEqual([
      "In ca. 45 Minuten bei Ihnen",
      "Abholbereit in ca. 20 Minuten",
    ]);
  });

  it("keeps the facts' lead times while nobody knows the hours", async () => {
    times.isOpen = null;
    const facts = await mountSuspended(Facts, { props: { features } });
    expect(visible(facts)).toContain("In ca. 45 Minuten bei Ihnen");
  });

  it("keeps the content's own lead while closed", async () => {
    times.isOpen = false;
    times.delivery = null;
    const facts = await mountSuspended(Facts, {
      props: { features: [{ ...features[0]!, lead: "Frei Haus ab 15 €" }] },
    });
    expect(visible(facts)).toContain("Frei Haus ab 15 €");
  });

  it("shows delivery and pickup time in the hero", async () => {
    const wrapper = await mountSuspended(Hero, { props: { title: "Pizza" } });
    const text = wrapper.text();
    expect(text).toContain("Lieferung ca. 45 Min");
    expect(text).toContain("Abholung ca. 20 Min");
  });

  it("leaves out a time without a shipping method of that kind", async () => {
    times.delivery = null;
    const wrapper = await mountSuspended(Hero, { props: { title: "Pizza" } });
    const text = wrapper.text();
    expect(text).not.toContain("Lieferung ca.");
    expect(text).toContain("Abholung ca. 20 Min");
  });

  it("fills the delivery and pickup facts", async () => {
    const wrapper = await mountSuspended(Facts, { props: { features } });
    const text = wrapper.text();
    expect(text).toContain("In ca. 45 Minuten bei Ihnen");
    expect(text).toContain("Abholbereit in ca. 20 Minuten");
  });

  it("keeps the content lead without a lead time", async () => {
    times.delivery = null;
    times.pickup = null;
    const wrapper = await mountSuspended(Facts, {
      props: {
        features: [{ ...features[0]!, lead: "Frei Haus ab 15 €" }],
      },
    });
    const text = wrapper.text();
    expect(text).toContain("Frei Haus ab 15 €");
    expect(text).not.toContain("Minuten");
  });
});
