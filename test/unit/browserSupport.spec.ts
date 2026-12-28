import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { addVitePlugin, buildNuxt, loadNuxt } from "nuxt/kit";
import { describe, expect, it } from "vitest";
import { SUPPORTED_BROWSERS } from "../../browserSupport";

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
    ["RegExp.escape(value);", api],
    ["(URL as any).canParse(value);", api],
    ["URL!.canParse(value);", api],
    ["const { canParse } = URL;", api],
    ["const { groupBy: group } = Object;", api],
    ["const { requestIdleCallback } = window;", api],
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
    "(URL as any).canParse?.(value);",
    "const { canParse = parse } = URL;",
    // not the global
    "const URL = { canParse: String }; URL.canParse(value);",
    "z.union([a, b]); list.map(String).filter(Boolean);",
    "let wait: typeof requestIdleCallback;",
  ])("accepts %s", async (code) => {
    expect(await refusals(code)).toEqual([]);
  });

  it("covers the scripts and templates of components", async () => {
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
  });

  const inTemplate = (template: string, script = "") =>
    refusals(
      `<script setup lang="ts">${script}</script><template>${template}</template>`,
      "app/components/Example.vue",
    );

  it.each([
    "<p>{{ Object.groupBy(list, String) }}</p>",
    "<p>{{ new Intl.DurationFormat('de') }}</p>",
    "<p>{{ RegExp.escape(x) }}</p>",
    '<p :title="String(RegExp.escape(x))" />',
    '<p @click="() => run(RegExp.escape(x))" />',
    '<p v-for="x in Object.groupBy(list, String)" :key="x" />',
  ])("refuses in a template: %s", async (template) => {
    expect(await inTemplate(template)).toEqual(api);
  });

  it.each([
    ["<p>{{ Object.keys(list) }}</p>", ""],
    ['<p v-for="Intl in list" :key="Intl.DurationFormat" />', ""],
    ['<List v-slot="{ Intl }">{{ Intl.DurationFormat }}</List>', ""],
    ['<p @click="(RegExp) => RegExp.escape(x)" />', ""],
    ["<p>{{ Intl.DurationFormat }}</p>", 'import { Intl } from "./intl";'],
    ["<p>{{ Intl.DurationFormat }}</p>", "const Intl = useFormats();"],
    // a prop: Vue gives templates no browser globals
    ["<p>{{ scheduler }}</p>", ""],
  ])("accepts in a template: %s %s", async (template, script) => {
    expect(await inTemplate(template, script)).toEqual([]);
  });

  it.each([
    "shared/domain/example.ts",
    "i18n/runtime/example.ts",
    "app/utils/example.js",
    "app/utils/example.mjs",
    "shared/domain/example.mts",
  ])("covers %s", async (filePath) => {
    expect(await refusals("URL.canParse(v);", filePath)).toEqual(api);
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
  it("is the supported browsers", { timeout: 60_000 }, async () => {
    const buildDir = await mkdtemp(join(tmpdir(), "shopbite-target-"));
    const nuxt = await loadNuxt({
      cwd: fileURLToPath(new URL("../..", import.meta.url)),
      overrides: { dev: false, buildDir },
    });
    let target: unknown;
    // the build ends as soon as Vite has resolved the target of the
    // browser's bundle
    const known = new Error("target known");
    addVitePlugin(
      {
        name: "shopbite:test-target",
        configResolved({ environments }) {
          target = environments.client!.build.target;
          throw known;
        },
      },
      { server: false },
    );
    try {
      await expect(buildNuxt(nuxt)).rejects.toBe(known);
    } finally {
      await nuxt.close();
      await rm(buildDir, { recursive: true, force: true });
    }

    expect(target).toEqual(SUPPORTED_BROWSERS);
  });
});
