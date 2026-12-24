import { describe, it, expect, vi, beforeEach } from "vitest";
import { mountSuspended, mockNuxtImport } from "@nuxt/test-utils/runtime";
import PaymentAndDelivery from "~/components/Checkout/PaymentAndDelivery.vue";
import type { VueWrapper } from "@vue/test-utils";
import { ref } from "vue";

const {
  mockSetPaymentMethod,
  mockSetShippingMethod,
  mockRefreshCart,
  mockEnsureAvailableCheckoutMethods,
} = vi.hoisted(() => ({
  mockSetPaymentMethod: vi.fn(),
  mockSetShippingMethod: vi.fn(),
  mockRefreshCart: vi.fn(),
  mockEnsureAvailableCheckoutMethods: vi.fn(),
}));

// Shared so tests can simulate the session's methods changing.
// Only read lazily inside the composable factory, after module init.
const selection = ref({ shippingMethodId: "sm1", paymentMethodId: "pm1" });

const payment = (id: string, name: string) => ({
  id,
  name,
  description: null,
  media: null,
  redirects: false,
  preferred: false,
});

// the checkout's methods from the BFF (ADR 0001, step 5)
mockNuxtImport("useCheckoutMethods", () => () => ({
  selection,
  shown: selection,
  isSaving: () => false,
  paymentMethods: ref([
    payment("pm1", "Payment 1"),
    payment("pm2", "Payment 2"),
  ]),
  selectPaymentMethod: mockSetPaymentMethod,
  selectShippingMethod: mockSetShippingMethod,
  loadPaymentMethods: vi.fn(),
  arePaymentMethodsOutdated: ref(false),
  rulesChange: ref(0),
  selectedPaymentMethod: ref(null),
  paymentReplacement: ref(null),
  followRules: vi.fn().mockResolvedValue(undefined),
  refreshSelection: vi.fn(),
}));

mockNuxtImport("useShippingMethodChoice", () => () => ({
  methods: ref([
    { id: "sm1", name: "Shipping 1" },
    { id: "sm2", name: "Shipping 2" },
  ]),
  load: vi.fn(),
}));

mockNuxtImport("useCartData", () => () => ({
  refresh: mockRefreshCart,
}));

mockNuxtImport("useCheckoutMethodGuard", () => () => ({
  ensureAvailableCheckoutMethods: mockEnsureAvailableCheckoutMethods,
  ensureAvailableShippingMethod: vi.fn(),
  ensureAvailablePaymentMethod: vi.fn(),
  isShippingMethodBlocked: ref(false),
  isPaymentMethodBlocked: ref(false),
  isResolving: ref(false),
}));

const radio = (wrapper: VueWrapper, id: string) =>
  wrapper.get(`[role="radio"][value="${id}"]`);
const chosen = (wrapper: VueWrapper, id: string) =>
  radio(wrapper, id).attributes("aria-checked");

describe("PaymentAndDelivery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    selection.value = { shippingMethodId: "sm1", paymentMethodId: "pm1" };
  });

  it("resolves blocked checkout methods after loading the methods", async () => {
    await mountSuspended(PaymentAndDelivery);
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(mockEnsureAvailableCheckoutMethods).toHaveBeenCalledTimes(1);
  });

  it("syncs the radio when the session payment method changes without re-setting it", async () => {
    const wrapper = await mountSuspended(PaymentAndDelivery);

    selection.value = { ...selection.value, paymentMethodId: "pm2" };
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(chosen(wrapper, "pm2")).toBe("true");
    expect(mockSetPaymentMethod).not.toHaveBeenCalled();
  });

  it("syncs the radio when the session shipping method changes without re-setting it", async () => {
    const wrapper = await mountSuspended(PaymentAndDelivery);

    selection.value = { ...selection.value, shippingMethodId: "sm2" };
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(chosen(wrapper, "sm2")).toBe("true");
    expect(mockSetShippingMethod).not.toHaveBeenCalled();
  });

  it("renders correctly", async () => {
    const wrapper = await mountSuspended(PaymentAndDelivery);
    expect(wrapper.exists()).toBeTruthy();
    expect(wrapper.text()).toContain("Zahlungsarten");
    expect(wrapper.text()).toContain("Versandarten");
  });

  it("updates payment method when changed", async () => {
    const wrapper = await mountSuspended(PaymentAndDelivery);

    await radio(wrapper, "pm2").trigger("click");
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(mockSetPaymentMethod).toHaveBeenCalledWith("pm2");
  });

  it("updates shipping method and checks the cart when changed", async () => {
    const wrapper = await mountSuspended(PaymentAndDelivery);
    await new Promise((resolve) => setTimeout(resolve, 50));
    mockEnsureAvailableCheckoutMethods.mockClear();

    await radio(wrapper, "sm2").trigger("click");
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(mockSetShippingMethod).toHaveBeenCalledWith("sm2");
    // it loads the cart and replaces a payment method ruled out now
    expect(mockEnsureAvailableCheckoutMethods).toHaveBeenCalledOnce();
  });

  it("renders help buttons with correct links", async () => {
    const wrapper = await mountSuspended(PaymentAndDelivery);
    const helpButtons = wrapper.findAll('a[href="/zahlung-und-versand"]');
    expect(helpButtons.length).toBe(2);
  });
});
