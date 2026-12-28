import { afterEach, describe, it, expect, vi, beforeEach } from "vitest";
import { mountSuspended, mockNuxtImport } from "@nuxt/test-utils/runtime";
import { flushPromises } from "@vue/test-utils";
import { computed, ref, type Ref } from "vue";
import ConfirmationPreset from "~/components/Order/Confirmation.vue";
import DetailPreset from "~/components/Order/Detail.vue";
import type { Order, OrderStatus } from "../../shared/domain";
import { expectedTime } from "~/utils/orderStatus";
import { eur } from "../support/dishes";

// Order confirmation and order page of the presets (#445), on the domain
// order of the BFF (ADR 0001, step 5).
const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
}));

const loaded = ref<Order | null>(null);
/** The state the page follows (`useOrderStatus`), null until the order is read. */
const status = ref<OrderStatus | null>(null);
const isOver = ref(false);
/** The kitchen need not start yet (#653). */
const isForLater = ref(false);
mockNuxtImport(
  "useOrderStatus",
  () => (_: string, order: Ref<Order | null>, timeZone: Ref<string>) => ({
    status,
    isForLater,
    expected: computed(
      () =>
        order.value && {
          ...expectedTime(order.value, 30, timeZone.value)!,
          isOver: isOver.value,
        },
    ),
  }),
);
mockNuxtImport("useOrder", () => (orderId: string) => ({
  order: loaded,
  load: async () => {
    loaded.value = await mocks.fetch(`/api/orders/${orderId}`);
    return loaded.value;
  },
}));
mockNuxtImport("useThemePreset", () => () => ({
  preset: "trattoria",
  menuView: "bon",
}));
mockNuxtImport("useCommercePrice", () => () => ({
  getFormattedMoney: (value: { amountMinor: number }) =>
    `${value.amountMinor / 100} €`,
}));

const address = {
  id: "a-1",
  salutation: null,
  firstName: "Max",
  lastName: "Muster",
  company: null,
  department: null,
  street: "Musterstraße 1",
  additionalLine: null,
  postalCode: "12345",
  city: "Musterstadt",
  country: "DE",
  phone: "0123456789",
};

const sampleOrder: Order = {
  id: "order-1",
  number: "10042",
  placedAt: "2026-10-08T17:30:00.000Z",
  status: "open",
  paymentStatus: "open",
  fulfillment: "delivery",
  wishedTime: { date: "2026-10-08", time: { minutes: 19 * 60 + 15 } },
  shippingMethod: { id: "sm-1", name: "Lieferung" },
  paymentMethod: { id: "pm-1", name: "Bar" },
  lines: [
    {
      id: "li-1",
      configuration: {
        dishId: "d-1",
        variantId: null,
        extraIds: ["x-1"],
        removedIngredientIds: [],
      },
      dishNumber: "LF-4",
      name: "Pizza Margherita",
      variant: [],
      extras: [{ name: "Extra Käse", unitPrice: eur(150) }],
      removedIngredients: ["Zwiebeln"],
      quantity: 2,
      unitPrice: eur(1000),
      totalPrice: eur(2000),
    },
  ],
  discounts: [
    { code: "WILLKOMMEN", name: "Willkommensrabatt", amount: eur(-200) },
  ],
  subtotal: eur(1800),
  shippingCosts: eur(100),
  total: eur(1900),
  taxes: [{ rate: 7, amount: eur(124) }],
  taxIncluded: true,
  billingAddress: address,
  deliveryAddress: address,
  email: "max@example.com",
  note: null,
};

