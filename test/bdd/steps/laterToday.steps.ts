import { expect, type Page } from "@playwright/test";
import { Given, Then, When } from "./fixtures";
import {
  cartWritten,
  dishCard,
  letTimePass,
  openCart,
  tellLaterTime,
  waitForHydration,
} from "../support/storefront";

/** Orders for a later opening of the same day (#653). */

const HOUR_MS = 3_600_000;

export const when = (page: Page) =>
  page.getByRole("region", { name: /Wann\?/ });
export const openings = (page: Page) =>
  when(page).getByRole("radiogroup", { name: "Zeitraum" });
const timeField = (page: Page) =>
  when(page).getByRole("textbox", { name: /^Wunsch(liefer|abhol)zeit$/ });
const orderButton = (page: Page) =>
  page.getByRole("button", { name: "Zahlungspflichtig bestellen" });

Given(
  "the restaurant serves lunch now and dinner later",
  async ({ backend }) => {
    await backend.change({ hours: "lunch-and-dinner" });
  },
);

Given("the restaurant is closed until dinner", async ({ backend }) => {
  await backend.change({ hours: "before-dinner" });
});

Given(
  "lunch ends too soon for a delivery, not for a pickup",
  async ({ backend }) => {
    await backend.change({ hours: "lunch-ends-soon" });
  },
);

Given("the restaurant opens only for dinner today", async ({ backend }) => {
  await backend.change({ hours: "dinner-only" });
});

Given(
  "the restaurant opens this afternoon and for dinner",
  async ({ backend }) => {
    await backend.change({ hours: "afternoon-and-dinner" });
  },
);

Given(
  "the restaurant opens within the hour and again for dinner",
  async ({ backend }) => {
    await backend.change({ hours: "opens-soon" });
  },
);

Then(
  "the checkout offers {string} and {string}",
  async ({ page }, first: string, second: string) => {
    const offered = openings(page).getByRole("radio");
    await expect(offered).toHaveText([new RegExp(first), new RegExp(second)]);
  },
);

Then("the checkout offers no other opening", async ({ page }) => {
  await expect(timeField(page)).toBeEnabled();
  await expect(openings(page)).toHaveCount(0);
});

/** One of two openings has ended on the open page: said where both stood. */
const onlyOpening = (page: Page) =>
  when(page)
    .getByText("Jetzt nur noch möglich: ")
    // a screen reader may hear it from there as well
    .and(page.locator(":not([role=status])"));

Then(
  "I read that only {string} is still possible",
  async ({ page }, opening: string) => {
    // the checkout looks at the clock every 10 s
    await expect(onlyOpening(page)).toContainText(opening, { timeout: 15_000 });
    await expect(openings(page)).toHaveCount(0);
  },
);

Then("the focus is on that line", async ({ page }) => {
  await expect(when(page).locator(":focus")).toContainText(
    "Jetzt nur noch möglich: ",
  );
});

Then("my order is for {string}", async ({ page }, opening: string) => {
  await expect(
    openings(page).getByRole("radio", { name: opening }),
  ).toBeChecked();
});

When(
  "I choose {string} with the keyboard",
  async ({ page }, opening: string) => {
    await openings(page).getByRole("radio", { checked: true }).focus();
    await page.keyboard.press("ArrowDown");
    const radio = openings(page).getByRole("radio", { name: opening });
    await expect(radio).toBeFocused();
    await expect(radio).toBeChecked();
    // the evening's own window
    await expect(timeField(page)).toHaveValue("17:30");
  },
);

When("I choose {string} again", async ({ page }, opening: string) => {
  const radio = openings(page).getByRole("radio", { name: opening });
  await radio.click();
  await expect(radio).toBeChecked();
});

/** The line about when it comes; the other one keeps its room unseen. */
Then("I read below the time {string}", async ({ page }, text: string) => {
  await expect(
    when(page)
      .getByText(/ca\. .+, zu Stoßzeiten/)
      .filter({ visible: true }),
  ).toHaveText(new RegExp(`^\\s*${text}, zu Stoßzeiten`));
});

Then("the list says {string} of my order", async ({ page }, state: string) => {
  await expect(
    page.getByRole("main").getByRole("link", { name: /^Bestellung / }),
  ).toContainText(new RegExp(`\\d · ${state}Details`));
});

