import { once } from "node:events";
import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
} from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import {
  createApp,
  eventHandler,
  setCookie,
  setResponseHeaders,
  setResponseStatus,
  toNodeListener,
  type EventHandler,
  type H3Event,
} from "h3";
import { fetchNodeRequestHandler } from "node-mock-http";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const HTML = `<html><body>${"<p>Pizza Margherita 7,00 €</p>".repeat(200)}</body></html>`;
const SIZE = Buffer.byteLength(HTML);

type BeforeResponse = (
  event: H3Event,
  response: { body?: unknown },
) => Promise<void>;
let beforeResponse: BeforeResponse;

beforeAll(async () => {
  vi.stubGlobal("defineNitroPlugin", (plugin: unknown) => plugin);
  const plugin = (await import("../../server/plugins/compress-html"))
    .default as unknown as (app: unknown) => void;
  plugin({
    hooks: {
      hook: (name: string, hook: BeforeResponse) => {
        if (name === "beforeResponse") beforeResponse = hook;
      },
    },
  });
  vi.unstubAllGlobals();
});

const closing: (() => void)[] = [];
afterEach(() => closing.splice(0).forEach((close) => close()));

/** Nitro's request handling around one route: the real h3 with the hook. */
const listener = (handler: EventHandler) =>
  toNodeListener(
    createApp({ onBeforeResponse: beforeResponse }).use(eventHandler(handler)),
  );

/** One raw answer over the network: nothing is decompressed on the way. */
async function ask(
  handler: EventHandler,
  headers: Record<string, string> = {},
  method = "GET",
): Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }> {
  const server = createServer(listener(handler)).listen(0, "127.0.0.1");
  closing.push(() => server.close());
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  return new Promise((resolve, reject) => {
    httpRequest({ port, host: "127.0.0.1", method, headers }, (answer) => {
      const chunks: Buffer[] = [];
      answer.on("data", (chunk: Buffer) => chunks.push(chunk));
      answer.on("end", () =>
        resolve({
          status: answer.statusCode!,
          headers: answer.headers,
          body: Buffer.concat(chunks),
        }),
      );
      answer.on("error", reject);
    })
      .on("error", reject)
      .end();
  });
}

/** A handler that answers `body` as HTML with `headers`. */
const page =
  (headers: Record<string, string> = {}, body: unknown = HTML): EventHandler =>
  (event) => {
    setResponseHeaders(event, {
      "content-type": "text/html;charset=utf-8",
      ...headers,
    });
    return body;
  };

const BROWSER = { "accept-encoding": "gzip, deflate, br, zstd" };

describe("compressed pages", () => {
  it("sends brotli to a browser", async () => {
    const answer = await ask(page(), BROWSER);

    expect(answer.headers["content-encoding"]).toBe("br");
    expect(answer.headers.vary).toBe("Accept-Encoding");
    expect(answer.headers["content-type"]).toBe("text/html;charset=utf-8");
    expect(answer.headers["content-length"]).toBe(String(answer.body.length));
    expect(answer.body.length).toBeLessThan(SIZE / 5);
    expect(brotliDecompressSync(answer.body).toString()).toBe(HTML);
  });

  it("sends gzip to a client that knows no brotli", async () => {
    const answer = await ask(page(), { "accept-encoding": "gzip" });

    expect(answer.headers["content-encoding"]).toBe("gzip");
    expect(gunzipSync(answer.body).toString()).toBe(HTML);
  });

  it.each([
    ["br;q=0, gzip", "gzip"],
    ["GZIP;Q=0.8", "gzip"],
    ["br;q=0.2, gzip;q=0.9", "gzip"],
    ["gzip;q=0.5, br;q=0.5", "br"],
    ["*", "br"],
    ["br;q=0, *;q=0.1", "gzip"],
    ["br;q=0, gzip;q=0", undefined],
    ["*;q=0", undefined],
    ["br;q=nonsense", undefined],
    ["identity", undefined],
    ["deflate, zstd", undefined],
    ["", undefined],
  ])("answers Accept-Encoding %j with %s", async (accepts, encoding) => {
    const answer = await ask(page(), { "accept-encoding": accepts });

    expect(answer.headers["content-encoding"]).toBe(encoding);
    // also uncompressed: a cache must not hand it to the next client blindly
    expect(answer.headers.vary).toBe("Accept-Encoding");
    if (!encoding) expect(answer.body.toString()).toBe(HTML);
  });

  it("sends the page as before without Accept-Encoding", async () => {
    const answer = await ask(page());

    expect(answer.headers).not.toHaveProperty("content-encoding");
    expect(answer.headers["content-length"]).toBe(String(SIZE));
    expect(answer.body.toString()).toBe(HTML);
  });

  it("compresses HTML bytes and a text without a type, which h3 sends as HTML", async () => {
    const bytes = await ask(page({}, Buffer.from(HTML)), BROWSER);
    expect(brotliDecompressSync(bytes.body).toString()).toBe(HTML);

    const text = await ask(() => HTML, BROWSER);
    expect(text.headers["content-type"]).toBe("text/html");
    expect(brotliDecompressSync(text.body).toString()).toBe(HTML);
  });

  it("keeps status, cookies and the other headers", async () => {
    const answer = await ask((event) => {
      setResponseStatus(event, 503);
      setCookie(event, "a", "1");
      setCookie(event, "b", "2");
      return page({
        "cache-control": "private, no-store",
        "x-frame-options": "DENY",
      })(event);
    }, BROWSER);

    expect(answer.status).toBe(503);
    expect(answer.headers["content-encoding"]).toBe("br");
    expect(answer.headers["set-cookie"]).toEqual([
      "a=1; Path=/",
      "b=2; Path=/",
    ]);
    expect(answer.headers["cache-control"]).toBe("private, no-store");
    expect(answer.headers["x-frame-options"]).toBe("DENY");
  });

  it.each([
    ["Accept", "Accept, Accept-Encoding"],
    ["accept-encoding, Accept", "accept-encoding, Accept"],
    ["*", "*"],
  ])("merges Vary %j", async (vary, merged) => {
    const answer = await ask(page({ vary }), BROWSER);

    expect(answer.headers.vary).toBe(merged);
  });

  it("drops the length and weakens the ETag of the uncompressed page", async () => {
    const answer = await ask(
      page({ etag: '"abc"', "content-length": String(SIZE) }),
      BROWSER,
    );
    expect(answer.headers.etag).toBe('W/"abc"');
    expect(answer.headers["content-length"]).toBe(String(answer.body.length));

    const weak = await ask(page({ etag: 'W/"abc"' }), BROWSER);
    expect(weak.headers.etag).toBe('W/"abc"');
  });

  it("answers HEAD with the headers of GET and no length of another body", async () => {
    const answer = await ask(
      page({ "content-length": String(SIZE) }),
      BROWSER,
      "HEAD",
    );

    expect(answer.status).toBe(200);
    expect(answer.headers["content-encoding"]).toBe("br");
    expect(answer.headers.vary).toBe("Accept-Encoding");
    expect(answer.headers).not.toHaveProperty("content-length");
    expect(answer.body).toHaveLength(0);
  });
});

