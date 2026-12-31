import { beforeEach, describe, expect, it, vi } from "vitest";
import { mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { getQuery, readBody, type H3Event } from "h3";
import CartQuickView from "~/components/Cart/QuickView.vue";
import CheckoutPage from "~/pages/bestellung/kasse.vue";
import type { Cart, CartAnswer, CartLine, Reorder } from "../../shared/domain";
import { cart, cartLine } from "../support/cart";
import { eur } from "../support/dishes";

/**
 * What the shop changed in the cart (#660), from the answers of the BFF to
 * the cart the guest sees: the real cart, writes and storage.
 */
const { backend } = vi.hoisted(() => ({
  backend: {
    lines: [] as unknown[],
    revision: 1,
    /** What the backend allows of any dish. */
    most: Infinity,
    /** The browser gets no answer to "order again". */
    isUnheard: false,
    /** Names the process of the server; another one after a restart. */
    process: "p",
    /** What the menu no longer has; null: it does not answer. */
    unavailable: [] as string[] | null,
    asked: [] as unknown[],
  },
}));

const answer = (
  follows = `${backend.process}:r${backend.revision}`,
): CartAnswer => ({
  ...cart({ lines: backend.lines as CartLine[] }),
  revision: `${backend.process}:r${backend.revision}`,
  follows,
});

registerEndpoint("/api/cart", () => answer());
registerEndpoint("/api/cart/unavailable", (event: H3Event) => {
  backend.asked.push(getQuery(event).dish);
  if (!backend.unavailable) throw createError({ statusCode: 503 });
  return backend.unavailable;
});
registerEndpoint("/api/cart/lines/a", {
  method: "PATCH",
  handler: async (event: H3Event) => {
    const { quantity } = await readBody<{ quantity: number }>(event);
    const before = `p:r${backend.revision++}`;
    backend.lines = [pizza(Math.min(quantity, backend.most))];
    return answer(before);
  },
});

/** One more of `a`, as the earlier order has it. */
registerEndpoint("/api/account/orders/order-1/again", {
  method: "POST",
  handler: () => {
    const before = `p:r${backend.revision++}`;
    const [first, ...others] = backend.lines as CartLine[];
    backend.lines = [pizza(first!.quantity + 1), ...others];
    if (backend.isUnheard) {
      throw createError({
        statusCode: 503,
        data: { code: "backend_unavailable" },
      });
    }
    return {
      orderNumber: "10042",
      cart: answer(before),
      lines: [
        { id: "line-1", dishId: "a", quantity: 1, added: 1, changed: [] },
      ],
      isUnsettled: false,
    } as unknown as Reorder;
  },
});

const pizza = (quantity: number, id = "a") =>
  cartLine({
    id,
    quantity,
    totalPrice: eur(700 * quantity),
    configuration: { ...cartLine().configuration, dishId: id },
  });
const PIZZA = "„Pizza Margherita“";

/** A reload: the tab forgets everything but what the browser keeps. */
async function reload() {
  // another visit of the page: its own memory of the cart is of no use
  useCartData().setCart(cart() as Cart);
  localStorage.setItem("shopbite-cart-seen", kept);
  useState("cart-changes").value = [];
}
let kept = "";
const leave = () => {
  kept = localStorage.getItem("shopbite-cart-seen") ?? "";
};

const mountCart = () =>
  mountSuspended(CartQuickView, {
    attachTo: document.body,
    global: { stubs: { LazyCartUpsell: true } },
  });

beforeEach(async () => {
  localStorage.clear();
  useState("cart-changes").value = [];
  backend.most = Infinity;
  backend.isUnheard = false;
  backend.process = "p";
  backend.unavailable = [];
  backend.asked = [];
  backend.revision++;
  backend.lines = [pizza(5)];
  await useCartData().refresh();
});

describe("a dish whose stock drops", () => {
  it("is told in the shop's words, in a region that was there before", async () => {
    const wrapper = await mountCart();
    const region = wrapper.get('[role="status"]');
    expect(region.text()).toBe("");
    // a region is read out only when its text comes a moment after it
    await new Promise((resolve) => setTimeout(resolve, 350));

    backend.lines = [pizza(3)];
    await useCartData().refresh();
    await vi.waitFor(() =>
      expect(region.text()).toContain(`${PIZZA}: Die Menge ist jetzt 3`),
    );
    // seen at the dish, below its stepper
    const row = wrapper.get(".cart-item");
    expect(row.text()).toContain("Die Menge ist jetzt 3");
    expect(row.text()).toContain("Verstanden");
    wrapper.unmount();
  });

  it("leaves its place to the message, each with a button of its own", async () => {
    backend.lines = ["a", "b", "c", "d"].map((id) => pizza(1, id));
    // a dish the guest has just seen, not one the shop brought
    localStorage.clear();
    await useCartData().refresh();
    const wrapper = await mountCart();
    const rows = () =>
      wrapper
        .findAll("h3, [aria-describedby]")
        .map((element) => (element.element.tagName === "H3" ? "dish" : "gone"));
    backend.lines = ["a", "c"].map((id) => pizza(1, id));
    await useCartData().refresh();
    await vi.waitFor(() =>
      expect(rows()).toEqual(["dish", "gone", "dish", "gone"]),
    );

    const [first] = wrapper
      .findAll("button")
      .filter((button) => button.text() === "Verstanden");
    first!.element.focus();
    await first!.trigger("click");
    await vi.waitFor(() => expect(rows()).toEqual(["dish", "dish", "gone"]));
    wrapper.unmount();
  });

  it("is told above the empty cart when it was the last one", async () => {
    const wrapper = await mountCart();
    backend.lines = [];
    await useCartData().refresh();
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(`${PIZZA} ist leider nicht mehr`),
    );
    expect(wrapper.text()).toContain("Der Warenkorb ist noch leer.");
    wrapper.unmount();
  });

  it("is told after a reload, also when it dropped in between", async () => {
    leave();
    await reload();
    backend.lines = [pizza(2)];
    await useCartData().refresh();
    expect(useCartChanges().changes.value).toMatchObject([
      { code: "quantity_adjusted", quantity: 2 },
    ]);
    // unread: the next reload tells it again
    leave();
    await reload();
    await useCartData().refresh();
    expect(useCartChanges().changes.value).toHaveLength(1);
  });

  it("stays until the guest has read it, and the focus stays in the cart", async () => {
    const wrapper = await mountCart();
    backend.lines = [pizza(3)];
    await useCartData().refresh();
    await useCartData().refresh();
    const read = await vi.waitFor(() =>
      wrapper
        .findAll("button")
        .find((button) => button.text() === "Verstanden")!,
    );
    read.element.focus();
    await read.trigger("click");
    // the name of the same dish: a second Enter changes nothing
    expect(focused()).toBe("Pizza Margherita (a)");
    await nextTick();
    expect(wrapper.text()).not.toContain("Die Menge ist jetzt");
    await useCartData().refresh();
    expect(useCartChanges().changes.value).toEqual([]);
    wrapper.unmount();
  });

  it("is told when the guest asks for more than there is", async () => {
    backend.most = 6;
    await useCartMutations().setQuantity("a", 8);
    expect(useCartChanges().changes.value).toMatchObject([
      { code: "quantity_adjusted", quantity: 6 },
    ]);
  });
});