When("I wish to get my order at {string}", async ({ page }, time: string) => {
  await timeField(page).fill(time);
});

When("I type the earliest time", async ({ page, world }) => {
  await waitForHydration(page);
  await expect(
    when(page).getByRole("textbox", { name: "Wunschabholzeit" }),
  ).toBeVisible();
  world.wishedTime = await timeField(page).inputValue();
  await timeField(page).fill(world.wishedTime);
});

When("a quarter of an hour passes", async ({ page }) => {
  await letTimePass(page, 15 * 60_000);
});

Then(
  "my time still stands there, and I read that it is too early",
  async ({ page, world }) => {
    // the checkout looks at the clock every 10 s
    await expect(
      when(page).getByText("Zu früh. Frühestens ab").filter({ visible: true }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(timeField(page)).toHaveValue(world.wishedTime!);
  },
);

Then(
  "my time still stands there, and it is possible",
  async ({ page, world }) => {
    await expect(when(page).getByText("Zu früh")).toHaveCount(0);
    await expect(timeField(page)).toHaveValue(world.wishedTime!);
    await expect(page.locator("#kasse-gewaehlte-zeit")).toContainText(
      `${world.wishedTime} Uhr`,
    );
  },
);

Then(
  "the restaurant has my order for {string}",
  async ({ page }, time: string) => {
    const id = new URL(page.url()).pathname.split("/").at(-2);
    const order = await (await page.request.get(`/api/orders/${id}`)).json();
    const [hours, minutes] = time.split(":").map(Number);
    expect(order.wishedTime.time.minutes).toBe(hours! * 60 + minutes!);
    // today, on the restaurant's calendar
    const { timeZone } = await (
      await page.request.get("/api/shop/config")
    ).json();
    expect(order.wishedTime.date).toBe(
      new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date()),
    );
  },
);

Then("the page says that it is prepared in time", async ({ page }) => {
  await expect(
    page.getByRole("main").getByText("rechtzeitig zu Ihrer Wunschzeit").first(),
  ).toBeVisible();
  await expect(page.getByText("bereiten sie jetzt vor")).toHaveCount(0);
});

// 12:41 plus 6:20: after 18:15, the kitchen's start for 19:15 (30 minutes of
// delivery, 30 for the kitchen)
When("it is time to cook my order", async ({ page }) => {
  await page.evaluate(() => {
    const { seen } = window as unknown as { seen: { told: number } };
    seen.told = 0;
  });
  const passed = 6 * HOUR_MS + 20 * 60_000;
  await tellLaterTime(page, passed);
  await page.clock.fastForward(passed);
});

Then("the page does not say that the kitchen has started", async ({ page }) => {
  const main = page.getByRole("main");
  await expect(
    main.getByText(/bereiten sie jetzt vor/).filter({ visible: true }),
  ).toHaveCount(0);
  await expect(
    main.getByText("In der Küche").filter({ visible: true }),
  ).toHaveCount(0);
});

// 12:41 plus an hour: after 13:00
When("the restaurant opens", async ({ page }) => {
  await page.evaluate(() => {
    const { seen } = window as unknown as { seen: { told: number } };
    seen.told = 0;
  });
  await tellLaterTime(page, HOUR_MS);
  await page.clock.fastForward(HOUR_MS);
});

/** What a guest reads on the start page about how long it takes. */
const minutesNamed = (page: Page) =>
  page
    .getByRole("main")
    .getByText(
      /^\s*(Lieferung ca\. \d+ Min|Abholung ca\. \d+ Min|In ca\. \d+ Minuten bei Ihnen|Abholbereit in ca\. \d+ Minuten)\s*$/,
    )
    .filter({ visible: true });
const startPageStatus = (page: Page) =>
  page.getByRole("main").getByRole("status").first();
/** Where each section and each fact begins, on the page. */
const places = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("main section, main li, main h2")].map(
      (one) => Math.round(one.getBoundingClientRect().top + scrollY),
    ),
  );

Then(
  "the start page says {string} and names no minutes",
  async ({ page, world }, text: string) => {
    await expect(startPageStatus(page)).toContainText(text);
    await expect(minutesNamed(page)).toHaveCount(0);
    await expect(
      page.getByText("Zur Wunschzeit bei Ihnen").filter({ visible: true }),
    ).toHaveCount(1);
    world.places = await places(page);
  },
);

