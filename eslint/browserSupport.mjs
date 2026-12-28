// @ts-check
import esX from "eslint-plugin-es-x";
import { browserApi } from "./browserApi.mjs";

/** Names only these built-ins have: refused on a value of unknown type too. */
const UNMISTAKABLE =
  /-(toreversed|tosorted|tospliced|isdisjointfrom|issubsetof|issupersetof|symmetricdifference)$/;

const LEFT_OUT = [
  // newer than ES2022, but every supported browser has it
  "es-x/no-array-prototype-findlast-findlastindex",
  // a static method: browser-support/api reports it
  "es-x/no-regexp-escape",
];

/**
 * The methods of built-ins and the regular expression syntax newer than
 * ES2022, which the supported browsers have as a whole. By year, since
 * these rules know no browsers.
 */
const newerThanEs2022 = Object.fromEntries(
  Object.keys(esX.configs["flat/restrict-to-es2022"].rules ?? {})
    .filter((rule) => /-prototype-|-regexp-/.test(rule))
    .filter((rule) => !LEFT_OUT.includes(rule))
    .map((rule) => [
      rule,
      UNMISTAKABLE.test(rule) ? ["error", { aggressive: true }] : "error",
    ]),
);

/**
 * The rule for the expressions in Vue templates too, which ESLint itself
 * does not visit.
 *
 * @param {any} rule
 */
const withTemplates = (rule) => ({
  ...rule,
  create(/** @type {any} */ context) {
    const visitor = rule.create(context);
    const services = context.sourceCode.parserServices;
    return services?.defineTemplateBodyVisitor
      ? services.defineTemplateBodyVisitor(visitor, visitor)
      : visitor;
  },
});

const esXWithTemplates = {
  rules: Object.fromEntries(
    Object.entries(esX.rules).map(([name, rule]) => [
      name,
      withTemplates(rule),
    ]),
  ),
};

/**
 * Lint of the code that runs in the browser (#675): no API, no built-in
 * and no regular expression syntax that one of `browsers` lacks. The build
 * lowers other new syntax itself, but it adds no polyfills and leaves
 * regular expressions as they are.
 *
 * @param {readonly string[]} browsers
 * @returns {any}
 */
export const browserSupport = (browsers) => ({
  // Without the parser's list of built-ins, which vue-eslint-parser leaves
  // out of a template's references.
  languageOptions: { parserOptions: { lib: [] } },
  plugins: {
    "browser-support": { rules: { api: browserApi } },
    "es-x": esXWithTemplates,
  },
  rules: {
    "browser-support/api": ["error", browsers],
    ...newerThanEs2022,
    // Safari has it since 16.4, just the oldest supported one: kept out on
    // purpose, since in an older one the whole file fails to parse.
    "es-x/no-regexp-lookbehind-assertions": "error",
  },
});
