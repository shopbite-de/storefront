import { expect, type Browser, type Page } from "@playwright/test";
import { createSealer } from "../../../server/session/seal";
import { Given, Then, When, type World } from "./fixtures";
import {
  gotoHydrated,
  logIn,
  register,
  waitForHydration,
} from "../support/storefront";

export async function logOut(page: Page) {
  await gotoHydrated(page, "/konto");
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/account/logout")),
    page
      .getByRole("main")
      .getByRole("button", { name: "Abmelden", exact: true })
      .click(),
  ]);
}

/** An account made in a browser of its own, so this visitor stays a guest. */
async function accountFor(
  browser: Browser,
  world: World,
  baseURL: string | undefined,
) {
  const context = await browser.newContext({ baseURL });
  try {
    const page = await context.newPage();
    await register(page, world);
    await expectLoggedIn(page);
  } finally {
    await context.close();
  }
}

async function expectLoggedIn(page: Page) {
  await gotoHydrated(page, "/");
  await expect(
    page.getByRole("banner").getByRole("link", { name: "Mein Konto" }),
  ).toBeVisible();
}

Given("I have an account", async ({ browser, world, baseURL }) => {
  await accountFor(browser, world, baseURL);
});

Given(
  "I am a logged-in customer",
  async ({ browser, page, world, baseURL }) => {
    await accountFor(browser, world, baseURL);
    await logIn(page, world.email, world.password);
    await expectLoggedIn(page);
  },
);

When("I register an account", async ({ page, world }) => {
  await register(page, world);
});

When("I log in", async ({ page, world }) => {
  await logIn(page, world.email, world.password);
});

When("I log in with a wrong password", async ({ page, world }) => {
  await logIn(page, world.email, `${world.password}-wrong`);
});

When("I log out", async ({ page }) => {
  await logOut(page);
});

When("I log out and log in again", async ({ page, world }) => {
  await logOut(page);
  await logIn(page, world.email, world.password);
  await expectLoggedIn(page);
});

Then("I am logged in", async ({ page }) => {
  await expectLoggedIn(page);
});

Then("I am logged out", async ({ page }) => {
  await gotoHydrated(page, "/");
  await expect(
    page.getByRole("banner").getByRole("link", { name: "Anmelden" }),
  ).toBeVisible();
});

Then("I am told the e-mail or password is wrong", async ({ page }) => {
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Bitte überprüfen Sie Ihre Zugangsdaten." }),
  ).toBeVisible();
});

When("I ask for a new password", async ({ page, world }) => {
  await gotoHydrated(page, "/anmelden");
  await page.getByRole("link", { name: "Passwort vergessen?" }).click();
  await page.waitForURL(/\/passwort-vergessen$/);
  await waitForHydration(page);
  await page
    .getByRole("main")
    .getByRole("textbox", { name: "E-Mail", exact: true })
    .fill(world.email);
  await Promise.all([
    page.waitForResponse((r) =>
      r.url().includes("/api/account/password-reset"),
    ),
    page.getByRole("button", { name: "Link senden" }).click(),
  ]);
});

Then("I am told an e-mail is on its way", async ({ page }) => {
  await expect(
    page.getByRole("main").getByText("E-Mail ist unterwegs"),
  ).toBeVisible();
});

Then(
  "I receive an e-mail with a link to set a new password",
  async ({ backend, world }) => {
    const mails = await backend.mailsTo(world.email);
    const link = mails
      .flatMap((mail) => mail.links)
      .find((url) => url.includes("/account/recover/password"));
    expect(link, `a reset link in the mails to ${world.email}`).toBeTruthy();
    world.mailLinks = [link!];
  },
);

/** Opens the reset link of the last mail on this storefront. */
async function openResetLink(page: Page, world: World, baseURL?: string) {
  // the link names the shop's domain; this storefront may run elsewhere
  const link = new URL(world.mailLinks![0]!);
  await gotoHydrated(
    page,
    new URL(link.pathname + link.search, baseURL).toString(),
  );
}

/** The form of the reset page, which asks for the new password twice. */
const newPasswordField = (page: Page) =>
  page
    .getByRole("main")
    .getByRole("textbox", { name: "Neues Passwort", exact: true });

