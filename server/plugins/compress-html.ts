import { ServerResponse } from "node:http";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";
import type { H3Event } from "h3";

/**
 * Compresses the HTML pages the server renders (#603): Nitro's
 * `compressPublicAssets` covers only files, and a proxy in front may not
 * compress either (one that does leaves an encoded answer alone).
 *
 * In `beforeResponse`, so after Nitro's cache: a cached page is stored as
 * it was rendered and compressed for each client. The page's HTML is final
 * here; change it in `render:html` or `render:response`.
 *
 * Error pages stay uncompressed: Nuxt renders them through a request to
 * itself, whose body it reads as text, and sends them past this hook.
 */

/** Below this (one network packet) compressing gains nothing. */
const MIN_BYTES = 1400;
/**
 * Not Brotli's default of 11, made for files: 223 KB of menu take 160 ms
 * with it and 3 ms with 5, for 18 and 21 KB (gzip: 3 ms, 27 KB).
 */
const BROTLI_QUALITY = 5;

const brotliAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

type Encoding = "br" | "gzip";

// zlib works in its thread pool, the event loop stays free
const compress = (html: Buffer, encoding: Encoding): Promise<Buffer> =>
  encoding === "br"
    ? brotliAsync(html, {
        params: {
          [constants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY,
          [constants.BROTLI_PARAM_SIZE_HINT]: html.length,
        },
      })
    : gzipAsync(html);

/** The encoding `Accept-Encoding` prefers, Brotli at equal weight. */
function preferredEncoding(accepts: string): Encoding | undefined {
  const weights = new Map(
    accepts
      .toLowerCase()
      .split(",")
      .map((entry) => {
        const [name, ...parameters] = entry.split(";").map((s) => s.trim());
        const q = parameters.find((parameter) => parameter.startsWith("q="));
        return [name!, q ? Number(q.slice(2)) || 0 : 1] as const;
      }),
  );
  const weightOf = (name: Encoding) =>
    weights.get(name) ?? weights.get("*") ?? 0;
  if (!weightOf("br") && !weightOf("gzip")) return undefined;
  return weightOf("br") >= weightOf("gzip") ? "br" : "gzip";
}

/**
 * BREACH: the size of a compressed page tells whether a text in its address
 * (which the page repeats) also stands elsewhere in it. Another site can
 * open a page with the visitor's session (a navigation sends the
 * SameSite=Lax cookie) and an address of its choice, over and over, so a
 * page with a customer's data (`app/plugins/page-holds-customer.server.ts`)
 * is only compressed when `Sec-Fetch-Site` says that no other site opened
 * it. Without the header (an old browser, plain http) nobody knows.
 *
 * Without the flag the page was not rendered for this request (Nitro's
 * cache, which can keep a page per cookie): a visitor with a cookie may
 * get a customer's data then.
 */
const mayLeak = ({ context, node: { req } }: H3Event) =>
  (context.shopbitePageHoldsCustomer ?? Boolean(req.headers.cookie)) &&
  !["same-origin", "none"].includes(String(req.headers["sec-fetch-site"]));

function varyByEncoding(res: ServerResponse) {
  const vary = [res.getHeader("vary") ?? []].flat().join(", ");
  if (/(^|,)\s*(\*|accept-encoding)\s*(,|$)/i.test(vary)) return;
  // eslint-disable-next-line shopbite/no-literal-text -- a header name
  res.setHeader("vary", [vary, "Accept-Encoding"].filter(Boolean).join(", "));
}

export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook("beforeResponse", async (event, response) => {
    const { req, res } = event.node;
    // a request inside the server (Nitro's localFetch) has no network
    // answer; its caller reads the body as text
    if (!(res instanceof ServerResponse) || res.headersSent) return;

    const { body } = response;
    if (typeof body !== "string" && !(body instanceof Uint8Array)) return;
    // h3 sends a text without a type as HTML
    const type = String(
      res.getHeader("content-type") ??
        (typeof body === "string" ? "text/html" : ""),
    );
    if (!/^text\/html\b/i.test(type) || res.hasHeader("content-encoding")) {
      return;
    }
    const html = Buffer.from(body as string);
    if (html.length < MIN_BYTES) return;

    varyByEncoding(res);
    const encoding = preferredEncoding(
      String(req.headers["accept-encoding"] ?? ""),
    );
    if (!encoding || mayLeak(event)) return;

    if (event.method === "HEAD") {
      // the headers of GET but the length, which only compressing would tell
      res.removeHeader("content-length");
    } else {
      const compressed = await compress(html, encoding);
      response.body = compressed;
      res.setHeader("content-length", compressed.length);
    }
    res.setHeader("content-type", type);
    res.setHeader("content-encoding", encoding);
    const etag = res.getHeader("etag");
    if (typeof etag === "string" && etag.startsWith('"')) {
      res.setHeader("etag", `W/${etag}`);
    }
  });
});
