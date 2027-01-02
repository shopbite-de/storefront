import { expect, type Page } from "@playwright/test";
import { escape, gotoHydrated, logIn, register } from "../support/storefront";
import { logOut } from "./account.steps";
import { Given, Then, When } from "./fixtures";
import {
  main,
  nameField,
  onSlowPhone,
  phoneField,
  state,
  told,
  tomorrowWords,
  watchShifts,
  withdraw,
} from "./tableRequest.steps";

/** A customer's tables in the account (#746). */
const LIST = "/konto/reservierungen";
const ROUTE = "/api/account/reservations";

const rows = (page: Page) =>
  main(page).getByRole("listitem").getByRole("link").filter({ hasText: "Uhr" });
const way = (page: Page) =>
  page
    .getByRole("navigation", { name: "Kundenkonto" })
    .getByRole("link", { name: "Reservierungen", exact: true });
/** The id of the customer's newest table. */
async function idOf(page: Page): Promise<string> {
  const { reservations } = await (await page.request.get(ROUTE)).json();
  expect(reservations).toHaveLength(1);
  return reservations[0].id;
}

Then(
  "the form has the name {string} and the number {string}",
  async ({ page }, name: string, phone: string) => {
    await expect(nameField(page)).toHaveValue(name);
    await expect(phoneField(page)).toHaveValue(phone);
  },
);
Then(
  "my account has the name {string} and the number {string}",
  async ({ page }, name: string, phone: string) => {
    const { customer } = await (await page.request.get("/api/account")).json();
    expect(`${customer.firstName} ${customer.lastName}`).toBe(name);
    expect(customer.phone).toBe(phone);
  },
);

When("I log in on another device", async ({ world, otherPage: other }) => {
  await logIn(other, world.email, world.password);
});
Then(
  "my account there has {string} for tomorrow at {string} among {string}",
  async (
    { page, otherPage: other },
    word: string,
    time: string,
    group: string,
  ) => {
    await gotoHydrated(other, LIST);
    const section = main(other)
      .locator("section")
      .filter({ has: other.getByRole("heading", { name: group }) });
    await expect(section.getByRole("link")).toHaveCount(1);
    await expect(section.getByRole("link")).toContainText(
      new RegExp(
        `${escape(await tomorrowWords(page))}, ${time}\\sUhr.*2 Personen.*${escape(word)}`,
        "s",
      ),
    );
  },
);
When("I open that table there", ({ otherPage: other }) => rows(other).click());
Then("the other device says {string}", ({ otherPage: other }, word: string) =>
  expect(state(other)).toContainText(word),
);
When("I cancel it there", ({ otherPage: other }) => withdraw(other));
Then(
  "the other device says {string}, and its heading has the focus",
  async ({ otherPage: other }, word: string) => {
    await expect(state(other)).toContainText(word);
    await expect(
      main(other).getByRole("heading", { level: 1, name: "Ihr Tisch" }),
    ).toBeFocused();
  },
);

When("I open my tables in the account", ({ page }) => gotoHydrated(page, LIST));
When("I open my tables in the account without a login", ({ page }) =>
  page.goto(LIST),
);
When("I open my tables in the account on a slow phone", async ({ page }) => {
  await onSlowPhone(page);
  await page.goto(LIST);
  await watchShifts(page);
  await expect(rows(page)).toHaveCount(1);
  await page.waitForTimeout(500);
});
Then("the page names my table once", async ({ page }) => {
  await expect(rows(page)).toHaveCount(1);
  const words = `${await tomorrowWords(page)}, 19:00`;
  await expect(page.getByRole("link").filter({ hasText: words })).toHaveCount(
    1,
  );
});
When("I open the table in the list", ({ page }) => rows(page).click());
When("I open my table in the account and cancel it", async ({ page }) => {
  await rows(page).click();
  await expect(page).toHaveURL(/\/konto\/reservierung\/[\w-]+$/);
  await withdraw(page);
  await expect(state(page)).toContainText("Storniert");
});

When(
  "another customer opens the address of my table in the account",
  async ({ page, otherPage: other }) => {
    await register(other, {
      email: `other-${Date.now()}@example.com`,
      password: "a-long-password-2",
    });
    await expect(other).toHaveURL(/\/konto$/);
    await gotoHydrated(other, `/konto/reservierung/${await idOf(page)}`);
  },
);
When(
  "I open the address of my table in the account on another device of mine",
  async ({ page, world, otherPage: other }) => {
    await logIn(other, world.email, world.password);
    await gotoHydrated(other, `/konto/reservierung/${await idOf(page)}`);
  },
);
Then(
  "they read the same as for a table that does not exist",
  async ({ otherPage: other }) => {
    const title = main(other).getByRole("heading", { name: "Nicht gefunden" });
    await expect(title).toBeVisible();
    const foreign = await main(other).innerText();
    await gotoHydrated(other, `/konto/reservierung/${"f".repeat(32)}`);
    await expect(title).toBeVisible();
    expect(await main(other).innerText()).toBe(foreign);
  },
);
Then("they cannot cancel it either", async ({ page, otherPage: other }) => {
  const answers = [];
  for (const id of [await idOf(page), "f".repeat(32)]) {
    const headers = { origin: new URL(page.url()).origin };
    const answer = await other.request.post(`${ROUTE}/${id}/cancel`, {
      headers,
    });
    answers.push({ status: answer.status(), ...(await answer.json()) });
  }
  expect(answers[0]).toMatchObject({
    status: 404,
    data: { code: "not_found" },
  });
  expect(answers[0].data).toEqual(answers[1].data);
});

