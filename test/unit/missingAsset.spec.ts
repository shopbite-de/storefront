import { createServer, get, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import * as h3 from "h3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The built server is checked in test/layer/error-log.test.mjs; here the
// paths the handler leaves to Nuxt, and a shop under a base URL.
describe("missingAsset", () => {
  let server: Server | undefined;

  beforeEach(() => {
    vi.resetModules();
    for (const name of [
      "getRequestURL",
      "send",
      "setResponseHeaders",
      "setResponseStatus",
    ] as const) {
      vi.stubGlobal(name, h3[name]);
    }
    vi.stubGlobal("defineNitroErrorHandler", (handler: unknown) => handler);
  });

  afterEach(() => {
    server?.close();
    vi.unstubAllGlobals();
  });

  /** The answer to `path` when serving it fails with `statusCode`. */
  async function answer(path: string, statusCode = 404, baseURL = "/") {
    vi.stubGlobal("useRuntimeConfig", () => ({
      app: { baseURL, buildAssetsDir: "/_nuxt/" },
    }));
    const { default: missingAsset } =
      await import("../../server/errors/missingAsset");
    const app = h3.createApp({
      onError: async (error, event) => {
        await missingAsset(error, event, {
          defaultHandler: () => ({
            status: error.statusCode,
            statusText: "",
            headers: { "content-type": "application/json" },
            body: { plain: true },
          }),
        });
        if (!event.handled) await h3.send(event, "next handler");
      },
    });
    // as Nitro mounts its static files
    app.use(
      baseURL,
      h3.eventHandler(() => {
        throw h3.createError({ statusCode });
      }),
    );
    server = createServer(h3.toNodeListener(app));
    await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;
    return new Promise<{ status?: number; body: string }>((done, fail) => {
      get({ host: "127.0.0.1", port, path }, (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => done({ status: res.statusCode, body }));
      }).on("error", fail);
    });
  }

  it("answers a missing file under /_nuxt/ itself", async () => {
    const { status, body } = await answer("/_nuxt/missing.js?v=1");
    expect(status).toBe(404);
    expect(JSON.parse(body)).toEqual({ plain: true });
  });

  it("does so in a shop under a base URL", async () => {
    const { status, body } = await answer(
      "/shop/_nuxt/missing.js",
      404,
      "/shop/",
    );
    expect(status).toBe(404);
    expect(JSON.parse(body)).toEqual({ plain: true });
  });

  it("leaves other missing paths to the error page", async () => {
    expect((await answer("/_nuxtfoo/x.js")).body).toBe("next handler");
    server?.close();
    expect((await answer("/logs/error.log")).body).toBe("next handler");
  });

  it("leaves a server error under /_nuxt/ to the next handler", async () => {
    expect((await answer("/_nuxt/entry.js", 500)).body).toBe("next handler");
  });
});
