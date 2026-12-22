import { describe, expect, it } from "vitest";
import { answerOrder } from "../../app/utils/answerOrder";

describe("the order of answers", () => {
  it("counts answers that arrive in the order of their requests", () => {
    const order = answerOrder();
    const first = order.ask();
    const second = order.ask();
    expect(first()).toBe(true);
    expect(second()).toBe(true);
  });

  it("drops an answer after a newer one", () => {
    const order = answerOrder();
    const first = order.ask();
    const second = order.ask();
    expect(second()).toBe(true);
    expect(first()).toBe(false);
  });

  it("drops every running request once something newer is known", () => {
    const order = answerOrder();
    const running = order.ask();
    order.outdate();
    expect(running()).toBe(false);
    expect(order.ask()()).toBe(true);
  });
});