it("says nothing about the guest's own quantity", async () => {
  await useCartMutations().setQuantity("a", 2);
  expect(useCartData().lines.value[0]?.quantity).toBe(2);
  expect(useCartChanges().changes.value).toEqual([]);
  await useCartData().refresh();
  expect(useCartChanges().changes.value).toEqual([]);
});

it("says nothing about what another tab did", async () => {
  backend.revision++;
  backend.lines = [pizza(1)];
  await useCartData().refresh();
  expect(useCartChanges().changes.value).toEqual([]);
});

it("does not repeat what the backend says of the same change", async () => {
  const { setCart, messages } = useCartData();
  setCart(
    cart({
      messages: [
        {
          code: "quantity_adjusted",
          severity: "warning",
          text: "the backend's text",
          subjectId: "a",
        },
      ],
    }),
  );
  expect(messages.value).toEqual([]);
});

it("works without storage", async () => {
  const blocked = vi
    .spyOn(Storage.prototype, "getItem")
    .mockImplementation(() => {
      throw new Error("blocked");
    });
  const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("full");
  });
  backend.lines = [pizza(3)];
  await useCartData().refresh();
  expect(useCartChanges().changes.value).toHaveLength(1);
  blocked.mockRestore();
  full.mockRestore();
});

describe("an earlier order put into the cart again", () => {
  const orderAgain = () => useOrderAgain("order-1").orderAgain();

  beforeEach(async () => {
    backend.lines = [pizza(5), pizza(1, "b")];
    localStorage.clear();
    await useCartData().refresh();
  });

  it("is the guest's own change, what else has gone is told", async () => {
    backend.lines = [pizza(5)];
    await orderAgain();
    expect(useCartData().lines.value[0]?.quantity).toBe(6);
    expect(useCartChanges().changes.value).toMatchObject([
      { code: "dish_unavailable", subjectId: "b" },
    ]);
  });

  it("is the guest's own change without an answer too, and at the next press", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    backend.isUnheard = true;
    await orderAgain();
    await vi.waitFor(() =>
      expect(useCartData().lines.value[0]?.quantity).toBe(6),
    );
    expect(useCartChanges().changes.value).toEqual([]);
    backend.isUnheard = false;
    await orderAgain();
    expect(useCartData().lines.value[0]?.quantity).toBe(7);
    expect(useCartChanges().changes.value).toEqual([]);
    // told again from here on
    backend.lines = [pizza(7)];
    await useCartData().refresh();
    expect(useCartChanges().changes.value).toHaveLength(1);
  });
});

