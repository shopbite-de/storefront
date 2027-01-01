import { expect, type Locator, type Page } from "@playwright/test";
import { Given, Then, When } from "./fixtures";
import { gotoHydrated, hold, orderCard, scrollTo } from "../support/storefront";

/** Where the page was scrolled to before a press. */
const scrolledTo = new WeakMap<Page, number>();
const scrollY = (page: Page) => page.evaluate(() => window.scrollY);

const quantities = (page: Page) =>
  orderCard(page).getByRole("group", { name: /^Menge / });
const removal = (scope: Locator, name: string) =>
  scope.getByRole("button", { name: `${name} entfernen` });

/** Its name: read out, and no key pressed there changes the cart (#733). */
async function expectNameFocused(page: Page, index: number) {
  const group = await quantities(page).nth(index).getAttribute("aria-label");
  const name = orderCard(page).getByRole("heading", {
    name: group!.replace(/^Menge /, ""),
    exact: true,
  });
  await expect(name).toBeFocused();
  // the guest sees where the focus is
  await expect(name).toHaveCSS("outline", /^3px solid /);
}

async function expectRoomAroundFocus(page: Page) {
  // time for a smooth scroll
  await page.waitForTimeout(500);
  const room = await page.evaluate(() => {
    const name = document.activeElement!.getBoundingClientRect();
    const header = document.querySelector("header")!.getBoundingClientRect();
    return Math.min(name.top - header.bottom, innerHeight - name.bottom);
  });
  // its ring is 3 px, 2 px away from it
  expect(room, "room around the focus").toBeGreaterThanOrEqual(5);
}

async function pressEnter(page: Page, button: Locator) {
  await button.focus();
  await page.keyboard.press("Enter");
}

/** Holds Enter down on a button until `done`, and some repeats longer. */
async function holdEnter(
  page: Page,
  button: Locator,
  done: () => Promise<boolean>,
) {
  await button.focus();
  for (let after = 0, i = 0; after < 10 && i < 300; i++) {
    // again without `up` it is a repeat, as of a key held down
    await page.keyboard.down("Enter");
    await page.waitForTimeout(20);
    if (await done()) after++;
  }
  await page.keyboard.up("Enter");
  expect(await done()).toBe(true);
  await page.waitForLoadState("networkidle");
}

// --- the cart

When(
  "I remove {string} from my order with the keyboard",
  async ({ page }, name: string) => {
    const button = removal(orderCard(page), name);
    await pressEnter(page, button);
    await expect(button).toHaveCount(0);
  },
);

When(
  "I remove the last dish of the list from my order with the keyboard",
  async ({ page }) => {
    const count = await quantities(page).count();
    await pressEnter(
      page,
      quantities(page)
        .last()
        .getByRole("button", { name: / entfernen$/ }),
    );
    await expect(quantities(page)).toHaveCount(count - 1);
  },
);

Then("the dish after it in my order has the focus", async ({ page }) => {
  // the second of three went away: the third is the second now
  await expectNameFocused(page, 1);
});

When(
  /^I go to the last dish of my order, the one before (behind|right below) the header$/,
  async ({ page }, place: "behind" | "right below") => {
    const names = orderCard(page).locator("[data-dish-name]");
    await expect(names).toHaveCount(3);
    await page.waitForLoadState("networkidle");
    await scrollTo(names.nth(1), place === "behind" ? "header" : "top");
    await quantities(page)
      .last()
      .getByRole("button", { name: / entfernen$/ })
      .evaluate((button: HTMLElement) => button.focus({ preventScroll: true }));
  },
);

When("I remove it with Enter", async ({ page }) => {
  const count = await quantities(page).count();
  scrolledTo.set(page, await scrollY(page));
  await page.keyboard.press("Enter");
  await expect(quantities(page)).toHaveCount(count - 1);
});

When(
  /^I read the (first|last) message (right below the header|a little below the header|in the middle of the screen) with (Enter|the mouse)$/,
  async ({ page }, which: string, place: string, press: string) => {
    const read = page
      .getByRole("main")
      .getByRole("button", { name: "Verstanden", exact: true });
    const count = await read.count();
    expect(count).toBeGreaterThan(0);
    await page.waitForLoadState("networkidle");
    const button = which === "first" ? read.first() : read.last();
    if (place === "in the middle of the screen") {
      await button.evaluate((element) =>
        element.scrollIntoView({ block: "center", behavior: "instant" }),
      );
    } else {
      await scrollTo(button, "top");
      // then the name of the dish above it is behind the header
      if (place === "a little below the header") {
        await page.evaluate(() =>
          window.scrollBy({ top: -42, behavior: "instant" }),
        );
      }
    }
    scrolledTo.set(page, await scrollY(page));
    if (press === "Enter") {
      await button.evaluate((element: HTMLElement) =>
        element.focus({ preventScroll: true }),
      );
      await page.keyboard.press("Enter");
    } else {
      const { x, y, width, height } = (await button.boundingBox())!;
      await page.mouse.click(x + width / 2, y + height / 2);
    }
    await expect(read).toHaveCount(count - 1);
  },
);

