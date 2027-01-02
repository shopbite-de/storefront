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
const tile = (page: Page) =>
  main(page).getByRole("button", {
    name: /^(Erinnern lassen|Nachricht bekommen)/,
  });
const sheet = (page: Page) =>
  page.getByRole("dialog", { name: /^(Erinnern lassen|Nachricht bekommen)$/ });
/** The window of the tile, which may be open from the step before. */
async function openSheet(page: Page) {
  if (!(await sheet(page).count())) await tile(page).click();
  await expect(sheet(page)).toBeVisible();
}
async function closeSheet(page: Page) {
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toHaveCount(0);
  await expect(tile(page)).toBeFocused();
}
/** Looks at the window and closes it again. */
async function inSheet(page: Page, look: () => Promise<unknown>) {
  await openSheet(page);
  await look();
  await closeSheet(page);
}
const messagesSwitch = (page: Page) =>
  sheet(page).getByRole("switch", {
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
  await openSheet(page);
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
Given(
  "I have an iPhone that has no messages in the browser",
  async ({ page }) => {
    const iphone =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1";
    await page.setExtraHTTPHeaders({ "user-agent": iphone });
    await page.addInitScript((value) => {
      Object.defineProperty(navigator, "userAgent", { value });
      Reflect.deleteProperty(window, "PushManager");
      Reflect.deleteProperty(window, "Notification");
    }, iphone);
  },
);

Then(
  "the device can notify me, and it has not asked for anything",
  async ({ page }) => {
    await inSheet(page, () => expectState(page, "off"));
    await expect(tile(page)).toHaveAccessibleName("Erinnern lassen");
    expect(
      await page.evaluate(() => localStorage.getItem("bdd-asked")),
    ).toBeNull();
    expect(await endpointOf(page)).toBeNull();
  },
);
Then(
  "I read what messages will come: {string}",
  async ({ page }, text: string) => {
    await inSheet(page, () =>
      expect(messagesSwitch(page)).toHaveAccessibleDescription(
        new RegExp(text),
      ),
    );
  },
);
When("I switch the messages on", async ({ page }) => {
  await press(page);
  await expectState(page, "on");
  await closeSheet(page);
});
When("I switch the messages off", async ({ page }) => {
  await press(page);
  await expectState(page, "off");
  await closeSheet(page);
});
When("I switch the messages on with the keyboard", async ({ page }) => {
  await workerOf(page);
  await tile(page).focus();
  await page.keyboard.press("Enter");
  await expect(messagesSwitch(page)).toBeVisible();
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
  await openSheet(page);
  await messagesSwitch(page).click();
});
/** The shop has this browser's address: messages would arrive. */
const isReached = async (page: Page, backend: Backend) => {
  const endpoint = await endpointOf(page);
  const mine = (await backend.tableRequests()).at(-1)!;
  return !!endpoint && mine.endpoints.includes(endpoint);
};
When(
  "I switch the messages on, and go to the start page before the browser is ready",
  async ({ page, backend }) => {
    await (
      await workerOf(page)
    ).evaluate(() => {
      const { prototype } = (
        globalThis as unknown as {
          PushManager: {
            prototype: { subscribe: (options: object) => Promise<unknown> };
          };
        }
      ).PushManager;
      const real = prototype.subscribe;
      prototype.subscribe = async (options) => {
        await new Promise((resolve) => setTimeout(resolve, 3_000));
        return real(options);
      };
    });
    await openSheet(page);
    await messagesSwitch(page).click();
    await page.waitForTimeout(800);
    await gotoHydrated(page, "/");
    await expect
      .poll(() => isReached(page, backend), { timeout: 15_000 })
      .toBe(true);
  },
);
When("I log out on my account page", async ({ page }) => {
  await gotoHydrated(page, "/konto");
  await page.getByRole("button", { name: "Abmelden" }).first().click();
  await page.waitForURL(/anmelden/);
});
When(
  "I switch the messages on, and log out before the answer comes",
  async ({ page, backend }) => {
    const worker = await workerOf(page);
    await worker.evaluate(() => {
      const real = globalThis.fetch;
      globalThis.fetch = async (...args) => {
        const answer = await real(...args);
        globalThis.fetch = real;
        await new Promise((resolve) => setTimeout(resolve, 3_000));
        Object.assign(globalThis, { hasAnswered: true });
        return answer;
      };
    });
    await openSheet(page);
    await messagesSwitch(page).click();
    await closeSheet(page);
    await expect
      .poll(() => isReached(page, backend), { timeout: 15_000 })
      .toBe(true);
    await page.getByRole("button", { name: "Abmelden" }).first().click();
    await page.waitForURL(/anmelden/);
    await expect
      .poll(() => worker.evaluate(() => "hasAnswered" in globalThis))
      .toBe(true);
    // and what the worker makes of it
    await page.waitForTimeout(500);
  },
);

const DAY_MS = 86_400_000;
When(
  "a message says that it is {int} days later",
  async ({ page, backend }, days: number) => {
    const { message } = await messageOf(page, backend, "moved");
    const date = new Date(Date.parse(message.date) + days * DAY_MS);
    await backend.answerTableRequest("moved later");
    await deliver(page, {
      ...message,
      state: "confirmed",
      date: date.toISOString().slice(0, 10),
    });
  },
);
When(
  "I open the start page after the day it was first for",
  async ({ page }) => {
    await page.clock.install({ time: Date.now() + 2.5 * DAY_MS });
    await gotoHydrated(page, "/");
    // it asks its worker once it has nothing else to do
    await page.clock.runFor(5_000);
    await page.waitForTimeout(1_500);
  },
);
Then("messages still reach me", async ({ page, backend }) => {
  expect(await isReached(page, backend)).toBe(true);
});
Then(
  "this device keeps the table for {int} days more",
  async ({ page }, days: number) => {
    const ends = async () => {
      const kept = (await page.context().cookies()).filter(({ name }) =>
        name.includes("shopbite-table-"),
      );
      return Math.max(...kept.map(({ expires }) => expires * 1_000));
    };
    const until = Date.parse(await tomorrow(page)) + days * DAY_MS;
    await expect.poll(ends).toBeGreaterThan(until);
  },
);

When(
  "the restaurant moves it while I look at it",
  async ({ page, backend }) => {
    const { message } = await messageOf(page, backend, "moved");
    await backend.answerTableRequest("moved");
    await deliver(page, { ...message, state: "confirmed", time: "20:00" });
  },
);
Then("my table is at {string}", async ({ page }, time: string) => {
  await expect(
    main(page)
      .getByRole("region", { name: "Ihr Tisch" })
      .getByText(`${time} Uhr`, { exact: true }),
  ).toBeVisible();
});
When(
  "my login ends, and I log in from the message",
  async ({ page, world }) => {
    await page.context().clearCookies({ name: /shopbite-session$/ });
    await gotoHydrated(page, "/kontakt");
    const { opened } = await tapMessage(page);
    await gotoHydrated(page, opened!);
    await page.waitForURL(/anmelden/);
    await page.getByLabel("E-Mail").first().fill(world.email);
    await page.getByLabel("Passwort").first().fill(world.password);
    await main(page).getByRole("button", { name: "Anmelden" }).click();
  },
);
Then("I am at my table in the account", ({ page }) =>
  expect(page).toHaveURL(/\/konto\/reservierung\/[\w-]+$/),
);
When("I press the switch, and its script does not load", async ({ page }) => {
  // nor does the worker have it, which keeps every script of the shop
  await openSheet(page);
  const session = await page.context().newCDPSession(page);
  await session.send("Network.enable");
  await session.send("Network.setBypassServiceWorker", { bypass: true });
  let missing = 0;
  await page.route(/_nuxt\/.*\.js/, (route) => {
    missing++;
    return route.abort();
  });
  await messagesSwitch(page).click();
  await expect.poll(() => missing).toBeGreaterThan(0);
});
Given("my browser has no push service", async ({ page }) => {
  await (
    await workerOf(page)
  ).evaluate(() => {
    const { prototype } = (
      globalThis as unknown as { PushManager: { prototype: object } }
    ).PushManager;
    Object.assign(prototype, {
      subscribe: () =>
        Promise.reject(new DOMException("Registration failed", "AbortError")),
    });
  });
});
When("I press the switch", async ({ page }) => {
  await openSheet(page);
  await messagesSwitch(page).click();
});
Then(
  "I read that this browser cannot, and that there is the calendar",
  async ({ page }) => {
    const reason = sheet(page)
      .getByText("Dieser Browser kann Sie nicht benachrichtigen.")
      .filter({ visible: true });
    await expect(reason).toBeVisible();
    await expect(reason.locator("..")).toBeFocused();
    await expect(reason.locator("..")).toContainText("in den Kalender ein");
    await expect(messagesSwitch(page)).toHaveCount(0);
    await expect(sheet(page).getByRole("alert")).toHaveCount(0);
    await closeSheet(page);
  },
);

Then(
  "the messages are on, and the switch keeps the focus",
  async ({ page }) => {
    await expectState(page, "on");
    await expect(messagesSwitch(page)).toBeFocused();
    await closeSheet(page);
  },
);
/** Both the switch and its tile say so. */
async function expectSaid(page: Page, is: "on" | "off") {
  await inSheet(page, () => expectState(page, is));
  await expect(tile(page)).toHaveAccessibleName(
    is === "on" ? /: an$/ : /^(Erinnern lassen|Nachricht bekommen)$/,
  );
}
Then("the messages are on", ({ page }) => expectSaid(page, "on"));
Then("the messages are off", ({ page }) => expectSaid(page, "off"));
Then(
  "I read why there are no messages, and no switch is left",
  async ({ page }) => {
    // after the press it is where the switch was
    const isPressed = !!(await sheet(page).count());
    await openSheet(page);
    const reason = sheet(page).getByText(
      "Benachrichtigungen sind für diese Seite gesperrt.",
    );
    await expect(reason).toBeVisible();
    await expect(messagesSwitch(page)).toHaveCount(0);
    if (isPressed) await expect(reason.locator("..")).toBeFocused();
    await closeSheet(page);
  },
);
Then("I am told that it did not work, and can try again", async ({ page }) => {
  await expect(sheet(page).getByRole("alert")).toHaveText(
    "Das hat nicht geklappt. Bitte versuchen Sie es noch einmal.",
  );
  await expect(messagesSwitch(page)).toBeFocused();
  await expectState(page, "off");
  await closeSheet(page);
});
Then("nothing offers messages", async ({ page }) => {
  await expect(state(page)).not.toBeEmpty();
  await page.waitForLoadState("networkidle");
  await expect(tile(page)).toHaveCount(0);
  expect(await main(page).innerText()).not.toMatch(
    /Benachrichtig|Erinner|Nachricht/,
  );
});
Then(
  "I read the two steps to the home screen, and that there is the calendar",
  async ({ page }) => {
    await openSheet(page);
    await expect(
      sheet(page)
        .getByText(/„Teilen“.*„Zum Home-Bildschirm“/)
        .filter({ visible: true }),
    ).toBeVisible();
    await expect(
      sheet(page)
        .getByText("Oder tragen Sie den Termin in den Kalender ein")
        .filter({ visible: true }),
    ).toBeVisible();
    await expect(messagesSwitch(page)).toHaveCount(0);
    await closeSheet(page);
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
Then(
  "the device says that the table for tomorrow at {string} is cancelled, and whom to ask",
  async ({ page }, time: string) => {
    expect(await shownMessages(page)).toEqual([
      expect.objectContaining({
        title: "Wir mussten Ihren Tisch stornieren",
        body: `${await tomorrowWords(page)}, ${time} Uhr. Bei Fragen rufen Sie uns bitte an.`,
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
