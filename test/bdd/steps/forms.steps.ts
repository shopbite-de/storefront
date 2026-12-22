import { expect, type Page } from "@playwright/test";
import { Then, When } from "./fixtures";
import { waitForHydration } from "../support/storefront";

/** The forms the server renders, by the name a feature gives them. */
const FORMS: Record<string, string> = {
  login: "/anmelden",
  registration: "/registrierung",
  "forgotten password": "/passwort-vergessen",
  // the form is there for any link that carries a token
  "new password": `/account/recover/password?hash=${"a".repeat(32)}`,
  contact: "/kontakt",
  // not an SbForm: a search term may stand in the address (the mutants)
  search: "/suche",
};

/** Marks what the guest enters, in every field of the form. */
const ENTERED = "Geheim123";

const formOf = (page: Page) =>
  page
    .getByRole("main")
    .locator("form")
    .filter({ has: page.locator("input") });
const submitButton = (page: Page) =>
  formOf(page).locator('button[type="submit"]');

/**
 * Fills every text field, then sends the form in both ways a guest has:
 * Enter in a field and the button (a click on a disabled one does nothing).
 */
async function fillInAndSend(page: Page) {
  const fields = formOf(page).locator(
    'input:not([type="checkbox"], [type="radio"], [tabindex="-1"]), textarea',
  );
  const fill = async () => {
    const count = await fields.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i++) await fields.nth(i).fill(ENTERED);
  };
  await fill();
  await fields.first().press("Enter");
  // the time a navigation needs to start; a prevented one has no event
  await page.waitForTimeout(500);
  if (page.url().includes(ENTERED)) return;
  await fill();
  await submitButton(page).click({ force: true });
  await page.waitForTimeout(500);
}

type Sent = { page: Page; release?: () => void };
const sent = new WeakMap<object, Sent>();

When(
  /^I fill in and send the (.+) form with JavaScript switched off$/,
  async ({ browser, world, baseURL }, name: string) => {
    const context = await browser.newContext({
      baseURL,
      javaScriptEnabled: false,
    });
    const page = await context.newPage();
    sent.set(world, { page });
    const answer = await page.goto(FORMS[name]!);
    expect(answer!.status()).toBe(200);
    await fillInAndSend(page);
  },
);

When(
  "I fill in and send the login form before its scripts have loaded",
  async ({ page, world }) => {
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    await page.route(/\.m?js(\?|$)/, async (route) => {
      await released;
      await route.continue();
    });
    sent.set(world, { page, release });
    // the document is there, its modules are still loading
    await page.goto(FORMS.login!, { waitUntil: "commit" });
    await expect(submitButton(page)).toBeVisible();
    await fillInAndSend(page);
  },
);

When("its scripts have loaded", async ({ world }) => {
  const { page, release } = sent.get(world)!;
  release!();
  await waitForHydration(page);
});

Then("nothing I entered is in the address", async ({ world }) => {
  expect(sent.get(world)!.page.url()).not.toContain(ENTERED);
});

Then("I am told the form needs JavaScript", async ({ world }) => {
  // by element: Playwright's text and role lookups skip <noscript>, which
  // browsers do show and read out when JavaScript is off
  const message = formOf(sent.get(world)!.page).locator("noscript");
  await expect(message).toBeVisible();
  expect(await message.textContent()).toMatch(
    /^Dieses Formular funktioniert nur mit JavaScript\./,
  );
});

Then("the form cannot be sent", async ({ world }) => {
  await expect(submitButton(sent.get(world)!.page)).toBeDisabled();
});

Then("the form can be sent", async ({ world }) => {
  await expect(submitButton(sent.get(world)!.page)).toBeEnabled();
});