When(
  "I stay on the start page until the restaurant opens",
  async ({ page }) => {
    await letTimePass(page, HOUR_MS);
    // the page looks at the clock once a minute, and on return
    for (const state of ["hidden", "visible"]) {
      await page.evaluate((value) => {
        Object.defineProperty(document, "visibilityState", {
          configurable: true,
          get: () => value,
        });
        document.dispatchEvent(new Event("visibilitychange"));
      }, state);
    }
  },
);

Then(
  "the start page says {string} and in how many minutes it delivers",
  async ({ page }, text: string) => {
    await expect(startPageStatus(page)).toContainText(text);
    // above, and among the facts
    await expect(minutesNamed(page).filter({ hasText: "ca. 30" })).toHaveCount(
      2,
    );
  },
);

/** The first paint: what the server sends, without what only keeps room. */
Then(
  "the start page promises nothing before it knows the hours",
  async ({ page }) => {
    const html = await (await page.request.get("/")).text();
    const text = await page.evaluate((sent) => {
      const main = new DOMParser()
        .parseFromString(sent, "text/html")
        .querySelector("main")!;
      main.querySelectorAll(".invisible").forEach((kept) => kept.remove());
      return main.textContent!;
    }, html);
    expect(text).toContain("Lieferung");
    expect(text).not.toMatch(/ca\. \d+ Min/);
  },
);

/** The facts of the server's page, measured with the page's own styles. */
Then("its facts stand where the server put them", async ({ page }) => {
  const html = await (await page.request.get("/")).text();
  const [live, sent] = await page.evaluate((source) => {
    const heights = (list: Element) =>
      [...list.children].map((one) =>
        Math.round(
          one.getBoundingClientRect().height -
            // the hours have no room of their own on the server
            (one.textContent!.includes("Öffnungszeiten") ? NaN : 0),
        ),
      );
    const list = document.querySelector("main section li h2")!.closest("ul")!;
    const other = new DOMParser()
      .parseFromString(source, "text/html")
      .querySelector("main section li h2")!
      .closest("ul")!;
    const now = heights(list);
    list.after(other);
    const then = heights(other);
    other.remove();
    return [now, then];
  }, html);
  expect(live.length).toBeGreaterThan(1);
  expect(sent).toEqual(live);
});

Then("nothing on the start page has moved", async ({ page, world }) => {
  expect(world.places!.length).toBeGreaterThan(3);
  expect(await places(page)).toEqual(world.places);
});

Then("I am told that I order now for after the opening", async ({ page }) => {
  await expect(when(page)).toContainText(
    "Wir haben gerade geschlossen. Sie bestellen jetzt, wir liefern nach der Öffnung zu Ihrer Wunschzeit.",
  );
});

// 12:41 plus an hour: after 13:00, and before lunch ends at 14:30
When(
  "I leave the checkout open until the restaurant has opened",
  async ({ page }) => {
    await waitForHydration(page);
    await letTimePass(page, HOUR_MS);
    // the checkout looks at the clock every 10 s
    await expect(closedNotice(page)).toHaveCount(0, { timeout: 15_000 });
  },
);

const closedNotice = (page: Page) =>
  when(page).getByText("Wir haben gerade geschlossen").filter({
    visible: true,
  });
