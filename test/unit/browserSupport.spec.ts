import { ESLint } from "eslint";
import type { Nuxt } from "nuxt/schema";
import { describe, expect, it } from "vitest";
import { SUPPORTED_BROWSERS } from "../../browserSupport";
import browserTarget from "../../modules/browser-target";

/**
 * #675: code that runs in the browser uses only what every supported
 * browser has. Runs the repository's own ESLint configuration, so it also
 * covers which files the check applies to.
 */
const eslint = new ESLint();

/** The rules of the check that refuse `code` in `filePath`. */
async function refusals(code: string, filePath = "app/utils/example.ts") {
  const [result] = await eslint.lintText(code, { filePath });
  return result!.messages
    .filter(
      ({ ruleId, fatal }) =>
        fatal || /^(browser-support|es-x)\//.test(ruleId ?? ""),
    )
    .map(({ ruleId, message }) => ruleId ?? message);
}

const api = ["browser-support/api"];
const lookbehind = ["es-x/no-regexp-lookbehind-assertions"];

// the first one loads the configuration
describe("lint of the browser code", { timeout: 60_000 }, () => {
  it.each([
    ["URL.canParse(value);", api],
    ["window.URL.canParse(value);", api],
    ["if (value) URL.canParse(value);", api],
    ["requestIdleCallback(run);", api],
    ["window.requestIdleCallback(run);", api],
    ["navigator.share({ url });", api],
    ["new Intl.DurationFormat(locale);", api],
    ["Object.groupBy(list, key);", api],
    ["/(?<=a)b/.test(value);", lookbehind],
    ["/(?<!a)b/.test(value);", lookbehind],
    ['new RegExp("(?<=a)b");', lookbehind],
    ["/[a--b]/v.test(value);", ["es-x/no-regexp-v-flag"]],
    ["list.toSorted();", ["es-x/no-array-prototype-tosorted"]],
    ["new Set([1]).union(other);", ["es-x/no-set-prototype-union"]],
  ])("refuses %s", async (code, rules) => {
    expect(await refusals(code)).toEqual(rules);
  });

  it.each([
    "new URL(value);",
    "structuredClone(value);",
    "crypto.randomUUID();",
    "AbortSignal.timeout(1000);",
    "list.at(-1); list.findLast(Boolean); Object.hasOwn(value, key);",
    "/(?<year>\\d+)(?=a)(?!b)\\p{L}/u.test(value);",
    // checks for the API
    'const canShare = typeof navigator.share === "function";',
    "URL.canParse?.(value);",
    // not the global
    "const URL = { canParse: String }; URL.canParse(value);",
    "z.union([a, b]); list.map(String).filter(Boolean);",
    "let wait: typeof requestIdleCallback;",
  ])("accepts %s", async (code) => {
    expect(await refusals(code)).toEqual([]);
  });

  it("covers the scripts and templates of components, and shared/", async () => {
    const component = `<script setup lang="ts">
URL.canParse("");
</script>
<template><p :class="/(?<=a)b/.test('') && 'p-1'">{{ list.toSorted() }}</p></template>
`;
    expect(await refusals(component, "app/components/Example.vue")).toEqual([
      ...api,
      ...lookbehind,
      "es-x/no-array-prototype-tosorted",
    ]);
    expect(await refusals("URL.canParse(v);", "shared/domain/a.ts")).toEqual(
      api,
    );
  });

  it.each([
    "server/utils/example.ts",
    "test/unit/example.spec.ts",
    "modules/example.ts",
    "app/plugins/example.server.ts",
  ])("leaves %s alone", async (filePath) => {
    expect(
      await refusals("URL.canParse(v); /(?<=a)b/.test(v);", filePath),
    ).toEqual([]);
  });
});

describe("build target", () => {
  const targetWith = (vite: object) => {
    const nuxt = { options: { vite } } as unknown as Nuxt;
    browserTarget({}, nuxt);
    const { build, $client } = nuxt.options.vite;
    return { shared: build?.target, client: $client?.build?.target };
  };

  it("is the supported browsers, for the browser's bundle only", () => {
    expect(targetWith({ build: {} })).toEqual({
      shared: undefined,
      client: SUPPORTED_BROWSERS,
    });
  });

  it("stays as a shop extending the layer sets it", () => {
    expect(targetWith({ build: { target: "safari17" } })).toEqual({
      shared: "safari17",
      client: undefined,
    });
    expect(
      targetWith({ $client: { build: { target: "safari17" } } }).client,
    ).toBe("safari17");
  });
});
