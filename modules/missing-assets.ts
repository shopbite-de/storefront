import { fileURLToPath } from "node:url";
import type { Nuxt } from "nuxt/schema";

const handler = fileURLToPath(
  new URL("../server/errors/missingAsset.ts", import.meta.url),
);

/**
 * Puts `server/errors/missingAsset.ts` before the other error handlers, also
 * in shops extending the layer. Not as `nitro.errorHandler` in
 * nuxt.config.ts: Nuxt adds its own handler, which renders the error page,
 * only when none is set. In `nitro:init` the list is complete, a handler of
 * the shop included.
 */
export default function missingAssets(_options: unknown, nuxt: Nuxt) {
  nuxt.hook("nitro:init", (nitro) => {
    nitro.options.errorHandler = [
      handler,
      ...[nitro.options.errorHandler ?? []].flat(),
    ];
  });
}
