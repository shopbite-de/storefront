import {
  mockNuxtImport,
  mountSuspended,
  registerEndpoint,
} from "@nuxt/test-utils/runtime";
import { flushPromises } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Confirmation from "~/components/Order/Confirmation.vue";
import PaymentFailed from "~/pages/bestellung/[id]/fehler.vue";

// A hotspot's login page answers every request with 200: no order page takes
// it for the order, says it could not be loaded, and nothing throws.
const mocks = vi.hoisted(() => ({ order: vi.fn() }));
registerEndpoint("/api/orders/order-1", () => mocks.order());
registerEndpoint("/api/checkout/payment-methods", () => []);
mockNuxtImport("useRoute", () => () => ({
  params: { id: "order-1" },
  path: "/bestellung/order-1",
  query: {},
  meta: {},
}));

const PAGES = {
  "after the order": () =>
    mountSuspended(Confirmation, {
      props: { orderId: "order-1", kind: "success" },
    }),
  "of the order": () =>
    mountSuspended(Confirmation, { props: { orderId: "order-1" } }),
  "of the account": () =>
    mountSuspended(Confirmation, {
      props: { orderId: "order-1", withOrderAgain: true },
    }),
  "of a failed payment": () => mountSuspended(PaymentFailed),
};

describe("an answer that is not the order", () => {
  const thrown = vi.fn();
  beforeEach(() => {
    thrown.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation((...said) => {
      if (/Unhandled error/.test(said.join(" "))) thrown(...said);
    });
    process.on("unhandledRejection", thrown);
  });
  afterEach(() => {
    process.off("unhandledRejection", thrown);
    vi.restoreAllMocks();
  });

  it.each(
    Object.keys(PAGES).flatMap((page) =>
      [
        ["a login page", "<html>Log in</html>"],
        ["another order", { id: "order-2" }],
      ].map(([name, answer]) => [page, name, answer] as const),
    ),
  )("is a failed load on the page %s: %s", async (name, _, answer) => {
    mocks.order.mockReturnValue(answer);
    const page = await PAGES[name as keyof typeof PAGES]();
    await vi.waitFor(() =>
      expect(page.get('[role="alert"]').text()).toContain(
        "Die Bestellung konnte nicht geladen werden.",
      ),
    );
    await flushPromises();
    expect(page.text()).not.toContain("wird geladen");
    expect(thrown).not.toHaveBeenCalled();
  });
});
