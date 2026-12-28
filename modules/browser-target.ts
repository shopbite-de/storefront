import type { Nuxt } from "nuxt/schema";
import { SUPPORTED_BROWSERS } from "../browserSupport";

/**
 * Builds the browser's bundle for the browsers of browserSupport.ts, the
 * list the lint checks against. Not in nuxt.config.ts: the layer's array
 * would be joined with the one of a shop that sets its own target. The
 * server bundle keeps Vite's default.
 */
export default function browserTarget(_options: unknown, nuxt: Nuxt) {
  const { vite } = nuxt.options;
  if (vite.build?.target || vite.$client?.build?.target) return;

  vite.$client = {
    ...vite.$client,
    build: { ...vite.$client?.build, target: [...SUPPORTED_BROWSERS] },
  };
}
