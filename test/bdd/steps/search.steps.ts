import { expect, type Page } from "@playwright/test";
import type { DataTable } from "playwright-bdd";
import { Given, Then, When } from "./fixtures";
import { gotoHydrated, hold, waitForHydration } from "../support/storefront";

const SEARCH = "**/api/search?*";

const main = (page: Page) => page.getByRole("main");
const status = (page: Page) => main(page).getByRole("status");
const retry = (page: Page) =>
  main(page).getByRole("button", { name: "Erneut versuchen" });

const field = (page: Page) =>
  main(page).getByRole("search").getByRole("searchbox");
/** What the page suggests when a search has found nothing. */
const suggestions = (page: Page) =>
  main(page).getByRole("region", { name: "Vielleicht schmeckt Ihnen das" });

/** Searches held by "a search takes a while", per page. */
const held = new WeakMap<Page, Awaited<ReturnType<typeof hold>>>();

Given("a search takes a while", async ({ page }) => {
  held.set(page, await hold(page, SEARCH, "GET"));
});

When("the search is answered", async ({ page }) => {
  held.get(page)!.release();
});

Given("the backend answers no search", async ({ backend }) => {
  await backend.failSearch(true);
});

When("the connection breaks", async ({ page }) => {
  await page.route(SEARCH, (route) => route.abort());
});

When("the connection is back", async ({ page }) => {
  await page.unroute(SEARCH);
});

When("I search for {string}", async ({ page }, term: string) => {
  const search = main(page).getByRole("search");
  await search.getByRole("searchbox").fill(term);
  await search.getByRole("button", { name: "Suchen" }).click();
  await page.waitForURL((url) => url.searchParams.get("q") === term);
});

When(
  "I open the link to the search for {string}",
  async ({ page }, term: string) => {
    await gotoHydrated(page, `/suche?q=${encodeURIComponent(term)}`);
  },
);

When("I open my wishlist from the results", async ({ page }) => {
  await page
    .getByRole("banner")
    .getByRole("link", { name: /^Merkliste/ })
    .click();
  await page.waitForURL(/\/merkliste/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Merkliste" }),
  ).toBeVisible();
});

When("I go back", async ({ page }) => {
  await page.goBack();
});

When("I go forward", async ({ page }) => {
  await page.goForward();
});

When("I open the address {string}", async ({ page }, path: string) => {
  await gotoHydrated(page, path);
});

/** Ends the wait for the scripts of "before the scripts have loaded". */
const scripts = new WeakMap<Page, () => void>();

When(
  "I search for {string} on {string} before the scripts have loaded",
  async ({ page }, term: string, path: string) => {
    const loaded = new Promise<void>((resolve) => scripts.set(page, resolve));
    await page.route(/\.m?js(\?|$)/, async (route) => {
      await loaded;
      // the page that asked may be gone
      await route.continue().catch(() => {});
    });
    // the document is there, its modules are still loading
    await page.goto(path, { waitUntil: "commit" });
    await field(page).fill(term);
    await Promise.all([
      page.waitForURL((url) => [...url.searchParams.values()].includes(term), {
        waitUntil: "commit",
      }),
      field(page).press("Enter"),
    ]);
  },
);

When("the scripts have loaded", async ({ page }) => {
  scripts.get(page)!();
  await waitForHydration(page);
});

When("I try the search again with the keyboard", async ({ page }) => {
  await retry(page).focus();
  await page.keyboard.press("Enter");
  await expect(retry(page)).toHaveCount(0);
});

Then("the page says that it is searching", async ({ page }) => {
  await expect.poll(() => held.get(page)!.sent()).toBeGreaterThan(0);
  await expect(status(page)).toHaveText("Suche läuft …");
  await expect(
    main(page).getByRole("link", { name: "Zur Startseite" }),
  ).toHaveCount(0);
});

Then(
  /^the search says it found (\d+) dish(?:es)? for "(.*)"$/,
  async ({ page }, count: number, term: string) => {
    const dishes = count === 1 ? "1 Gericht" : `${count} Gerichte`;
    await expect(status(page)).toHaveText(`${dishes} gefunden für „${term}“`);
    await expect(async () => {
      const suggested = await suggestions(page).getByRole("article").count();
      const shown = await main(page).getByRole("article").count();
      expect(shown - suggested).toBe(count);
    }).toPass({ timeout: 5000 });
    await expect(retry(page)).toHaveCount(0);
  },
);

Then("the search field says {string}", async ({ page }, term: string) => {
  await expect(field(page)).toHaveValue(term);
});

Then("the title of the page is {string}", async ({ page }, title: string) => {
  await expect(page).toHaveTitle(new RegExp(`^${title}\\b`));
});

Then("the page suggests {string}", async ({ page }, dish: string) => {
  await expect(
    suggestions(page).getByRole("heading", { level: 3, name: dish }),
  ).toBeVisible();
});

Then("the page says that the search failed", async ({ page }) => {
  await expect(main(page).getByRole("alert")).toContainText(
    "Da ist etwas schiefgelaufen",
  );
  await expect(retry(page)).toBeVisible();
  await expect(main(page).getByText(/gefunden/)).toHaveCount(0);
  await expect(main(page).getByRole("article")).toHaveCount(0);
});

Then(
  "the results are sorted by {string}",
  async ({ page }, sorting: string) => {
    await expect(
      main(page)
        .getByRole("combobox", { name: "Sortierung" })
        .locator("option:checked"),
    ).toHaveText(sorting);
  },
);

Then("the search result has the focus", async ({ page }) => {
  await expect(status(page)).toBeFocused();
});

/** The searches in Matomo's queue, which no script empties in these tests. */
Then("these searches were reported", async ({ page }, table: DataTable) => {
  const expected = table
    .raw()
    .filter(([term]) => term)
    .map(([term, count]) => [term, Number(count)]);
  await expect
    .poll(() =>
      page.evaluate(() =>
        ((window as unknown as { _paq?: unknown[][] })._paq ?? [])
          .filter(([command]) => command === "trackSiteSearch")
          .map(([, term, , count]) => [term, count]),
      ),
    )
    .toEqual(expected);
});
