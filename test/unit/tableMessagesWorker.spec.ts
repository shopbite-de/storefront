import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadMessages } from "../../i18n/messages";
import { resolveShopLocale } from "../../i18n/shopLocale";
import {
  importTableMessages,
  tableMessagesScript,
} from "../../modules/support/tableMessagesWorker";

/** The script of messages in the shop's service worker (#748). */
const root = fileURLToPath(new URL("../..", import.meta.url));
const shop = (locale: string) => ({
  language: locale === "de" ? "de-DE" : "en-GB",
  pagePaths: resolveShopLocale({ locale }, {}).pagePaths,
  words: [loadMessages([root], locale)],
});

type Hook = (nitro: {
  options: { output: { publicDir: string }; runtimeConfig: object };
}) => void;
/** As `nuxt.config.ts` has it: nothing is offered. */
const config = () => ({ shopBite: { hasMessagesWorker: false } });
function build(options: object = {}) {
  const hooks = new Map<string, Hook | (() => void)>();
  const nuxt = {
    options: {
      dev: false,
      pwa: { registerType: "autoUpdate" },
      routeRules: {},
      ...options,
    },
    hook: (name: string, run: Hook) => hooks.set(name, run),
  };
  importTableMessages(nuxt as never, shop("de"));
  return { hooks, rules: nuxt.options.routeRules as Record<string, unknown> };
}
const publicDir = () => mkdtempSync(join(tmpdir(), "worker-"));

describe("the script of messages", () => {
  it("has the words and paths of the shop's language alone", () => {
    const de = tableMessagesScript(shop("de"));
    expect(de.code).toContain("Ihr Tisch hat eine neue Zeit");
    expect(de.code).toContain("/konto/reservierung/:id()");
    expect(de.code).not.toContain("Your table");
    const en = tableMessagesScript(shop("en"));
    expect(en.code).toContain("Your table is confirmed");
    expect(en.code).toContain("/account/reservations/:id()");
    expect(en.name).not.toBe(de.name);
    expect(tableMessagesScript(shop("de"))).toEqual(de);
  });

  it("takes what a shop's own language lacks from its fallback", () => {
    const { code } = tableMessagesScript({
      ...shop("en"),
      words: [
        { worker: { confirmed: "Uw tafel is bevestigd" } },
        loadMessages([root], "en"),
      ],
    });
    expect(code).toContain("Uw tafel is bevestigd");
    expect(code).toContain("News about your table");
  });

  it("is imported by the worker, which stays as it was made", () => {
    const { hooks, rules } = build();
    (hooks.get("modules:done") as () => void)();
    const dir = publicDir();
    const runtimeConfig = config();
    const made = "precache([1, 2, 3]);";
    writeFileSync(join(dir, "sw.js"), made);
    (hooks.get("nitro:build:public-assets") as Hook)({
      options: { output: { publicDir: dir }, runtimeConfig },
    });
    // from now on the shop offers them
    expect(runtimeConfig).toEqual({ shopBite: { hasMessagesWorker: true } });
    const [script] = readdirSync(dir).filter((name) => name !== "sw.js");
    expect(script).toMatch(/^table-messages-[0-9a-f]{10}\.js$/);
    expect(readFileSync(join(dir, "sw.js"), "utf8")).toBe(
      `importScripts("./${script}");\n${made}`,
    );
    expect(rules[`/${script}`]).toEqual({
      headers: { "cache-control": "public, max-age=31536000, immutable" },
    });
  });

  it("leaves a shop alone whose worker is none of ours", () => {
    const { hooks } = build();
    (hooks.get("modules:done") as () => void)();
    const dir = publicDir();
    const runtimeConfig = config();
    (hooks.get("nitro:build:public-assets") as Hook)({
      options: { output: { publicDir: dir }, runtimeConfig },
    });
    expect(readdirSync(dir)).toEqual([]);
    expect(runtimeConfig).toEqual(config());
    for (const options of [
      { dev: true },
      { _prepare: true },
      { pwa: false },
      { pwa: { disable: true } },
      { pwa: { selfDestroying: true } },
    ]) {
      expect(build(options).hooks.size).toBe(0);
    }
  });
});
