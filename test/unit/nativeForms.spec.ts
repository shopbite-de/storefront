import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { nativeGetForms } from "../support/nativeForms";

/**
 * Before hydration (or without JavaScript) the browser submits a form
 * itself, and as GET unless told otherwise: a password ends up in the URL
 * (#586). `SbForm` prevents that; this guard keeps every form on it.
 */
const app = fileURLToPath(new URL("../../app/", import.meta.url));
/** The one component that renders the `<form>` of all others. */
const FORM_COMPONENT = "components/Sb/Form.vue";

const template = (markup: string) => `<template>\n${markup}\n</template>`;

describe("forms the browser would submit as GET (#586)", () => {
  it("no component of the app has one", () => {
    const files = readdirSync(app, { recursive: true, encoding: "utf8" })
      .map((file) => file.replaceAll("\\", "/"))
      .filter((file) => file.endsWith(".vue") && file !== FORM_COMPONENT);
    expect(files.length).toBeGreaterThan(50);
    const found = files.flatMap((file) =>
      nativeGetForms(readFileSync(app + file, "utf8")).map(
        (problem) => `${file}:${problem}`,
      ),
    );
    expect(found).toEqual([]);
  });

  it.each([
    ["without a method", '<form novalidate @submit.prevent="send" />'],
    ["deep in the template", '<div><p v-if="a"><form /></p></div>'],
    ["with method get", '<form method="get" />'],
    ["a search without its method", '<form role="search" />'],
    ["a bound method", '<form role="search" :method="method" />'],
    ["a dynamic component", '<component is="form" />'],
    ["SbForm with another method", '<SbForm method="get" />'],
    ["SbForm with a bound method", '<SbForm :method="method" />'],
    ["a button with its own method", '<SbForm><b formmethod="get" /></SbForm>'],
  ])("the guard refuses a form %s", (_, markup) => {
    expect(nativeGetForms(template(markup))).toHaveLength(1);
  });

  it.each([
    ["SbForm", '<SbForm @submit="send"><input name="password" /></SbForm>'],
    ["a search that says so", '<form role="search" method="get" />'],
  ])("the guard accepts %s", (_, markup) => {
    expect(nativeGetForms(template(markup))).toEqual([]);
  });
});
