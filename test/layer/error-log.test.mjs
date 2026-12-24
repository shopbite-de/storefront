// What the built example shop answers and logs for missing files, missing
// pages and server errors (#390). Needs a German build of test/layer:
//   pnpm nuxt build test/layer && node --test test/layer/error-log.test.mjs
// Starts it on PORT (default 3007) with the memory backend.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import { get } from "node:http";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const port = process.env.PORT || "3007";
const origin = `http://localhost:${port}`;
const output = fileURLToPath(new URL(".output", import.meta.url));
const HTML = { accept: "text/html,application/xhtml+xml" };

let server;
let log = "";

// not fetch(): it always sends `sec-fetch-mode: cors`, which Nuxt answers
// with JSON; a browser's script tag, a scanner or a page view does not
const request = (path, headers = {}) =>
  new Promise((resolve, reject) => {
    get(`${origin}${path}`, { headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () =>
        resolve({ status: res.statusCode, headers: res.headers, body }),
      );
    }).on("error", reject);
  });

async function waitFor(what, isTrue) {
  for (let i = 0; i < 300; i++) {
    if (await isTrue()) return;
    await sleep(100);
  }
  assert.fail(`${what} did not happen within 30 s, log:\n${log}`);
}

let marks = 0;
/**
 * What the server logs during `run`. The failing page is asked for last: the
 * log keeps its order, so once its line is here, every earlier one is too.
 */
async function logDuring(run) {
  const start = log.length;
  await run();
  const mark = `/kaputt?mark=${++marks}`;
  await request(mark, HTML);
  await waitFor("the marking error", () => log.includes(mark, start));
  const lineStart = log.lastIndexOf("\n", log.indexOf(mark, start)) + 1;
  return log.slice(start, lineStart);
}

before(async () => {
  server = spawn(process.execPath, [`${output}/server/index.mjs`], {
    env: {
      ...process.env,
      PORT: port,
      NUXT_SHOP_BITE_BACKEND: "memory",
      NUXT_VISITOR_SESSION_PASSWORD: "layer-check-session-password-0123456789",
      NUXT_PUBLIC_STORE_URL: origin,
    },
  });
  for (const stream of [server.stdout, server.stderr]) {
    stream.setEncoding("utf8").on("data", (chunk) => (log += chunk));
  }
  await waitFor("the start of the server", () =>
    request("/", HTML).then(
      ({ status }) => status === 200,
      () => false,
    ),
  );
});

after(() => server?.kill());

for (const [client, headers] of [
  ["with Accept: text/html", HTML],
  ["with Accept: */*", { accept: "*/*" }],
  ["without an Accept header", {}],
]) {
  test(`a missing file under /_nuxt/ is a plain 404 without a log line, ${client}`, async () => {
    const answers = [];
    const logged = await logDuring(async () => {
      for (const path of [
        "/_nuxt/missing.js",
        "/_nuxt/missing.js.map?v=1",
        "/_nuxt/deep/missing",
      ]) {
        answers.push(await request(path, headers));
      }
    });
    for (const { status, headers, body } of answers) {
      assert.equal(status, 404);
      assert.match(headers["content-type"], /^application\/json/);
      assert.ok(!body.includes("<"), `no page expected: ${body.slice(0, 200)}`);
      // the file may be there after the next deploy
      assert.equal(headers["cache-control"], "no-cache");
    }
    assert.equal(logged, "");
  });
}

test("a file under /_nuxt/ keeps its cache header and compression", async () => {
  const entry = readdirSync(`${output}/public/_nuxt`).find((name) =>
    name.endsWith(".js.br"),
  );
  assert.ok(entry, "the build has a compressed script");
  const { status, headers } = await request(
    `/_nuxt/${entry.replace(/\.br$/, "")}`,
    { ...HTML, "accept-encoding": "br" },
  );
  assert.equal(status, 200);
  assert.match(headers["cache-control"], /max-age=31536000.*immutable/);
  assert.equal(headers["content-encoding"], "br");
});

for (const [kind, path] of [
  ["a missing page", "/gibt-es-nicht"],
  ["a scanner's file", "/logs/error.log"],
  ["a long encoded path", `/${"%E2%82%AC%20%22".repeat(60)}.php`],
]) {
  test(`${kind} renders the 404 page without a log line`, async () => {
    let answer;
    const logged = await logDuring(async () => {
      answer = await request(path, HTML);
    });
    assert.equal(answer.status, 404);
    assert.match(answer.headers["content-type"], /^text\/html/);
    assert.match(answer.body, /<h1[^>]*>\s*Diese Seite/);
    assert.equal(logged, "");
  });
}

test("a server error renders the error page and logs its cause", async () => {
  const start = log.length;
  const { status, headers, body } = await request("/kaputt", HTML);
  assert.equal(status, 500);
  assert.match(headers["content-type"], /^text\/html/);
  assert.match(body, /<h1/);
  await waitFor("the cause in the log", () =>
    log.includes("The oven is cold", start),
  );
  assert.match(log.slice(start), /\[request error\].*\/kaputt/);
  assert.match(log.slice(start), /The page is broken/);
});

test("a server error a page raises itself is logged with its message", async () => {
  let answer;
  const logged = await logDuring(async () => {
    answer = await request("/kaputt?handled", HTML);
  });
  assert.equal(answer.status, 503);
  assert.match(answer.headers["content-type"], /^text\/html/);
  assert.match(logged, /statusCode: 503/);
  assert.match(logged, /message: 'The oven is being cleaned'/);
});