describe("answers left alone", () => {
  const untouched = async (handler: EventHandler) => {
    const answer = await ask(handler, BROWSER);
    expect(answer.headers).not.toHaveProperty("vary");
    return answer;
  };

  it("a page that is compressed already", async () => {
    const answer = await untouched(
      page({ "content-encoding": "gzip" }, Buffer.from("x".repeat(5000))),
    );
    expect(answer.headers["content-encoding"]).toBe("gzip");
    expect(answer.body.toString()).toBe("x".repeat(5000));
  });

  it("small HTML, such as the body of a redirect", async () => {
    const answer = await untouched((event) => {
      setResponseStatus(event, 301);
      return page({ location: "/Speisekarte/" }, "<html>moved</html>")(event);
    });
    expect(answer.status).toBe(301);
    expect(answer.headers.location).toBe("/Speisekarte/");
    expect(answer.headers).not.toHaveProperty("content-encoding");
  });

  it.each([204, 304])("an answer without content (%i)", async (status) => {
    const answer = await untouched((event) => {
      setResponseStatus(event, status);
      return page({ etag: '"abc"' }, "")(event);
    });
    expect(answer.status).toBe(status);
    expect(answer.headers.etag).toBe('"abc"');
    expect(answer.headers).not.toHaveProperty("content-encoding");
  });

  it("JSON and streams", async () => {
    const json = await untouched(() => ({ dishes: HTML }));
    expect(json.headers).not.toHaveProperty("content-encoding");

    const stream = await untouched(
      page({}, Readable.from([Buffer.from(HTML)])),
    );
    expect(stream.headers).not.toHaveProperty("content-encoding");
    expect(stream.body.toString()).toBe(HTML);
  });

  it("requests inside the server, whose caller reads the body as text", async () => {
    // Nitro's localFetch: the error page is rendered through one
    const answer = await fetchNodeRequestHandler(
      listener(page()) as never,
      "/__nuxt_error",
      { headers: BROWSER },
    );

    expect(answer.headers.get("content-encoding")).toBeNull();
    expect(await answer.text()).toBe(HTML);
  });
});

// BREACH: a page repeats its own address, so its compressed size tells
// whether a guess in the address also stands elsewhere in the page
describe("a page with a customer's data", () => {
  const customerPage: EventHandler = (event) => {
    event.context.shopbitePageHoldsCustomer = true;
    return page()(event);
  };
  const encodingFrom = async (handler: EventHandler, site?: string) => {
    const answer = await ask(handler, {
      ...BROWSER,
      ...(site ? { "sec-fetch-site": site } : {}),
    });
    return answer.headers["content-encoding"];
  };

  it.each(["same-origin", "none"])(
    "is compressed for the shop's own links and the visitor's address bar (%s)",
    async (site) => {
      expect(await encodingFrom(customerPage, site)).toBe("br");
    },
  );

  it.each(["cross-site", "same-site", undefined])(
    "is not compressed when another site may have opened it (%s)",
    async (site) => {
      expect(await encodingFrom(customerPage, site)).toBeUndefined();
    },
  );

  // the plugin that sets the flag did not run: a page from Nitro's cache
  // (`varies: ["cookie"]` stores one per visitor), a page without rendering
  describe("when nobody said whether it holds any", () => {
    const answerTo = (headers: Record<string, string>) =>
      ask(page(), { ...BROWSER, "sec-fetch-site": "cross-site", ...headers });

    it("counts as holding it for a request with a cookie", async () => {
      const answer = await answerTo({ cookie: "shopbite-session=v1.a.b.c" });

      expect(answer.headers).not.toHaveProperty("content-encoding");
      expect(answer.body.toString()).toBe(HTML);
    });

    it("is compressed for a request without a cookie", async () => {
      const answer = await answerTo({});

      expect(answer.headers["content-encoding"]).toBe("br");
    });
  });

  it("a page known to hold none is compressed, also with a cookie", async () => {
    const answer = await ask(
      (event) => {
        event.context.shopbitePageHoldsCustomer = false;
        return page()(event);
      },
      {
        ...BROWSER,
        "sec-fetch-site": "cross-site",
        cookie: "shopbite-session=v1.a.b.c",
      },
    );

    expect(answer.headers["content-encoding"]).toBe("br");
  });
});
