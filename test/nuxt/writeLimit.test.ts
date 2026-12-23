import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerEndpoint } from "@nuxt/test-utils/runtime";
import type { Address, GuestDetails } from "../../shared/domain";

/**
 * A write from the browser that gets no answer ends after a fixed time and
 * lets the later writes go on (#605): a connection that died without an
 * error settles no `fetch`.
 */
const never = () => new Promise(() => {});
for (const path of [
  "/api/cart/lines",
  "/api/cart/lines/line-1",
  "/api/cart/vouchers",
  "/api/cart/vouchers/CODE",
  "/api/checkout/selection",
  "/api/checkout/guest",
  "/api/checkout/orderer/addresses/a-1",
  "/api/checkout/orders",
  "/api/orders/o-1/payment",
  "/api/account/login",
  "/api/account/addresses/a-1",
  "/api/contact",
]) {
  for (const method of ["POST", "PATCH", "DELETE"] as const) {
    registerEndpoint(path, { method, handler: never });
  }
}
registerEndpoint("/api/cart", () => ({ lines: [], messages: [] }));

const line = {
  dishId: "d-1",
  variantId: null,
  extraIds: [],
  removedIngredientIds: [],
  quantity: 1,
};

/** Whether a promise has settled, in either way. */
function watched(promise: Promise<unknown>) {
  const state = { settled: false };
  const done = () => {
    state.settled = true;
  };
  promise.then(done, done);
  return state;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a write without an answer", () => {
  it.each<[string, number, () => Promise<unknown>]>([
    ["a dish added", 60, () => useCartMutations().addLine(line)],
    ["a line removed", 60, () => useCartMutations().removeLine("line-1")],
    [
      "a voucher",
      60,
      () => {
        const { voucherCode, applyVoucher } = useVoucherCode();
        voucherCode.value = "CODE";
        return applyVoucher();
      },
    ],
    ["a voucher removed", 60, () => useVoucherCode().removeVoucher("CODE")],
    [
      "the guest's details",
      60,
      () => useCheckoutOrderer().registerGuest({} as GuestDetails),
    ],
    [
      "an address of the checkout",
      60,
      () => useCheckoutOrderer().updateAddress({ id: "a-1" } as Address),
    ],
    ["a login", 60, () => useCustomer().login("max@example.com", "secret")],
    [
      "an address of the account",
      60,
      () => useAccountAddresses().remove("a-1"),
    ],
    ["the payment retry", 90, () => useOrder("o-1").retryPayment(null)],
  ])("%s ends after its limit of %i s", async (_, seconds, write) => {
    const state = watched(write());
    const next = vi.fn().mockResolvedValue("sent");
    const later = queuedWrite(next);
    await vi.advanceTimersByTimeAsync((seconds - 1) * 1000);
    expect(state.settled).toBe(false);
    expect(next).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);
    await vi.waitFor(() => expect(state.settled).toBe(true));
    expect(await later).toBe("sent");
  });

  // the server answers for an order that got lost (`order_status_unknown`)
  it("is no reason to give up the order request", async () => {
    // last in this file's queue: nothing waits behind it
    const state = watched(
      usePlaceOrder().placeOrder({
        wishedTime: { date: "2026-12-22", time: "19:15" },
      }),
    );
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(state.settled).toBe(false);
  });
});

describe("answeredWithin", () => {
  it("aborts the request and rejects, also while the body is read", async () => {
    let signal: AbortSignal | undefined;
    const answer = answeredWithin(1000, async (given) => {
      signal = given;
      return never();
    });
    const failed = expect(answer).rejects.toMatchObject({
      name: "TimeoutError",
    });
    await vi.advanceTimersByTimeAsync(1000);
    await failed;
    expect(signal?.aborted).toBe(true);
  });

  it("leaves an answer in time alone", async () => {
    let signal: AbortSignal | undefined;
    await answeredWithin(1000, async (given) => {
      signal = given;
    });
    await vi.advanceTimersByTimeAsync(2000);
    expect(signal?.aborted).toBe(false);
  });
});