describe("order pages with a preset (#445)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    loaded.value = null;
    status.value = null;
    isForLater.value = false;
    Object.assign(useRuntimeConfig().public.site, {
      telephone: "0123 456789",
    });
  });

  // shopbite#6: pickup orders have a wished pickup time
  it("shows the wished pickup time", async () => {
    mocks.fetch.mockResolvedValue({
      ...sampleOrder,
      fulfillment: "pickup",
      wishedTime: { date: "2026-10-08", time: { minutes: 18 * 60 + 40 } },
    });
    const wrapper = await mountSuspended(ConfirmationPreset, {
      props: { orderId: "order-1", kind: "success" },
    });
    await flushPromises();

    const facts = wrapper
      .findAll("dl")[0]!
      .findAll("div")
      .map((row) => row.text());
    expect(facts).toContain("Wunschzeit18:40");
  });

  it("thanks the guest and shows the order after loading", async () => {
    mocks.fetch.mockResolvedValue(sampleOrder);
    status.value = "open";
    const wrapper = await mountSuspended(ConfirmationPreset, {
      props: { orderId: "order-1", kind: "success" },
    });
    expect(wrapper.get("h1 span").text()).toBe(
      "Vielen Dank für Ihre Bestellung",
    );
    await flushPromises();

    expect(mocks.fetch).toHaveBeenCalledWith("/api/orders/order-1");
    expect(wrapper.text()).toContain("Ihre Bestellnummer ist 10042");
    const facts = wrapper
      .findAll("dl")[0]!
      .findAll("div")
      .map((row) => row.text());
    expect(facts).toEqual([
      "Lieferung oder AbholungLieferung",
      "Wunschzeit19:15",
      "BezahlungBar, Offen",
    ]);
    // one receipt line per dish configuration, then the discount
    const lines = wrapper.findAll("li").map((li) => li.text());
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("2× Pizza Margherita +Extra Käse -Zwiebeln");
    expect(lines[0]).toContain("Nr. LF-4");
    expect(lines[1]).toContain("Willkommensrabatt");
    expect(lines[1]).toContain("-2 €");
    expect(wrapper.text()).toContain("enthaltene MwSt. 7 %");

    const call = wrapper.find('a[href^="tel:"]');
    expect(call.text()).toContain("Anrufen:");
    expect(call.text()).toContain("0123 456789");
  });

  it("titles the order page with the order number", async () => {
    mocks.fetch.mockResolvedValue(sampleOrder);
    const wrapper = await mountSuspended(ConfirmationPreset, {
      props: { orderId: "order-1" },
    });
    await flushPromises();
    expect(wrapper.find("h1").text()).toBe("10042");
  });

  it("says when the order cannot be loaded", async () => {
    mocks.fetch.mockRejectedValue(
      Object.assign(new Error("404"), { statusCode: 404 }),
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    const wrapper = await mountSuspended(ConfirmationPreset, {
      props: { orderId: "order-1", kind: "success" },
    });
    await flushPromises();
    const alert = wrapper.find('[role="alert"]');
    expect(alert.text()).toContain(
      "Die Bestellung konnte nicht geladen werden",
    );
    expect(alert.text()).toContain("trotzdem bei uns eingegangen");
    expect(wrapper.find('a[href^="tel:"]').exists()).toBe(true);
    expect(wrapper.classes()).toContain("min-h-svh");
  });

  it("lists the tax on top for net orders", async () => {
    const wrapper = await mountSuspended(DetailPreset, {
      props: { order: { ...sampleOrder, taxIncluded: false } },
    });
    expect(wrapper.text()).toContain("zzgl. MwSt. 7 %");
  });
});