async function enterNewPassword(page: Page, world: World) {
  const form = page.getByRole("main");
  await newPasswordField(page).fill(world.newPassword);
  await form
    .getByRole("textbox", { name: "Neues Passwort wiederholen", exact: true })
    .fill(world.newPassword);
  await form.getByRole("button", { name: "Passwort speichern" }).click();
  await expect(form.getByText("Ihr Passwort ist geändert.")).toBeVisible();
}

When(
  "I set a new password through that link",
  async ({ page, world, baseURL }) => {
    await openResetLink(page, world, baseURL);
    await enterNewPassword(page, world);
  },
);

When("I open that link", async ({ page, world, baseURL }) => {
  await openResetLink(page, world, baseURL);
  // the page takes the link's secret off the address bar once read
  await page.waitForURL((url) => !url.searchParams.has("hash"));
});

When("I reload the page", async ({ page }) => {
  await page.reload();
  await waitForHydration(page);
});

When("I enter a new password", async ({ page, world }) => {
  await enterNewPassword(page, world);
});

When(
  "I open the page to set a new password without a link",
  async ({ page }) => {
    await gotoHydrated(page, "/account/recover/password");
  },
);

When(
  "I open the page to set a new password without a link or its scripts",
  async ({ page }) => {
    // the server's page only: no script of the app runs
    await page.route(/\.m?js(\?|$)/, (route) => route.abort());
    await page.goto("/account/recover/password");
  },
);

Then("I am asked for a new password", async ({ page }) => {
  await expect(newPasswordField(page)).toBeVisible();
  await expect(
    page.getByRole("main").getByRole("button", { name: "Passwort speichern" }),
  ).toBeVisible();
});

Then("I am told the link is incomplete or has expired", async ({ page }) => {
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Der Link ist unvollständig oder abgelaufen." }),
  ).toBeVisible();
  await expect(newPasswordField(page)).toHaveCount(0);
});

Then("I can request a new link from there", async ({ page }) => {
  const link = page
    .getByRole("main")
    .getByRole("link", { name: "Neuen Link anfordern" });
  // a failed expectation, not the scenario's timeout, when there is none
  await expect(link).toBeVisible();
  await link.click();
  await page.waitForURL(/\/passwort-vergessen$/);
  await expect(
    page.getByRole("main").getByRole("button", { name: "Link senden" }),
  ).toBeVisible();
});

Then("I can log in with the new password", async ({ page, world }) => {
  await logIn(page, world.email, world.newPassword);
  await expectLoggedIn(page);
});

type StorageState = Awaited<
  ReturnType<ReturnType<Page["context"]>["storageState"]>
>;

/** The cookies of a visitor as somebody else has them. */
const copies = new WeakMap<Page, StorageState>();

Given("somebody has a copy of my session", async ({ page }) => {
  copies.set(page, await page.context().storageState());
});

When("I do not visit the shop for a long time", async ({ page, backend }) => {
  // no tab is open that asks for anything meanwhile
  await page.goto("about:blank");
  await backend.letDaysPass(31);
});

Then(
  "the copy of my session opens no account",
  async ({ page, browser, baseURL }) => {
    const context = await browser.newContext({
      baseURL,
      storageState: copies.get(page)!,
    });
    try {
      const { cookies } = await context.storageState();
      expect(cookies.length, "cookies of the copy").toBeGreaterThan(0);
      const account = await context.request.get("/api/account");
      expect(await account.text()).not.toContain("@");
      const orders = await context.request.get("/api/account/orders");
      expect(orders.status()).toBe(401);
    } finally {
      await context.close();
    }
  },
);

/** The storefront's session as a browser has it that was away for days. */
async function ageSession(page: Page, days: number) {
  const context = page.context();
  const cookie = (await context.cookies()).find(({ name }) =>
    name.endsWith("shopbite-session"),
  )!;
  const sealer = createSealer({
    passwords: [process.env.NUXT_VISITOR_SESSION_PASSWORD!],
    name: cookie.name,
  });
  const payload = sealer.unseal(cookie.value) as { t: number };
  await context.addCookies([
    {
      ...cookie,
      value: sealer.seal({ ...payload, t: payload.t - days * 86_400_000 }),
    },
  ]);
}

When(
  "I do not visit the shop for {int} days",
  async ({ page, backend }, days: number) => {
    // no tab is open that asks for anything meanwhile
    await page.goto("about:blank");
    await backend.letDaysPass(days);
    await ageSession(page, days);
  },
);

When("I only look at the start page", async ({ page }) => {
  await page.goto("/");
  await page.waitForLoadState("networkidle");
});
