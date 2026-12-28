/**
 * The oldest browsers the storefront runs in, in the form of Vite's
 * `build.target`. The one list for the build (modules/browser-target.ts)
 * and for the lint of the code that runs in the browser
 * (eslint/browserSupport.mjs), so both always mean the same browsers.
 *
 * Safari 16.4 is a hard limit, not only a syntax level: the page chunks
 * import the entry through an import map, which older versions do not have.
 * When you raise a version, look at the lists in eslint/browserSupport.mjs.
 */
export const SUPPORTED_BROWSERS = [
  "chrome111",
  "edge111",
  "firefox114",
  "safari16.4",
  "ios16.4",
];
