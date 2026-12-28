// @ts-check
import data from "@mdn/browser-compat-data" with { type: "json" };

/**
 * Lint rule `browser-support/api` (#675): a browser API or a built-in that
 * one of the browsers in the option lacks, by MDN's compatibility data.
 * It knows globals (`Temporal`, `requestIdleCallback`), their static
 * members (`URL.canParse`) and the members of the global objects
 * (`navigator.share`). Methods of any other value need its type:
 * see eslint/browserSupport.mjs.
 *
 * What checks for the API itself is not reported: `typeof` and an optional
 * chain (`URL.canParse?.(url)`). Behind any other guard, disable the rule
 * for the line and give the reason.
 */

/** Vite's names of the browsers in MDN's data. */
const ENGINES = /** @type {Record<string, string>} */ ({
  chrome: "chrome",
  edge: "edge",
  firefox: "firefox",
  ios: "safari_ios",
  safari: "safari",
});

const GLOBAL_OBJECTS = new Set(["window", "globalThis", "self"]);

/** @param {string} browser "safari16.4" */
function parseBrowser(browser) {
  const [, name = "", version = ""] = /^([a-z]+)([\d.]+)$/.exec(browser) ?? [];
  const engine = ENGINES[name];
  if (!engine) throw new Error(`Unknown browser "${browser}"`);
  return { browser, engine, version };
}

/** @param {string} a @param {string} b */
function isUpTo(a, b) {
  const [left, right] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i++) {
    const difference = (left?.[i] ?? 0) - (right?.[i] ?? 0);
    if (difference) return difference < 0;
  }
  return true;
}

/** @param {any} support @param {string} version */
const isIn = (support, version) =>
  [support].flat().some(
    (entry) =>
      // under another name or behind a flag is not there
      !entry.flags &&
      !entry.prefix &&
      !entry.alternative_name &&
      /^≤?\d/.test(String(entry.version_added)) &&
      isUpTo(String(entry.version_added).replace("≤", ""), version) &&
      !(
        /^\d/.test(String(entry.version_removed)) &&
        isUpTo(String(entry.version_removed), version)
      ),
  );

const { api, javascript } = /** @type {any} */ (data);
const { builtins } = javascript;

/** @param {any} table @param {string} key */
const own = (table, key) =>
  table && Object.hasOwn(table, key) ? table[key] : undefined;

/** @param {string} name */
const globalEntry = (name) =>
  own(builtins, name) ?? own(api, name) ?? own(api.Window, name);

/** `URL.canParse`, `Intl.DurationFormat`, `navigator.share`. @param {string} name @param {string} member */
function memberEntry(name, member) {
  // navigator: Navigator, document: Document, crypto: Crypto
  const type = name.charAt(0).toUpperCase() + name.slice(1);
  return (
    own(own(builtins, name), member) ??
    own(own(api, name), `${member}_static`) ??
    (type === name ? undefined : own(own(api, type), member))
  );
}

/** The name a member expression reads, `a.b` and `a["b"]`. @param {any} node */
function memberName(node) {
  if (!node.computed) return node.property.name;
  return node.property.type === "Literal" ? String(node.property.value) : null;
}

/** @param {any} node */
const memberOf = (node) =>
  node.parent?.type === "MemberExpression" && node.parent.object === node
    ? node.parent
    : null;

/** Checks for the API instead of relying on it. @param {any} node */
function isCheck(node) {
  const { parent } = node;
  if (parent?.type === "UnaryExpression") return parent.operator === "typeof";
  if (parent?.type === "TSTypeQuery") return true;
  return (
    node.type === "MemberExpression" &&
    parent?.optional === true &&
    (parent.callee === node || parent.object === node)
  );
}

/** @type {any} */
export const browserApi = {
  meta: {
    type: "problem",
    docs: { description: "Only APIs that every supported browser has" },
    schema: [{ type: "array", items: { type: "string" } }],
    messages: {
      missing:
        '"{{name}}" is missing in {{browsers}}, which the storefront supports (browserSupport.ts). Use something else, or guard it and disable this rule for the line with the reason.',
    },
  },
  create(/** @type {any} */ context) {
    const browsers = context.options[0].map(parseBrowser);

    /** @param {any} node @param {string} name @param {any} entry */
    function check(node, name, entry) {
      const support = entry?.__compat?.support;
      if (!support || isCheck(node)) return false;
      const missing = browsers.filter(
        (/** @type {any} */ { engine, version }) =>
          support[engine] && !isIn(support[engine], version),
      );
      if (!missing.length) return false;
      context.report({
        node,
        messageId: "missing",
        data: {
          name,
          browsers: missing
            .map((/** @type {any} */ { browser }) => browser)
            .join(", "),
        },
      });
      return true;
    }

    /** @param {any} identifier a reference to a global */
    function checkGlobal(identifier) {
      let node = identifier;
      let name = node.name;
      while (GLOBAL_OBJECTS.has(name)) {
        node = memberOf(node);
        name = node && memberName(node);
        if (!name) return;
      }
      if (check(node, name, globalEntry(name))) return;
      const member = memberOf(node);
      const key = member && memberName(member);
      if (key) check(member, `${name}.${key}`, memberEntry(name, key));
    }

    return {
      "Program:exit"() {
        const { globalScope } = context.sourceCode.scopeManager;
        const references = [
          ...globalScope.through,
          ...globalScope.variables
            .filter((/** @type {any} */ { defs }) => !defs.length)
            .flatMap((/** @type {any} */ variable) => variable.references),
        ];
        for (const reference of new Set(references)) {
          // a type has no code
          if (reference.isValueReference !== false)
            checkGlobal(reference.identifier);
        }
      },
    };
  },
};
