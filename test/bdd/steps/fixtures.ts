import type { Page } from "@playwright/test";
import { test as base, createBdd } from "playwright-bdd";
import { contextWithMessages } from "../support/messages";
import { backendName, createBackend, type Backend } from "../support/backends";

/** What a scenario remembers between its steps. */
export type World = {
  /** The visitor's account (or guest) e-mail and password. */
  email: string;
  password: string;
  /** The password a reset sets; it opens nothing before. */
  newPassword: string;
  /** The wished time ("HH:MM") the checkout was left with. */
  wishedTime?: string;
  /** Where on the page the checkout's third section began, in pixels. */
  detailsTop?: number;
  /** Where the start page's sections and facts began, in pixels. */
  places?: readonly number[];
  /** Links of the last mail a step looked for. */
  mailLinks?: readonly string[];
};

/**
 * Tags that keep a scenario off a backend, with the reason in the feature
 * file. The skip shows in the report with this text.
 */
const ONLY: Record<string, Backend["name"]> = {
  "@memory-only": "memory",
  "@shopware-only": "shopware",
};

let counter = 0;
const unique = () =>
  `${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const test = base.extend<{
  backend: Backend;
  world: World;
  /** A browser of its own, next to `page`; closed with the scenario. */
  otherPage: Page;
}>({
  // every scenario starts with the open demo restaurant (auto fixture)
  backend: [
    async ({ request }, use, testInfo) => {
      const name = backendName();
      for (const tag of testInfo.tags) {
        const only = ONLY[tag];
        if (only && only !== name) {
          testInfo.skip(true, `${tag}: not run against the ${name} backend`);
        }
      }
      const backend = createBackend(name, request);
      if (testInfo.tags.includes("@names-main-variant")) {
        testInfo.skip(
          !(await backend.namesMainVariant()),
          "the ShopBite plugin does not name the main variant yet",
        );
      }
      if (testInfo.tags.includes("@keeps-logins")) {
        testInfo.skip(
          !(await backend.keepsLogins()),
          "this Shopware ends a login after a day",
        );
      }
      if (testInfo.tags.includes("@takes-preorders")) {
        testInfo.skip(
          !(await backend.takesPreorders()),
          "the ShopBite plugin takes no orders for later days yet",
        );
      }
      await backend.start();
      await use(backend);
      await backend.finish();
    },
    { auto: true },
  ],
  // messages to the device (#748) need a browser that shows them
  context: async (
    { context, contextOptions, baseURL, userAgent, viewport, locale },
    use,
    testInfo,
  ) => {
    if (!testInfo.tags.includes("@messages")) return use(context);
    const other = await contextWithMessages({
      ...contextOptions,
      baseURL,
      userAgent,
      viewport,
      locale,
    });
    await use(other);
    await other.browser()!.close();
  },
  otherPage: async ({ browser, baseURL }, use) => {
    const context = await browser.newContext({ baseURL });
    await use(await context.newPage());
    await context.close();
  },
  // Playwright reads the fixtures a fixture needs from its first parameter
  // eslint-disable-next-line no-empty-pattern
  world: async ({}, use) => {
    await use({
      email: `bdd-${unique()}@example.com`,
      password: `Bdd-${unique()}-pass`,
      newPassword: `Bdd-${unique()}-new`,
    });
  },
});

export const { Given, When, Then } = createBdd(test);
