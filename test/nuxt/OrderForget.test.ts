import {
  mockNuxtImport,
  mountSuspended,
  registerEndpoint,
} from "@nuxt/test-utils/runtime";
import { flushPromises } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import Confirmation from "~/components/Order/Confirmation.vue";

/**
 * A guest's order the shop itself has forgotten the guest of (#700): the
 * header offers no logout then, so the order's page does.
 */
const eur = (amount: number) => ({ amount, currency: "EUR" });
const address = {
  id: "address-1",
  firstName: "Max",
  lastName: "Muster",
  street: "Weg 1",
  postalCode: "12345",
  city: "Musterstadt",
  country: "DE",
};
const ORDER = {
  id: "order-1",
  number: "10042",
  placedAt: "2026-12-17T17:00:00.000Z",
  status: "open",
  paymentStatus: "open",
  fulfillment: "delivery",
  wishedTime: null,
  shippingMethod: { id: "delivery", name: "Lieferung" },
  paymentMethod: { id: "cash", name: "Bar" },
  lines: [],
  discounts: [],
  subtotal: eur(1700),
  shippingCosts: eur(0),
  total: eur(1700),
  taxes: [],
  taxIncluded: true,
  billingAddress: address,
  deliveryAddress: address,
  email: "max@example.com",
  note: null,
};
const mocks = vi.hoisted(() => ({ order: vi.fn(), logout: vi.fn() }));
const isLoggedIn = ref(false);
registerEndpoint("/api/orders/order-1", () => mocks.order());
mockNuxtImport("useCustomer", () => () => ({
  isLoggedIn,
  logout: mocks.logout,
}));

const BUTTON = "Auf diesem Gerät nicht mehr anzeigen";

describe("hiding a guest's order on this device", () => {
  let page: Awaited<ReturnType<typeof mountSuspended>>;
  beforeEach(() => {
    isLoggedIn.value = false;
    mocks.order.mockReset();
    mocks.logout.mockReset().mockResolvedValue(undefined);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    page.unmount();
    vi.restoreAllMocks();
  });
  async function open(values: object, kind: "success" | "detail" = "detail") {
    mocks.order.mockReturnValue({ ...ORDER, ...values });
    page = await mountSuspended(Confirmation, {
      props: { orderId: "order-1", kind },
      attachTo: document.body,
    });
    await vi.waitFor(() => expect(page.text()).toContain("10042"));
    await flushPromises();
  }
  const button = () =>
    page
      .findAll("button")
      .find((found: { text(): string }) => found.text() === BUTTON);

  it("is not offered while the shop knows the guest", async () => {
    await open({});
    expect(button()).toBeUndefined();
  });

  it("is not offered to a customer who is logged in", async () => {
    isLoggedIn.value = true;
    await open({ isKeptInBrowser: true });
    expect(button()).toBeUndefined();
  });

  it.each(["detail", "success"] as const)(
    "logs out and shows a confirmation instead of the order (%s)",
    async (kind) => {
      await open({ isKeptInBrowser: true }, kind);
      await button()!.trigger("click");
      await vi.waitFor(() =>
        expect(page.text()).toContain(
          "Ihre Bestellung wird auf diesem Gerät nicht mehr angezeigt.",
        ),
      );
      await flushPromises();
      expect(mocks.logout).toHaveBeenCalledTimes(1);
      expect(page.text()).not.toMatch(/10042|max@example.com|Muster|17,00/);
      expect(button()).toBeUndefined();
      expect(document.activeElement?.getAttribute("role")).toBe("status");
      expect(document.activeElement?.textContent).toContain("nicht mehr");
      // nobody asks for the order's state any more
      const asked = mocks.order.mock.calls.length;
      document.dispatchEvent(new Event("visibilitychange"));
      await flushPromises();
      expect(mocks.order).toHaveBeenCalledTimes(asked);
    },
  );

  it("keeps the order and says so when the shop does not answer", async () => {
    mocks.logout.mockRejectedValueOnce(new Error("no answer"));
    await open({ isKeptInBrowser: true });
    await button()!.trigger("click");
    await vi.waitFor(() =>
      expect(page.get('[role="alert"]').text()).toContain(
        "Das hat nicht geklappt.",
      ),
    );
    expect(page.text()).toContain("10042");
    await button()!.trigger("click");
    await vi.waitFor(() =>
      expect(page.text()).toContain("nicht mehr angezeigt"),
    );
  });
});