Then("I am told that the restaurant is open now", async ({ page }) => {
  await expect(closedNotice(page)).toHaveCount(0);
  await expect(
    when(page)
      .getByRole("status")
      .getByText("Wir haben jetzt geöffnet.")
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
});

Then(
  "the sign of the reason stands beside its first line",
  async ({ page }) => {
    const [sign, line] = await page
      .locator("#delivery-time-error")
      .evaluate((reason) => {
        const middle = ({ top, height }: DOMRect) => top + height / 2;
        const text = document.createRange();
        text.selectNodeContents(reason.querySelector("span span")!);
        return [
          middle(reason.querySelector("svg")!.getBoundingClientRect()),
          middle(text.getClientRects()[0]!),
        ];
      });
    expect(Math.abs(sign! - line!), "pixels apart").toBeLessThanOrEqual(3);
  },
);

/** Only for the page: 12:41 plus 2:30 is after 14:30. */
async function endLunch(page: Page) {
  await letTimePass(page, 2.5 * HOUR_MS);
}

/** The section below the time, on the page: it may be below the screen. */
const detailsTop = (page: Page) =>
  page
    .getByRole("region", { name: /Ihre Angaben/ })
    .evaluate((section) => section.getBoundingClientRect().top + scrollY);

When("I see where my details are asked for", async ({ page, world }) => {
  await waitForHydration(page);
  world.detailsTop = await detailsTop(page);
});

Then("my details are asked for at the same place", async ({ page, world }) => {
  const moved = (await detailsTop(page)) - world.detailsTop!;
  expect(Math.abs(moved), "pixels moved by").toBeLessThanOrEqual(1);
});

// 12:41 plus 6:00: after 17:30
When("I leave the checkout open until dinner has begun", async ({ page }) => {
  await waitForHydration(page);
  await letTimePass(page, 6 * HOUR_MS);
  await expect(
    when(page).getByText("Frühestmöglich ab").filter({ visible: true }),
  ).toBeVisible({
    // the checkout looks at the clock every 10 s
    timeout: 15_000,
  });
});

// 12:41 plus 1:30: a delivery takes 30 minutes, and lunch ends at 14:30
When(
  "I leave the checkout open until it is too late for lunch",
  async ({ page }) => {
    await letTimePass(page, 1.5 * HOUR_MS);
  },
);

When("I leave the checkout open until lunch is over", async ({ page }) => {
  await endLunch(page);
});

Then("the order button asks for a time", async ({ page }) => {
  await expect(
    page.getByRole("button", { name: "Bitte eine Zeit wählen" }),
  ).toBeDisabled();
  await expect(orderButton(page)).toHaveCount(0);
});

Then("I am asked for a new time", async ({ page }) => {
  await expect(
    when(page).getByRole("alert").filter({ hasText: "wählen Sie eine neue" }),
    // the checkout looks at the clock every 10 s
  ).toBeVisible({ timeout: 15_000 });
  await expect(timeField(page)).toHaveValue("");
  await expect(
    page.getByRole("button", { name: "Bitte eine Zeit wählen" }),
  ).toBeDisabled();
  await expect(orderButton(page)).toHaveCount(0);
});

When("lunch is over when I place the order", async ({ page }) => {
  await waitForHydration(page);
  await expect(orderButton(page)).toBeEnabled();
  await endLunch(page);
  await orderButton(page).click();
});

Then("I am told that the time is no longer possible", async ({ page }) => {
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Ihre Bestellung wurde noch nicht aufgegeben." })
      .filter({ hasText: "Zeit ist nicht mehr möglich" }),
  ).toBeVisible();
});

// stricter than the page's own limit: the choice arrives with the opening
// hours, and the section below must already be where it stays
Then("the choice pushed nothing down", async ({ page }) => {
  const moved = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const below =
          document.querySelector("#kasse-angaben")?.closest("section") ?? null;
        let most = below ? 0 : Infinity;
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            const { sources } = entry as PerformanceEntry & {
              sources: {
                node: Node | null;
                previousRect: DOMRect;
                currentRect: DOMRect;
              }[];
            };
            for (const { node, previousRect, currentRect } of sources) {
              if (!node || (!below?.contains(node) && !node.contains(below)))
                continue;
              // an empty rectangle: pushed out of the screen
              const by = currentRect.height
                ? Math.abs(currentRect.top - previousRect.top)
                : Infinity;
              most = Math.max(most, by);
            }
          }
        }).observe({ type: "layout-shift", buffered: true });
        setTimeout(() => resolve(most), 200);
      }),
  );
  expect(moved, "pixels the details moved by").toBeLessThanOrEqual(2);
});

When("I reload the checkout", async ({ page }) => {
  await page.reload();
  await waitForHydration(page);
});

When("I place the order but its answer gets lost", async ({ page }) => {
  await page.route("**/api/checkout/orders", async (route) => {
    expect((await route.fetch()).ok()).toBe(true);
    await route.abort();
  });
  await orderButton(page).click();
});

Then(
  "the checkout is empty, although nobody said what became of my order",
  async ({ page }) => {
    const main = page.getByRole("main");
    await expect(main).toContainText("Ihr Warenkorb ist noch leer.");
    await expect(main.getByRole("alert")).toContainText(
      "Wir konnten nicht feststellen, ob Ihre Bestellung eingegangen ist",
    );
  },
);