Then("I am asked to log in", async ({ page }) => {
  await expect(page).toHaveURL(/\/anmelden$/);
  await expect(
    main(page).getByRole("button", { name: "Anmelden", exact: true }),
  ).toBeVisible();
});
Then("nothing was asked about tables in an account", async ({ page }) => {
  await page.waitForLoadState("networkidle");
  const seen = told.get(page)!;
  expect(seen.some((text) => text.includes("/api/"))).toBe(true);
  expect(seen.filter((text) => text.includes(ROUTE))).toEqual([]);
  expect(await page.content()).not.toContain("account-has-reservations");
});

When("I open my account, and then my orders", async ({ page }) => {
  const answered = page.waitForResponse(`**${ROUTE}**`);
  await gotoHydrated(page, "/konto");
  await answered;
  await page
    .getByRole("navigation", { name: "Kundenkonto" })
    .getByRole("link", { name: "Bestellungen", exact: true })
    .click();
  await expect(page).toHaveURL(/\/konto\/bestellungen$/);
});
Then("the account has a way to my tables", ({ page }) =>
  expect(way(page)).toBeVisible(),
);
Then("the account has no way to my tables", async ({ page }) => {
  await expect(
    page.getByRole("heading", { level: 1, name: "Bestellungen" }),
  ).toBeVisible();
  await expect(way(page)).toHaveCount(0);
});
Given("the shop shows no tables in accounts", ({ backend }) =>
  backend.answerTableRequest("hidden"),
);
When("I log out in another tab", async ({ page }) => {
  const origin = new URL(page.url()).origin;
  const answer = await page.request.post("/api/account/logout", {
    headers: { origin },
  });
  expect(answer.ok()).toBe(true);
});

const post = async (page: Page, path: string, data?: object) => {
  const { origin } = new URL(page.url());
  const answer = await page.request.post(path, { headers: { origin }, data });
  expect(answer.ok(), await answer.text()).toBe(true);
};
/** Whoever was logged in here is not any more, and did not log out. */
const endLogin = (page: Page) =>
  page.context().clearCookies({ name: /shopbite-session$/ });
When("{string} logs in, in another tab", async ({ page }, name: string) => {
  const [firstName, lastName] = name.split(" ");
  await endLogin(page);
  await post(page, "/api/account/register", {
    email: `bdd-${Date.now()}@example.com`,
    password: "a-long-password-3",
    firstName,
    lastName,
    billingAddress: {
      street: "Musterweg 2",
      postalCode: "12345",
      city: "Musterstadt",
      phone: "0987654321",
    },
  });
});
When(
  "my login ends, and I log in again in another tab",
  async ({ page, world: { email, password } }) => {
    await endLogin(page);
    await post(page, "/api/account/login", { email, password });
  },
);
When("I log out on the account page of another tab", async ({ page }) => {
  const other = await page.context().newPage();
  await gotoHydrated(other, "/konto");
  await logOut(other);
});
When("the shop answers again and I open the page for a table", ({ page }) =>
  openFormAgain(page),
);
When(
  "five minutes pass, the shop answers again and I open the page for a table",
  async ({ page }) => {
    await page.clock.fastForward("05:00");
    await openFormAgain(page);
  },
);
async function openFormAgain(page: Page) {
  await page.unroute("**/api/reservations");
  await gotoHydrated(page, "/reservieren");
}
Then(
  /^the account in this browser has (\d+) tables?$/,
  async ({ page }, count: string) => {
    const answer = await page.request.get(ROUTE);
    expect((await answer.json()).total).toBe(Number(count));
  },
);
When("I open my table in the account", async ({ page }) => {
  await gotoHydrated(page, `/konto/reservierung/${await idOf(page)}`);
  await expect(state(page)).toContainText("Angefragt");
});
When("I open my table on its page", async ({ page }) => {
  await page.reload();
  await expect(state(page)).toContainText("Angefragt");
});
Then("the heading of the page has the focus", ({ page }) =>
  expect(main(page).getByRole("heading", { level: 1 })).toBeFocused(),
);

/** What is there at the first paint, before a script has asked anything. */
Then(
  "the server's page of my table says {string}",
  async ({ page }, title: string) => {
    const origin = new URL(page.url()).origin;
    const context = await page
      .context()
      .browser()!
      .newContext({
        javaScriptEnabled: false,
        baseURL: origin,
        storageState: await page.context().storageState(),
      });
    try {
      const plain = await context.newPage();
      await plain.goto(`/konto/reservierung/${await idOf(page)}`);
      await expect(state(plain)).toContainText(title);
    } finally {
      await context.close();
    }
  },
);
