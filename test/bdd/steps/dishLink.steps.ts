import { expect, type Page } from "@playwright/test";
import type { DishDetail } from "../../../shared/domain";
import { Given, Then, When, type World } from "./fixtures";
import {
  dishCard,
  escape,
  openSection,
  SCREENS,
  waitForHydration,
} from "../support/storefront";

type Screen = keyof typeof SCREENS;

/** What Vue said about the server's page when it took it over. */
const mismatches = new WeakMap<World, string[]>();

async function openLink(
  page: Page,
  world: World,
  screen: Screen,
  link: string,
) {
  const said: string[] = [];
  mismatches.set(world, said);
  page.on("console", (message) => {
    if (/hydration/i.test(message.text())) said.push(message.text());
  });
  await page.setViewportSize(SCREENS[screen]);
  await page.goto(link);
  await waitForHydration(page);
}

/** The link of a dish of the section "Pizza", as its card carries it. */
async function linkOf(page: Page, name: string): Promise<URL> {
  await openSection(page, "Pizza");
  const href = await dishCard(page, name)
    .getByRole("link")
    .getAttribute("href");
  const link = new URL(href!, page.url());
  expect(link.searchParams.get("produkt")).toBeTruthy();
  return link;
}

Given("{string} is sold out", async ({ backend }, name: string) => {
  await backend.sellOut(name);
});

When(
  "I open the link of {string} on a {word}",
  async ({ page, world }, name: string, screen: Screen) => {
    await openLink(page, world, screen, (await linkOf(page, name)).href);
  },
);

When(
  "I open the link of {string} in size {string} on a {word}",
  async ({ page, world }, name: string, size: string, screen: Screen) => {
    const link = await linkOf(page, name);
    const answer = await page.request.get("/api/menu/dishes", {
      params: { number: link.searchParams.get("produkt")! },
    });
    const dish = (await answer.json()) as DishDetail;
    const option = dish.variantGroups
      .flatMap((group) => group.options)
      .find((entry) => entry.name === size);
    const variant = dish.variants.find((entry) =>
      entry.optionIds.includes(option!.id),
    );
    link.searchParams.set("produkt", variant!.number);
    await openLink(page, world, screen, link.href);
  },
);

When(
  "I open the link of a dish the menu does not have on a {word}",
  async ({ page, world }, screen: Screen) => {
    const link = await linkOf(page, "Pizza Margherita");
    link.searchParams.set("produkt", "GIBTSNICHT");
    await openLink(page, world, screen, link.href);
  },
);

// for the mutants
When(
  "I open the link of {string} but its page arrives changed",
  async ({ page, world }, name: string) => {
    const link = await linkOf(page, name);
    await page.route(link.href, async (route) => {
      const response = await route.fetch();
      const body = (await response.text())
        .replace("<h1", "<h2")
        .replace("</h1>", "</h2>");
      await route.fulfill({ response, body });
    });
    await openLink(page, world, "desktop", link.href);
  },
);

const dishSheet = (page: Page, name: string) =>
  page.getByRole("dialog", { name: new RegExp(`${escape(name)}$`) });

Then("the dish sheet shows {string}", async ({ page }, name: string) => {
  await expect(dishSheet(page, name)).toBeVisible();
});

Then("no dish sheet is open", async ({ page }) => {
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

Then("the dish sheet says that it is sold out", async ({ page }) => {
  await expect(
    page.getByRole("dialog").getByRole("button", { name: "Ausverkauft" }),
  ).toBeDisabled();
});

Then("the page came to life as the server sent it", async ({ world }) => {
  expect(mismatches.get(world)).toEqual([]);
});

/** What a page says about itself, and the dishes it lists. */
const describe = (page: Page, url: string) =>
  page.evaluate(async (address) => {
    const html = await (await fetch(address)).text();
    const sent = new DOMParser().parseFromString(html, "text/html");
    const read = (from: Document) => ({
      title: from.title,
      canonical: from
        .querySelector("link[rel=canonical]")
        ?.getAttribute("href"),
      description: from
        .querySelector("meta[name=description]")
        ?.getAttribute("content"),
      structuredData: [
        ...from.querySelectorAll('script[type="application/ld+json"]'),
      ].map((script) => script.textContent),
    });
    return {
      sent: read(sent),
      dishes: [...sent.querySelectorAll("article h3")].map((heading) =>
        heading.textContent?.trim(),
      ),
      shown: read(document),
    };
  }, url);

Then(
  "search engines read the same as on the plain menu page",
  async ({ page }) => {
    const plain = new URL(page.url());
    plain.search = "";
    const linked = await describe(page, page.url());
    const expected = await describe(page, plain.href);
    expect(linked.sent).toEqual(expected.sent);
    expect(linked.dishes).toEqual(expected.dishes);
    expect(linked.dishes.length).toBeGreaterThan(1);
    expect(new URL(linked.sent.canonical!, plain).pathname).toBe(
      plain.pathname,
    );
    expect(linked.sent.structuredData.length).toBeGreaterThan(0);
    // and the browser leaves it that way
    expect(linked.shown.title).toBe(linked.sent.title);
    expect(linked.shown.canonical).toBe(linked.sent.canonical);
    expect(linked.shown.structuredData).toEqual(linked.sent.structuredData);
  },
);

When("I close the dish sheet", async ({ page }) => {
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("button", { name: "Schließen" }).click();
  await expect(sheet).toHaveCount(0);
});

Then("the address is the plain menu page's", async ({ page }) => {
  await expect.poll(() => new URL(page.url()).search).toBe("");
  expect(new URL(page.url()).pathname).toMatch(/\/pizza\/$/i);
});
