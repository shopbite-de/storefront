import {
  expect,
  type APIRequestContext,
  type APIResponse,
} from "@playwright/test";
import { Then, When } from "./fixtures";

const MENU = "/Speisekarte/";
const BROWSER = "gzip, deflate, br, zstd";

/** The page's answer (Playwright decompresses the body it reads). */
const answers = new WeakMap<object, APIResponse>();

const ask = (
  request: APIRequestContext,
  path: string,
  headers: Record<string, string>,
) => request.get(path, { headers: { accept: "text/html", ...headers } });

When(
  "a client that accepts {string} asks for the menu",
  async ({ request, world }, encoding: string) => {
    answers.set(
      world,
      await ask(request, MENU, { "accept-encoding": encoding }),
    );
  },
);

When(
  "a client that accepts {string} asks for a page that does not exist",
  async ({ request, world }, encoding: string) => {
    answers.set(
      world,
      await ask(request, "/gibt-es-nicht", { "accept-encoding": encoding }),
    );
  },
);

// with the cookies of the visitor's browser, as a top-level navigation
// from another site sends them (SameSite=Lax)
When(
  /^another site opens the (menu|wishlist) in my browser$/,
  async ({ page, world }, name: string) => {
    answers.set(
      world,
      await ask(page.request, name === "menu" ? MENU : "/merkliste", {
        "accept-encoding": BROWSER,
        "sec-fetch-site": "cross-site",
      }),
    );
  },
);

When("I follow a link of the shop to the menu", async ({ page, world }) => {
  answers.set(
    world,
    await ask(page.request, MENU, {
      "accept-encoding": BROWSER,
      "sec-fetch-site": "same-origin",
    }),
  );
});

Then(
  "the page arrives compressed as {string}",
  async ({ world }, encoding: string) => {
    const answer = answers.get(world)!;
    expect(answer.status()).toBe(200);
    expect(answer.headers()["content-encoding"]).toBe(encoding);
    expect(answer.headers().vary).toMatch(/\baccept-encoding\b/i);
  },
);

Then("the page holds the time of my table", async ({ world }) => {
  expect(await answers.get(world)!.text()).toMatch(
    /<meta name="shopbite-kept" content="[^"]+T19:00:00/,
  );
});

Then("the page arrives uncompressed", async ({ world }) => {
  const answer = answers.get(world)!;
  expect(answer.status()).toBe(200);
  expect(answer.headers()).not.toHaveProperty("content-encoding");
});

Then("the page lists the dish {string}", async ({ world }, name: string) => {
  expect(await answers.get(world)!.text()).toContain(name);
});

Then("the client reads that the page does not exist", async ({ world }) => {
  const answer = answers.get(world)!;
  expect(answer.status()).toBe(404);
  expect(await answer.text()).toContain("Diese Seite gibt es nicht");
});
