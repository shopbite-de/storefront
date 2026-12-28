/**
 * The oldest browsers the storefront runs in, in the form of Vite's
 * `build.target`: what ESLint checks the code of the browser against
 * (eslint/browserSupport.mjs).
 *
 * The build does not read this list: it is Vite's default target, and a
 * target set by the layer would be joined with a shop's own. Instead
 * test/unit/browserSupport.spec.ts compares it with the target the build
 * resolves. When a Vite update moves the default, that test fails: change
 * the list on purpose, and look at the lists in eslint/browserSupport.mjs.
 *
 * The target also decides more than syntax: from Safari 16.4 on, Nuxt lets
 * the page chunks import the entry through an import map, which older
 * versions do not have.
 */
export const SUPPORTED_BROWSERS = [
  "chrome111",
  "edge111",
  "firefox114",
  "safari16.4",
  "ios16.4",
];