/** Every order of the entries. */
const ordersOf = <T>(entries: readonly T[]): T[][] =>
  entries.length
    ? entries.flatMap((entry, index) =>
        ordersOf(entries.filter((_, at) => at !== index)).map((rest) => [
          entry,
          ...rest,
        ]),
      )
    : [[]];

/** The cart holds these; then some of them sell out at once. */
async function sellOut(gone: string[], of = ["a", "b", "c", "d", "e"]) {
  localStorage.clear();
  backend.lines = of.map((id) => pizza(1, id));
  await useCartData().refresh();
  backend.lines = of
    .filter((id) => !gone.includes(id))
    .map((id) => pizza(1, id));
  await useCartData().refresh();
}

describe("messages read one after the other", () => {
  it.each([["ab"], ["ac"], ["ce"], ["abd"], ["bcd"], ["ace"], ["abcde"]])(
    "leave the others at the place of their dish, in any order: %s gone",
    async (ids) => {
      const gone = [...ids];
      const { changes, forget } = useCartChanges();
      for (const order of ordersOf(gone)) {
        await sellOut(gone);
        const left = ["a", "b", "c", "d", "e"];
        for (const id of order) {
          forget(id);
          left.splice(left.indexOf(id), 1);
          expect(
            cartRows(useCartData().lines.value, changes.value).map(
              (row) => row.id,
            ),
            `after ${id} of ${order.join()}`,
          ).toEqual(left);
        }
      }
    },
  );

  it("leave the second one in its place in the cart", async () => {
    await sellOut(["a", "c"]);
    const wrapper = await mountCart();
    const rows = () =>
      [
        ...wrapper.get("h3").element.closest(".cart-item")!.parentElement!
          .children,
      ]
        .map((row) => (row.matches(".cart-item") ? "dish" : "gone"))
        .join();
    expect(rows()).toBe("gone,dish,gone,dish,dish");
    await readNext(wrapper);
    expect(rows()).toBe("dish,gone,dish,dish");
    wrapper.unmount();
  });
});

type Wrapper = Awaited<ReturnType<typeof mountCart>>;
/** Presses the first "Verstanden", or the one that has the focus. */
async function readNext(wrapper: Wrapper) {
  const buttons = wrapper
    .findAll("button")
    .filter((button) => button.text() === "Verstanden");
  const button =
    buttons.find(({ element }) => element === document.activeElement) ??
    buttons[0]!;
  button.element.focus();
  await button.trigger("click");
  await nextTick();
}

/** What has the focus: a dish's name with its place, a message, the cart. */
function focused(): string {
  const element = document.activeElement as HTMLElement;
  if (element.matches("h3")) {
    const names = [...document.querySelectorAll(".cart-item h3")];
    const line = useCartData().lines.value[names.indexOf(element)]!;
    return `${element.textContent!.trim()} (${line.id})`;
  }
  if (element.matches("button")) {
    const about = element.getAttribute("aria-describedby");
    const text = about && document.getElementById(about)?.textContent?.trim();
    return `${element.textContent!.trim() || element.getAttribute("aria-label")}: ${text}`;
  }
  return element.tagName;
}