When("the page scrolls on by {int} px", async ({ page }, top: number) => {
  await page.evaluate(
    (top) => window.scrollBy({ top, behavior: "instant" }),
    top,
  );
});

Then(
  "the last dish of my order has the focus in full view",
  async ({ page }) => {
    await expectNameFocused(page, (await quantities(page).count()) - 1);
    await expectRoomAroundFocus(page);
  },
);

Then(
  "the message about {string} in my order has the focus in full view",
  async ({ page }, name: string) => {
    await expect(
      orderCard(page)
        .getByRole("button", { name: "Verstanden", exact: true })
        .and(page.locator(":focus")),
    ).toHaveAccessibleDescription(`„${name}“ ist leider nicht mehr verfügbar.`);
    await expectRoomAroundFocus(page);
  },
);

Then(
  "the heading of the checkout has the focus in full view",
  async ({ page }) => {
    await expect(
      page.getByRole("heading", { level: 1, name: "Kasse" }),
    ).toBeFocused();
    await expectRoomAroundFocus(page);
  },
);

When("I press Enter and the space bar", async ({ page }) => {
  scrolledTo.set(page, await scrollY(page));
  await page.keyboard.press("Enter");
  await page.keyboard.press("Space");
  await page.waitForLoadState("networkidle");
});

Then("the page has not scrolled", async ({ page }) => {
  // time for a smooth scroll
  await page.waitForTimeout(300);
  expect(await scrollY(page)).toBe(scrolledTo.get(page));
});

Then(
  "the Tab key leads to the buttons of the dish after it",
  async ({ page }) => {
    await page.keyboard.press("Tab");
    await expect(
      quantities(page).nth(1).getByRole("button").first(),
    ).toBeFocused();
  },
);

Then("the only dish in my order has the focus", async ({ page }) => {
  await expect(quantities(page)).toHaveCount(1);
  await expectNameFocused(page, 0);
});

const menuCart = (page: Page) =>
  page.getByRole("complementary", { name: "Ihre Bestellung" });

When(
  "I remove {string} from the cart next to the menu with the keyboard",
  async ({ page }, name: string) => {
    const button = removal(menuCart(page), name);
    await pressEnter(page, button);
    await expect(button).toHaveCount(0);
  },
);

Then("the empty cart next to the menu has the focus", async ({ page }) => {
  await expect(menuCart(page).locator(":focus")).toContainText(
    "Der Warenkorb ist noch leer.",
  );
});

When(
  "I remove {string} from my order with a {word}",
  async ({ page }, name: string, pointer: string) => {
    const button = removal(orderCard(page), name);
    await button.evaluate((element) =>
      element.scrollIntoView({ block: "center" }),
    );
    scrolledTo.set(page, await scrollY(page));
    if (pointer === "mouse") {
      await button.click();
    } else {
      const { x, y, width, height } = (await button.boundingBox())!;
      const browser = await page.context().newCDPSession(page);
      await browser.send("Emulation.setTouchEmulationEnabled", {
        enabled: true,
      });
      await browser.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: x + width / 2, y: y + height / 2 }],
      });
      await browser.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
    }
    await expect(button).toHaveCount(0);
  },
);

Then("neither the focus nor the page has moved", async ({ page }) => {
  // time for whatever would still move it
  await page.waitForTimeout(300);
  await expect(page.locator("main :focus")).toHaveCount(0);
  expect(await scrollY(page)).toBe(scrolledTo.get(page));
});

When(
  "I remove {string} from my order, holding the key down",
  async ({ page }, name: string) => {
    const button = removal(orderCard(page), name);
    await holdEnter(page, button, async () => (await button.count()) === 0);
  },
);

When(
  "I make it 3 {string} and hold the key for fewer down",
  async ({ page }, name: string) => {
    const quantity = orderCard(page).getByRole("group", {
      name: `Menge ${name}`,
    });
    for (let more = 0; more < 2; more++) {
      await quantity.getByRole("button", { name: /, eine mehr$/ }).click();
    }
    await expect(quantity.getByRole("status")).toHaveText("3");
    await page.waitForLoadState("networkidle");
    await holdEnter(page, quantity.getByRole("button").first(), async () => {
      if (!(await quantity.count())) return true;
      return (await quantity.getByRole("status").textContent()) === "1";
    });
  },
);