When("I place the order in another tab", async ({ page }) => {
  const other = await page.context().newPage();
  await other.goto("/bestellung/kasse");
  await waitForHydration(other);
  await expect(orderButton(other)).toBeEnabled();
  await orderButton(other).click();
  await other.waitForURL(/\/erfolg\/?$/);
  await other.close();
});

// no page is loaded anew, so nothing asks for the cart in between
When(
  "I add a {string} from the menu on the same page",
  async ({ page }, name: string) => {
    await page
      .getByRole("banner")
      .getByRole("link", { name: "Speisekarte" })
      .first()
      .click();
    await page.waitForURL(/\/speisekarte\/$/i);
    const add = dishCard(page, name).getByRole("button", {
      name: `${name} hinzufügen`,
    });
    await add.scrollIntoViewIfNeeded();
    // cards hydrate when they come close to the viewport
    await expect(async () => {
      await Promise.all([cartWritten(page), add.click({ timeout: 2_000 })]);
    }).toPass({ timeout: 20_000 });
  },
);

When("I go on to the checkout", async ({ page }) => {
  const cart = await openCart(page);
  await cart.getByRole("link", { name: "Zur Kasse" }).click();
  await page.waitForURL(/\/bestellung\/kasse\/?$/);
  await expect(timeField(page)).toBeVisible();
});

When("I look at the menu and come back", async ({ page }) => {
  await page
    .getByRole("banner")
    .getByRole("link", { name: "Speisekarte" })
    .first()
    .click();
  await page.waitForURL(/\/Speisekarte\/$/);
  await page.goBack();
  await page.waitForURL(/\/bestellung\/kasse\/?$/);
});

Then(
  "I read above the order button {string}",
  async ({ page }, text: string) => {
    await expect(page.locator("#kasse-gewaehlte-zeit")).toHaveText(text);
  },
);

When(
  "I come back after a quarter of an hour and place the order",
  async ({ page }) => {
    await waitForHydration(page);
    await expect(orderButton(page)).toBeEnabled();
    // only for the page: its timers have not run yet
    await letTimePass(page, 15 * 60_000);
    await orderButton(page).click();
  },
);

Then(
  "I am told the earliest time, and it is the one shown",
  async ({ page }) => {
    const told = page
      .getByRole("alert")
      .filter({ hasText: "Frühestens möglich ist jetzt" });
    await expect(told).toBeVisible();
    await expect(told).toContainText(
      `jetzt ${await timeField(page).inputValue()} Uhr`,
    );
  },
);

When("I leave the checkout open until the day after", async ({ page }) => {
  // still in the opening's hours, on the next day
  await letTimePass(page, 24 * HOUR_MS);
});

/** What the press asks first is answered once the guest has changed it. */
When(
  "I place the order and change the time to {string} at once",
  async ({ page }, time: string) => {
    await waitForHydration(page);
    await expect(orderButton(page)).toBeEnabled();
    let answer = () => {};
    const changed = new Promise<void>((resolve) => (answer = resolve));
    await page.route(/\/api\/shop\/config\?.*fresh=1/, async (route) => {
      await changed;
      await route.continue();
    });
    await orderButton(page).click();
    await timeField(page).fill(time);
    answer();
  },
);

When(
  "I choose pickup and place the order before that is saved",
  async ({ page, world }) => {
    await expect(orderButton(page)).toBeEnabled();
    let save = () => {};
    const pressed = new Promise<void>((resolve) => (save = resolve));
    await page.route("**/api/checkout/selection", async (route) => {
      if (route.request().method() === "POST") await pressed;
      await route.continue();
    });
    await page.getByRole("radio", { name: "Abholung", exact: true }).click();
    await expect(page.locator("#kasse-gewaehlte-zeit")).toContainText(
      "Abholung heute Mittag",
    );
    world.wishedTime = await timeField(page).inputValue();
    await orderButton(page).click();
    save();
  },
);

Then("I am told that the time has changed", async ({ page }) => {
  await expect(
    page.getByRole("alert").filter({ hasText: "Die Zeit hat sich geändert" }),
  ).toBeVisible();
});
