import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defu } from "defu";
import { buildSync } from "esbuild";
import type { Nuxt } from "nuxt/schema";
import type { Messages } from "../../i18n/messages";
import type { PathTable } from "../../i18n/shopLocale";
import { SUPPORTED_BROWSERS } from "../../browserSupport";

const ENTRY = fileURLToPath(
  new URL("../../worker/tableMessages/index.ts", import.meta.url),
);
export interface WorkerShop {
  language: string;
  pagePaths: PathTable;
  /** Of the shop's locale, then of its fallback. */
  words: readonly Messages[];
}

/** The script (`worker/tableMessages`) with the shop's words and paths. */
export function tableMessagesScript({
  language,
  pagePaths,
  words,
}: WorkerShop): { name: string; code: string } {
  const { worker } = defu({}, ...words) as { worker: Messages };
  const { outputFiles } = buildSync({
    entryPoints: [ENTRY],
    bundle: true,
    write: false,
    minify: true,
    format: "iife",
    target: SUPPORTED_BROWSERS,
    define: {
      __SHOPBITE_SHOP__: JSON.stringify({
        language,
        words: worker,
        paths: {
          link: pagePaths.reservierung,
          account: pagePaths["konto-reservierung-id"],
        },
      }),
    },
  });
  const code = outputFiles[0]!.text;
  const hash = createHash("sha256").update(code).digest("hex").slice(0, 10);
  return { name: `table-messages-${hash}.js`, code };
}

/**
 * Has the service worker of `@vite-pwa/nuxt` import the messages to guests
 * (#748): one line before what that module has generated, which has no option
 * for it; what the worker caches and when it updates stays as it is. The
 * script's name has the content's hash, because browsers take imported scripts
 * from their HTTP cache. Not in `nuxt dev`, whose worker is a module and
 * imports no scripts. Only a shop whose worker has it offers messages
 * (`shopBite.hasMessagesWorker` of the runtime config).
 */
export function importTableMessages(nuxt: Nuxt, shop: WorkerShop): void {
  const { pwa } = nuxt.options as unknown as {
    pwa?: false | { disable?: boolean; selfDestroying?: boolean };
  };
  if (nuxt.options.dev || nuxt.options._prepare || !pwa) return;
  if (pwa.disable || pwa.selfDestroying) return;
  const { name, code } = tableMessagesScript(shop);
  (nuxt.options.routeRules ??= {})[`/${name}`] = {
    headers: { "cache-control": "public, max-age=31536000, immutable" },
  };
  // behind the hook of `@vite-pwa/nuxt` that writes the worker, whose list of
  // files is complete then
  nuxt.hook("modules:done", () => {
    nuxt.hook("nitro:build:public-assets", ({ options }) => {
      const { output, runtimeConfig } = options;
      const { publicDir } = output;
      const worker = join(publicDir, "sw.js");
      // another file name: that worker is the shop's own, and so is what it
      // does with messages
      if (!existsSync(worker)) return;
      const generated = readFileSync(worker, "utf8");
      writeFileSync(join(publicDir, name), code);
      writeFileSync(worker, `importScripts("./${name}");\n${generated}`);
      const { shopBite } = runtimeConfig as {
        shopBite?: { hasMessagesWorker?: boolean };
      };
      if (shopBite) shopBite.hasMessagesWorker = true;
    });
  });
}
