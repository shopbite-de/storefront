import { expect, type Page } from "@playwright/test";
import type { Backend } from "../support/backends";
import {
  deliver,
  endpointOf,
  shownMessages,
  tapMessage,
  workerOf,
} from "../support/messages";
import {
  gotoHydrated,
  register,
  waitForHydration,
} from "../support/storefront";
import { Given, Then, When } from "./fixtures";
import {
  codeOf,
  main,
  state,
  tomorrow,
  tomorrowWords,
  watchShifts,
} from "./tableRequest.steps";

/** Messages about a table on the guest's device (#748). */
const messagesSwitch = (page: Page) =>
  main(page).getByRole("switch", {
    name: "Benachrichtigen Sie mich",
    exact: true,
  });
const expectState = (page: Page, is: "on" | "off") =>
  expect(messagesSwitch(page)).toHaveAttribute(
    "aria-checked",
    String(is === "on"),
    { timeout: 15_000 },
  );
/** The guest's answer to the browser's question from here on. */
const say = (page: Page, answer: NotificationPermission) =>
  page.evaluate(
    (value) => localStorage.setItem("bdd-guest-says", value),
    answer,
  );
async function press(page: Page) {
  await expect(messagesSwitch(page)).not.toHaveAttribute("aria-busy", "true");
  // it has to be the one without the push service
  await workerOf(page);
  await messagesSwitch(page).click();
}
/** Of the one table, as its messages have it. */
const messageOf = async (page: Page, backend: Backend, kind: string) => {
  const mine = (await backend.tableRequests()).at(-1)!;
  return {
    mine,
    message: {
      version: 1,
      kind,
      state: kind,
      date: await tomorrow(page),
      time: "19:00",
      language: "de",
      reference: mine.reference,
      sentAt: Date.now(),
    },
  };
};
/** As the backend sends it: to the devices it has. */
async function send(page: Page, backend: Backend, kind: string) {
  const { mine, message } = await messageOf(page, backend, kind);
  const endpoint = await endpointOf(page);
  const isReached = !!endpoint && mine.endpoints.includes(endpoint);
  if (isReached) await deliver(page, message);
  return isReached;
}

Given("the restaurant sends messages about tables", ({ backend }) =>
  backend.sendMessages(true),
);
When("the restaurant sends no messages any more", ({ backend }) =>
  backend.sendMessages(false),
);
Given("the shop offers no messages", ({ backend }) =>
  backend.answerTableRequest("unmessaged"),
);
Given("I have an iPhone that has no messages in the browser", ({ page }) =>
  page.addInitScript(() => {
    Object.defineProperty(navigator, "userAgent", {
      value:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1",
    });
    Reflect.deleteProperty(window, "PushManager");
    Reflect.deleteProperty(window, "Notification");
  }),
);

Then(
  "the device can notify me, and it has not asked for anything",
  async ({ page }) => {
    await expectState(page, "off");
    expect(
      await page.evaluate(() => localStorage.getItem("bdd-asked")),
    ).toBeNull();
    expect(await endpointOf(page)).toBeNull();
  },
);
Then(
  "I read what messages will come: {string}",
  async ({ page }, text: string) => {
    await expect(messagesSwitch(page)).toHaveAccessibleDescription(
      new RegExp(text),
    );
  },
);
When("I switch the messages on", async ({ page }) => {
  await press(page);
  await expectState(page, "on");
});
When("I switch the messages off", async ({ page }) => {
  await press(page);
  await expectState(page, "off");
});
When("I switch the messages on with the keyboard", async ({ page }) => {
  await workerOf(page);
  const isThere = () =>
    messagesSwitch(page).evaluate((el) => el === document.activeElement);
  for (let tabs = 0; tabs < 30 && !(await isThere()); tabs++) {
    await page.keyboard.press("Tab");
  }
  await page.keyboard.press("Space");
});
When("I switch the messages on, and tell the browser no", async ({ page }) => {
  await say(page, "denied");
  await press(page);
});
When(
  "I switch the messages on, and close the browser's question",
  async ({ page }) => {
    await say(page, "default");
    await press(page);
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem("bdd-asked")))
      .toBe("1");
  },
);
When("I switch the messages on, and no answer comes", async ({ page }) => {
  // the shop has it, and the answer is lost
  const worker = await workerOf(page);
  await worker.evaluate(() => {
    const real = globalThis.fetch;
    globalThis.fetch = async (...args) => {
      await real(...args);
      globalThis.fetch = real;
      throw new TypeError("Failed to fetch");
    };
  });
  await messagesSwitch(page).click();
});
Then(
  "the messages are on, and the switch keeps the focus",
  async ({ page }) => {
    await expectState(page, "on");
    await expect(messagesSwitch(page)).toBeFocused();
  },
);
Then("the messages are on", ({ page }) => expectState(page, "on"));
Then("the messages are off", ({ page }) => expectState(page, "off"));
Then(
  "I read why there are no messages, and no switch is left",
  async ({ page }) => {
    const reason = main(page).getByText(
      "Benachrichtigungen sind für diese Seite gesperrt.",
    );
    await expect(reason).toBeVisible();
    await expect(messagesSwitch(page)).toHaveCount(0);
    // after the press it is where the switch was
    const isPressed = await page.evaluate(
      () => document.activeElement !== document.body,
    );
    if (isPressed) await expect(reason.locator("..")).toBeFocused();
  },
);
Then("I am told that it did not work, and can try again", async ({ page }) => {
  await expect(main(page).getByRole("alert")).toHaveText(
    "Das hat nicht geklappt. Bitte versuchen Sie es noch einmal.",
  );
  await expect(messagesSwitch(page)).toBeFocused();
  await expectState(page, "off");
});
Then("nothing offers messages", async ({ page }) => {
  await expect(state(page)).not.toBeEmpty();
  await page.waitForLoadState("networkidle");
  await expect(messagesSwitch(page)).toHaveCount(0);
  expect(await main(page).innerText()).not.toMatch(/Benachrichtig/);
});
Then(
  "I read the two steps to the home screen, and that there is the calendar",
  async ({ page }) => {
    await expect(
      main(page)
        .getByText(/„Teilen“.*„Zum Home-Bildschirm“/)
        .filter({ visible: true }),
    ).toBeVisible();
    await expect(
      main(page)
        .getByText("Oder tragen Sie den Termin in den Kalender ein")
        .filter({ visible: true }),
    ).toBeVisible();
    await expect(messagesSwitch(page)).toHaveCount(0);
  },
);