describe("the focus after a message was read with the keyboard", () => {
  it.each<[string, string[], RegExp, ("last" | "all")?]>([
    ["the next message", ["a", "c"], /^Verstanden: „Pizza/],
    [
      "the message before, when none follows",
      ["a", "e"],
      /^Verstanden: „Pizza/,
      "last",
    ],
    ["the dish that follows", ["b"], /^Pizza Margherita \(c\)$/],
    ["the dish before, when none follows", ["e"], /^Pizza Margherita \(d\)$/],
    ["the cart, when it is empty", ["a", "b", "c", "d", "e"], /^DIV$/, "all"],
  ])("goes to %s", async (_, gone, target, read) => {
    await sellOut(gone);
    const wrapper = await mountCart();
    if (read === "last") {
      wrapper
        .findAll("button")
        .filter((button) => button.text() === "Verstanden")
        .at(-1)!
        .element.focus();
    }
    for (let left = read === "all" ? gone.length : 1; left; left--) {
      await readNext(wrapper);
      // on the way there never on a button that changes the cart
      expect(focused()).toMatch(left > 1 ? /^Verstanden: / : target);
    }
    expect(wrapper.element.contains(document.activeElement)).toBe(true);
    wrapper.unmount();
  });

  it("goes from a dish with a lowered quantity to the next message", async () => {
    localStorage.clear();
    backend.lines = [pizza(3), pizza(1, "b"), pizza(1, "c")];
    await useCartData().refresh();
    backend.lines = [pizza(2), pizza(1, "b")];
    await useCartData().refresh();
    const wrapper = await mountCart();
    await readNext(wrapper);
    expect(focused()).toMatch(/^Verstanden: „Pizza.*nicht mehr/);
    await readNext(wrapper);
    expect(focused()).toBe("Pizza Margherita (b)");
    expect(useCartData().lines.value).toHaveLength(2);
    wrapper.unmount();
  });

  it("goes to the heading of the emptied checkout, and a held key reads one", async () => {
    await sellOut(["a", "b"], ["a", "b"]);
    const wrapper = await mountSuspended(CheckoutPage, {
      attachTo: document.body,
    });
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain("nicht mehr verfügbar"),
    );
    wrapper.get("button").element.focus();
    await wrapper.get("button").trigger("keydown", { key: "Enter" });
    await readNext(wrapper as unknown as Wrapper);
    expect(focused()).toMatch(/^Verstanden: „Pizza/);
    const held = new KeyboardEvent("keydown", {
      key: "Enter",
      repeat: true,
      bubbles: true,
      cancelable: true,
    });
    document.activeElement!.dispatchEvent(held);
    expect(held.defaultPrevented).toBe(true);
    await readNext(wrapper as unknown as Wrapper);
    expect(focused()).toBe("H1");
    wrapper.unmount();
  });
});

describe("a cart from weeks ago, the server restarted since", () => {
  const comeBack = async (lines: CartLine[]) => {
    leave();
    await reload();
    backend.process = "q";
    backend.lines = lines;
    const wrapper = await mountCart();
    await useCartData().refresh();
    return wrapper;
  };

  beforeEach(async () => {
    backend.lines = [pizza(1), pizza(1, "b")];
    localStorage.clear();
    await useCartData().refresh();
  });

  it("names the new price of a dish and the dish that is gone", async () => {
    backend.unavailable = ["b"];
    const wrapper = await comeBack([{ ...pizza(1), unitPrice: eur(750) }]);
    await vi.waitFor(() => {
      const told = wrapper.get('[role="status"]').text().replace(/\s+/g, " ");
      expect(told).toContain(`${PIZZA} kostet jetzt 7,50 € statt`);
      expect(told).toContain("ist leider nicht mehr verfügbar");
    });
    expect(backend.asked).toEqual(["b"]);
    wrapper.unmount();
  });

  it.each([
    ["the menu still has", []],
    ["the menu cannot tell about", null],
  ])("says nothing of a missing dish %s", async (_, unavailable) => {
    backend.unavailable = unavailable;
    const wrapper = await comeBack([pizza(1)]);
    expect(backend.asked).toEqual(["b"]);
    expect(useCartData().cart.value?.lines).toHaveLength(1);
    expect(useState("cart-changes").value).toEqual([]);
    wrapper.unmount();
  });

  it("asks nothing when no dish is missing", async () => {
    const wrapper = await comeBack([pizza(1), pizza(1, "b")]);
    expect(backend.asked).toEqual([]);
    wrapper.unmount();
  });
});
