// A page the shop caches for everybody (routeRules `swr`) holds nothing of
// the guest whose visit filled the cache: no table this device keeps (#714).
// Needs a German build of test/layer:
//   pnpm nuxt build test/layer && node --test test/layer/cached-page.test.mjs
// Starts it on PORT (default 3008) with the memory backend.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createSealer } from "../../server/session/seal.ts";

const port = process.env.PORT || "3008";
const origin = `http://localhost:${port}`;
const output = fileURLToPath(new URL(".output", import.meta.url));
const password = "layer-check-session-password-0123456789";
const BAR = "Ihr Tisch";

/** What the browser sends once the guest has asked for a table. */
function keptTable() {
  const code = "c".repeat(43);
  const id = createHash("sha256").update(code).digest("base64url").slice(0, 16);
  const visit = new Date(Date.now() + 86_400_000);
  const value = createSealer({
    passwords: [password],
    name: "shopbite-table",
  }).seal([
    code,
    Math.floor(visit.getTime() / 1000) + 7_200,
    "confirmed",
    visit.toISOString().slice(0, 10),
    visit.toISOString(),
    Date.now(),
  ]);
  return `shopbite-table-${id}=${value}`;
}
const page = async (path, cookie) => {
  const answer = await fetch(`${origin}${path}`, {
    headers: { accept: "text/html", ...(cookie && { cookie }) },
  });
  return { headers: answer.headers, html: await answer.text() };
};

let server;
before(async () => {
  server = spawn(process.execPath, [`${output}/server/index.mjs`], {
    stdio: "ignore",
    env: {
      ...process.env,
      PORT: port,
      NUXT_SHOP_BITE_BACKEND: "memory",
      NUXT_SHOP_BITE_FEATURE_RESERVATIONS: "true",
      // without it no page is cached
      NUXT_SECURITY_HEADERS_HTML_CACHE_CONTROL: " ",
      NUXT_VISITOR_SESSION_PASSWORD: password,
      NUXT_PUBLIC_STORE_URL: origin,
    },
  });
  for (let i = 0; i < 300; i++) {
    if (await fetch(`${origin}/robots.txt`).catch(() => null)) return;
    await sleep(100);
  }
  assert.fail("the server did not start");
});
after(() => server?.kill());

test("the guest's table is on a page rendered for the guest", async () => {
  const { html } = await page("/", keptTable());
  assert.ok(html.includes(BAR));
  assert.ok(html.includes("kept-reservations"));
});

test("a cached page holds no guest's table, whoever filled the cache", async () => {
  const first = await page("/impressum", keptTable());
  assert.match(first.headers.get("cache-control"), /s-maxage=60/);
  const stranger = await page("/impressum");
  // it is the same page from the cache
  assert.equal(stranger.headers.get("etag"), first.headers.get("etag"));
  for (const { html } of [first, stranger]) {
    assert.ok(html.includes("<h1"));
    assert.ok(!html.includes(BAR));
    assert.ok(!html.includes("kept-reservations"));
  }
});

test("a page that renders in the browser has it for the guest only", async () => {
  const { html } = await page("/merkliste", keptTable());
  assert.match(html, /<meta name="shopbite-kept" content="\[\{&#34;id/);
  assert.ok(!html.includes("c".repeat(43)));
  assert.ok(!(await page("/merkliste")).html.includes("shopbite-kept"));
});