When("I leave the page of my table", ({ page }) =>
  gotoHydrated(page, "/kontakt"),
);
When("I load the page of my table once more", async ({ page }) => {
  await page.reload();
  await waitForHydration(page);
  await expect(state(page)).not.toBeEmpty();
  await watchShifts(page);
});
When("I open my table in the account by its address", async ({ page }) => {
  const { reservations } = await (
    await page.request.get("/api/account/reservations")
  ).json();
  await gotoHydrated(page, `/konto/reservierung/${reservations[0].id}`);
});

When(
  "its message {string} arrives",
  async ({ page, backend }, kind: string) => {
    expect(await send(page, backend, kind)).toBe(true);
  },
);
When("a message of before arrives late", async ({ page, backend }) => {
  await expect.poll(() => endpointOf(page)).toBeNull();
  await deliver(page, (await messageOf(page, backend, "confirmed")).message);
});
When("a message arrives that cannot be read", ({ page }) =>
  deliver(page, "<html>"),
);
Then("no message reaches me any more", async ({ page, backend }) => {
  await expect
    .poll(() => send(page, backend, "confirmed"), { timeout: 15_000 })
    .toBe(false);
});
Then("the restaurant has no device of mine", async ({ backend }) => {
  expect((await backend.tableRequests()).at(-1)!.endpoints).toEqual([]);
});
Then(
  "the device shows {string} for tomorrow at {string}",
  async ({ page }, title: string, time: string) => {
    const [shown, ...more] = await shownMessages(page);
    expect(more).toEqual([]);
    expect(shown).toMatchObject({
      title,
      body: `${await tomorrowWords(page)}, ${time} Uhr`,
    });
    expect(JSON.stringify(shown)).not.toMatch(/Ada|1234567/);
    expect(JSON.stringify(shown)).not.toContain(codeOf(page));
  },
);
Then(
  "the device shows {string} and no day",
  async ({ page }, title: string) => {
    expect(await shownMessages(page)).toEqual([
      expect.objectContaining({
        title,
        body: "Tippen Sie hier, um nachzusehen.",
      }),
    ]);
  },
);
Then("the device shows no message", async ({ page }) => {
  expect(await shownMessages(page)).toEqual([]);
});
When("I tap the message", async ({ page }) => {
  const { opened, focused } = await tapMessage(page);
  fronts.set(page, focused ?? null);
  if (opened) await gotoHydrated(page, opened);
});
const fronts = new WeakMap<Page, string | null>();
Then("the page I have open comes to the front", ({ page }) => {
  // a browser knows the address a page was loaded with, not the one of now
  expect(fronts.get(page)).toContain(new URL(page.url()).origin);
});
Then("I read that this device shows no table for it", async ({ page }) => {
  await expect(
    main(page).getByRole("heading", { name: "Nicht mehr auf diesem Gerät" }),
  ).toBeVisible();
});

When("I log out, and the shop does not answer", async ({ page }) => {
  await page.route("**/api/account/logout", () => {});
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
  });
  await page
    .getByRole("button", { name: "Abmelden" })
    .first()
    .click({ noWaitAfter: true });
});
When("my login ends, and another customer comes", async ({ page, world }) => {
  await page.context().clearCookies({ name: /shopbite-session$/ });
  await register(page, {
    email: `other-${world.email}`,
    password: world.password,
  });
  await page.waitForURL(/\/konto/);
});

const asked = new WeakMap<Page, string[]>();
Given("what the page asks the shop is watched", ({ page }) => {
  const urls: string[] = [];
  asked.set(page, urls);
  page.context().on("request", (request) => {
    // the worker takes every file of the shop, as ever
    if (!request.serviceWorker()) urls.push(request.url());
  });
});
Then("nothing of it was loaded or asked", async ({ page }) => {
  const urls = asked.get(page)!;
  expect(urls.length).toBeGreaterThan(5);
  expect(urls.filter((url) => url.endsWith("/messages"))).toEqual([]);
  const { request } = page;
  for (const url of urls.filter((one) => /\/_nuxt\/.*\.js$/.test(one))) {
    const script = await (await request.get(url)).text();
    expect(script, url).not.toContain("requestPermission");
  }
  expect(await (await request.get("/")).text()).not.toContain("table-messages");
  expect(await (await request.get("/reservierung")).text()).not.toContain(
    "table-messages",
  );
});