// The state of the order on the page (#647)
describe("the order's state on both pages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    loaded.value = null;
    status.value = null;
    isOver.value = false;
  });

  async function pageOf(kind: "success" | "detail", order: Partial<Order>) {
    mocks.fetch.mockResolvedValue({ ...sampleOrder, ...order });
    status.value = order.status ?? "open";
    const wrapper = await mountSuspended(ConfirmationPreset, {
      props: { orderId: "order-1", kind },
    });
    await flushPromises();
    return wrapper;
  }

  it("has the plain sentence while orders for later are off (#653)", async () => {
    const sentence = (page: Awaited<ReturnType<typeof pageOf>>) =>
      page.get("header").findAll(".text-lg").at(-1)!;
    const off = sentence(await pageOf("success", {}));
    expect(off.element.tagName).toBe("P");
    expect(off.classes()).toEqual(["text-lg"]);
    expect(off.find("span").exists()).toBe(false);
    expect(off.text()).toContain("bereiten sie jetzt vor");
  });

  it("holds the room of a loading order", async () => {
    mocks.fetch.mockReturnValue(new Promise(() => {}));
    const wrapper = await mountSuspended(ConfirmationPreset, {
      props: { orderId: "order-1", kind: "success" },
    });
    // the footer is out of view, and nothing is there that the order moves
    expect(wrapper.classes()).toContain("min-h-svh");
    expect(wrapper.get("h1").find(".invisible").exists()).toBe(true);
    expect(wrapper.find('a[href^="tel:"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain("Zur Startseite");
  });

  /** What a guest sees: without the invisible texts that keep the space. */
  const visibleText = (wrapper: { element: Element }) => {
    const copy = wrapper.element.cloneNode(true) as Element;
    copy
      .querySelectorAll('[aria-hidden="true"], .invisible')
      .forEach((el) => el.remove());
    return copy.textContent!.replace(/\s+/g, " ");
  };

  const WORDS = {
    open: ["Erhalten", "Ihre Bestellung ist bei uns eingegangen."],
    in_progress: ["In der Küche", "Die Küche hat Ihre Bestellung."],
    completed: ["Fertig", "Die Küche ist mit Ihrer Bestellung fertig."],
    cancelled: [
      "Storniert",
      "Ihre Bestellung wurde storniert. Bitte rufen Sie uns an.",
    ],
  } as const;

  it.each(
    (["success", "detail"] as const).flatMap((kind) =>
      (Object.keys(WORDS) as OrderStatus[]).map((state) => [kind, state]),
    ) as ["success" | "detail", OrderStatus][],
  )("%s: %s in its own words, in one live region", async (kind, state) => {
    const wrapper = await pageOf(kind, { status: state });
    const regions = wrapper.findAll('[role="status"]');
    expect(regions).toHaveLength(1);
    expect(regions[0]!.attributes("aria-atomic")).toBe("true");
    for (const words of WORDS[state]) {
      expect(regions[0]!.text()).toContain(words);
    }
    // not a second time in the words of the backend
    expect(visibleText(wrapper)).not.toMatch(
      /In Bearbeitung|Abgeschlossen|Abgebrochen/,
    );
    expect(wrapper.findAll("dt").map((term) => term.text())).not.toContain(
      "Status",
    );
  });

  it("changes the words in the region that is there already", async () => {
    const wrapper = await pageOf("success", { status: "open" });
    const region = wrapper.find('[role="status"]').element;
    status.value = "in_progress";
    await flushPromises();
    expect(wrapper.find('[role="status"]').element).toBe(region);
    expect(region.textContent).toContain("In der Küche");
    // the time is not read out again with every state
    expect(region.textContent).not.toMatch(/\d\d:\d\d/);
  });

  it("keeps the space of the longest words", async () => {
    const wrapper = await pageOf("success", { status: "open" });
    const kept = wrapper
      .findAll('[aria-hidden="true"].invisible')
      .map((el) => el.text())
      .join(" ");
    for (const [, text] of Object.values(WORDS)) expect(kept).toContain(text);
  });

  it("shows the wished time, or an approximate one", async () => {
    const wished = await pageOf("success", {});
    expect(visibleText(wished)).toContain("Wunschlieferzeit: 19:15 Uhr");
    // ordered at 19:30 in Berlin, 30 minutes for a delivery
    const delivery = await pageOf("success", { wishedTime: null });
    expect(visibleText(delivery)).toContain("Lieferung ca. 20:00 Uhr");
    const pickup = await pageOf("success", {
      wishedTime: null,
      fulfillment: "pickup",
    });
    expect(visibleText(pickup)).toContain("Abholbereit ca. 20:00 Uhr");
  });

  it("promises nothing that is over", async () => {
    const cancelled = visibleText(
      await pageOf("success", { status: "cancelled" }),
    );
    expect(cancelled).not.toMatch(/bereiten sie jetzt vor|noch ändern/);
    expect(cancelled).not.toContain("Wunschlieferzeit");
    expect(cancelled).toContain("Ihre Bestellnummer ist 10042");
    const done = visibleText(await pageOf("success", { status: "completed" }));
    expect(done).not.toMatch(/bereiten sie jetzt vor|noch ändern|geliefert/);
  });

  // the receipt is printed at once, the kitchen starts hours later (#653)
  describe("of an order for later today", () => {
    beforeEach(() => {
      useNuxtApp().payload.data["shop-config"] = { laterToday: true };
      isForLater.value = true;
    });
    afterEach(() => {
      useNuxtApp().payload.data["shop-config"] = undefined;
      isForLater.value = false;
    });

    const LATER = "bereiten sie rechtzeitig zu Ihrer Wunschzeit zu.";

    it.each(["open", "in_progress"] as const)(
      "%s: was received, with its time",
      async (state) => {
        const text = visibleText(await pageOf("success", { status: state }));
        expect(text).toContain("Erhalten");
        expect(text).toContain("Wunschlieferzeit: 19:15 Uhr");
        expect(text).toContain(LATER);
        expect(text).not.toMatch(/In der Küche|bereiten sie jetzt vor/);
      },
    );

    it.each([
      ["completed", "Fertig"],
      ["cancelled", "Storniert"],
    ] as const)("%s: says so", async (state, title) => {
      const text = visibleText(await pageOf("success", { status: state }));
      expect(text).toContain(title);
      expect(text).not.toMatch(/Erhalten|bereiten sie/);
    });

    it("is in the kitchen once that has to start, in the same room", async () => {
      const wrapper = await pageOf("success", { status: "in_progress" });
      const region = wrapper.find('[role="status"]').element;
      isForLater.value = false;
      await flushPromises();
      expect(region.textContent).toContain("In der Küche");
      expect(visibleText(wrapper)).toContain("bereiten sie jetzt vor");
      const kept = wrapper.findAll("header .invisible").map((el) => el.text());
      expect(kept.join(" ")).toContain(LATER);
    });

    it("does not say when it is prepared before the order is there", async () => {
      isForLater.value = false;
      mocks.fetch.mockReturnValue(new Promise(() => {}));
      const wrapper = await mountSuspended(ConfirmationPreset, {
        props: { orderId: "order-1", kind: "success" },
      });
      expect(visibleText(wrapper)).toContain("Wir haben sie erhalten.");
      expect(visibleText(wrapper)).not.toContain("bereiten");
    });
  });

  it("keeps the room of an approximate time that is over", async () => {
    isOver.value = true;
    const wrapper = await pageOf("success", {
      status: "completed",
      wishedTime: null,
    });
    expect(visibleText(wrapper)).not.toContain("ca. ");
    const kept = wrapper.findAll("p.invisible").map((el) => el.text());
    expect(kept).toContain("Lieferung ca. 20:00 Uhr");
  });

  it("does not thank for a cancelled order", async () => {
    // before the order is read the heading keeps the room of both
    const wrapper = await pageOf("success", { status: "open" });
    const heading = wrapper.get("h1").element;
    expect(visibleText({ element: heading }).trim()).toBe(
      "Vielen Dank für Ihre Bestellung",
    );
    const check = wrapper.get("header svg").html();
    status.value = "cancelled";
    await flushPromises();
    expect(wrapper.get("h1").element).toBe(heading);
    expect(visibleText({ element: heading }).trim()).toBe(
      "Ihre Bestellung ist storniert",
    );
    expect(wrapper.get("header svg").html()).not.toBe(check);
    expect(wrapper.get("header").html()).not.toContain("bg-sb-primary-tint");
  });

  // a shop without a receipt printer never leaves this state
  it("says of an open order only that it was received", async () => {
    const page = visibleText(await pageOf("detail", { status: "open" }));
    expect(page).toContain("Ihre Bestellung ist bei uns eingegangen.");
    expect(page).not.toMatch(/Küche|Fertig|Status/);
  });

  // a page of a shop's own that shows no state itself
  it("is a fact of the order details without the state above", async () => {
    const wrapper = await mountSuspended(DetailPreset, {
      props: { order: sampleOrder },
    });
    const facts = wrapper.findAll("dl > div").map((fact) => fact.text());
    expect(facts).toContain("StatusOffen");
  });
});
