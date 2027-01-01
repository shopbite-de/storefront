import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { computed, ref } from "vue";
import { useShippingLeadTime } from "~/composables/useShippingLeadTime";

// The checkout's time choice follows the selected shipping method
// (shopbite#6).
const DELIVERY = "0190a3b0c1d27e0f8a9b0c1d2e3f4a5b";
const PICKUP = "0190a3b0c1d27e0f8a9b0c1d2e3f4a5c";

const { selected } = vi.hoisted(() => ({
  selected: {
    current: null as null | { value: unknown },
  },
}));

// the selected methods come from the BFF (ADR 0001, step 5)
mockNuxtImport("useCheckoutMethods", () => () => ({
  selection: computed(() =>
    selected.current?.value
      ? {
          shippingMethodId: (selected.current.value as { id: string }).id,
          paymentMethodId: null,
        }
      : null,
  ),
}));

const configData = ref<unknown>(null);
mockNuxtImport(
  "useAsyncData",
  () => (_key: string, fetcher: () => Promise<unknown>) => ({
    data: configData,
    refresh: async () => {
      configData.value = await fetcher();
    },
  }),
);

describe("useShippingLeadTime", () => {
  beforeEach(() => {
    configData.value = null;
    selected.current = ref({ id: DELIVERY, name: "Lieferung" });
  });

  it("switches between delivery and pickup with the shipping method", async () => {
    configData.value = [
      { id: DELIVERY, fulfillment: "delivery", leadTime: { minutes: 45 } },
      { id: PICKUP, fulfillment: "pickup", leadTime: { minutes: 20 } },
    ];

    const { fulfillment, leadTime } = useShippingLeadTime();
    expect(fulfillment.value).toBe("delivery");
    expect(leadTime.value).toBe(45);

    selected.current!.value = { id: PICKUP, name: "Abholung" };
    expect(fulfillment.value).toBe("pickup");
    expect(leadTime.value).toBe(20);
  });

  it("defaults to delivery without a lead time before the shipping methods are loaded", () => {
    const { fulfillment, leadTime } = useShippingLeadTime();
    expect(fulfillment.value).toBe("delivery");
    expect(leadTime.value).toBeNull();
  });

  it("goes by the cart's method until the selection has answered (#745)", () => {
    configData.value = [
      { id: DELIVERY, fulfillment: "delivery", leadTime: { minutes: 45 } },
      { id: PICKUP, fulfillment: "pickup", leadTime: { minutes: 20 } },
    ];
    selected.current!.value = null;
    const cart = useState<unknown>("cart");
    const { fulfillment, leadTime, isMethodKnown } = useShippingLeadTime();
    expect(isMethodKnown.value).toBe(false);
    cart.value = { shippingMethodId: PICKUP };
    expect(isMethodKnown.value).toBe(true);
    expect(fulfillment.value).toBe("pickup");
    expect(leadTime.value).toBe(20);
    selected.current!.value = { id: DELIVERY };
    expect(leadTime.value).toBe(45);
    cart.value = null;
  });

  it("knows a method without a lead time, but not before they are loaded", () => {
    const { leadTime, isMethodKnown } = useShippingLeadTime();
    expect(isMethodKnown.value).toBe(false);
    configData.value = [
      { id: DELIVERY, fulfillment: "delivery", leadTime: null },
    ];
    expect(leadTime.value).toBeNull();
    expect(isMethodKnown.value).toBe(true);
  });
});