Then(
  "my order holds {int} dishes, one of each",
  async ({ page }, count: number) => {
    await expect(quantities(page)).toHaveCount(count);
    // asked of the backend, not only of the page
    const cart = await (await page.request.get("/api/cart")).json();
    expect(
      cart.lines.map((line: { quantity: number }) => line.quantity),
    ).toEqual(Array(count).fill(1));
  },
);

// --- the quantity in the dish sheet

const sheetQuantity = (page: Page) =>
  page.getByRole("dialog").getByRole("group", { name: /^Menge / });
const more = (page: Page) =>
  sheetQuantity(page).getByRole("button", { name: /, eine mehr$/ });
const fewer = (page: Page) => sheetQuantity(page).getByRole("button").first();
const reads = async (page: Page, quantity: string) =>
  (await sheetQuantity(page).getByRole("status").textContent()) === quantity;

When("I hold the key for more down until there are 100", async ({ page }) => {
  await holdEnter(page, more(page), () => reads(page, "100"));
});

When("I hold the key for fewer down until there is 1", async ({ page }) => {
  await holdEnter(page, fewer(page), () => reads(page, "1"));
});

Then("the button for more has the focus", async ({ page }) => {
  await expect(more(page)).toBeDisabled();
  await expect(more(page)).toBeFocused();
});

Then("the button for fewer has the focus", async ({ page }) => {
  await expect(fewer(page)).toBeDisabled();
  await expect(fewer(page)).toBeFocused();
});

// --- the address book

const ADDRESSES = "/konto/adressen";

/** The entry of the address book with this street. */
const entry = (page: Page, street: string) =>
  page
    .getByRole("main")
    .getByRole("listitem")
    .filter({ hasText: street })
    .filter({ has: page.getByRole("button", { name: /^Bearbeiten/ }) });

Given(
  "my address book also has {string} and {string}",
  async ({ page }, first: string, second: string) => {
    for (const street of [first, second]) {
      const response = await page.request.post("/api/account/addresses", {
        data: {
          salutation: null,
          firstName: "Erika",
          lastName: "Muster",
          company: null,
          department: null,
          street,
          additionalLine: null,
          postalCode: "12345",
          city: "Musterstadt",
          country: null,
          phone: "0123456789",
        },
      });
      expect(response.ok(), await response.text()).toBe(true);
    }
  },
);

async function askToDelete(page: Page, street: string) {
  if (!page.url().endsWith(ADDRESSES)) await gotoHydrated(page, ADDRESSES);
  await expect(entry(page, street)).toBeVisible();
  return {
    ask: entry(page, street).getByRole("button", { name: /^Löschen/ }),
    confirm: page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Adresse löschen", exact: true }),
  };
}

When(
  "I delete the address {string} with the keyboard",
  async ({ page }, street: string) => {
    const { ask, confirm } = await askToDelete(page, street);
    await pressEnter(page, ask);
    await pressEnter(page, confirm);
    await expect(entry(page, street)).toHaveCount(0);
  },
);

When(
  "I delete the address {string} with the mouse",
  async ({ page }, street: string) => {
    const { ask, confirm } = await askToDelete(page, street);
    await ask.click();
    scrolledTo.set(page, await scrollY(page));
    await confirm.click();
    await expect(entry(page, street)).toHaveCount(0);
  },
);

When(
  "I delete the address {string} with the keyboard and go on to {string} before the answer",
  async ({ page }, street: string, next: string) => {
    const { ask, confirm } = await askToDelete(page, street);
    const removal = await hold(page, "**/api/account/addresses/*", "DELETE");
    await pressEnter(page, ask);
    await pressEnter(page, confirm);
    await expect.poll(removal.sent).toBe(1);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    // the closed dialog gives the focus back
    await expect(ask).toBeFocused();
    await page.getByRole("button", { name: next, exact: true }).focus();
    removal.release();
    await expect(entry(page, street)).toHaveCount(0);
  },
);

Then(
  "the button {string} still has the focus",
  async ({ page }, name: string) => {
    // time for whatever would still move it
    await page.waitForTimeout(300);
    await expect(page.getByRole("button", { name, exact: true })).toBeFocused();
  },
);

Then("the address {string} has the focus", async ({ page }, street: string) => {
  await expect(
    entry(page, street).getByRole("button", { name: /^Bearbeiten/ }),
  ).toBeFocused();
});
