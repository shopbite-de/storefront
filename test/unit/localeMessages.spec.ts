import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SITE_TEXTS } from "../../i18n/shopLocale";
import { germanWords } from "../support/germanText.mjs";

/**
 * The storefront's messages (ADR 0002): English has every German message
 * and nothing more, with the same placeholders, and none reads German.
 */
type Messages = { [key: string]: string | Messages };

const localeDir = (code: string) =>
  new URL(`../../i18n/locales/${code}/`, import.meta.url);

const areas = (code: string) =>
  readdirSync(localeDir(code))
    .filter((file) => file.endsWith(".json"))
    .map((file) => file.replace(/\.json$/, ""))
    .sort();

const loadArea = (code: string, area: string): Messages =>
  JSON.parse(readFileSync(new URL(`${area}.json`, localeDir(code)), "utf8"));

const load = (code: string): Messages =>
  Object.assign({}, ...areas(code).map((area) => loadArea(code, area)));

function flatten(messages: Messages, prefix = ""): Map<string, string> {
  const flat = new Map<string, string>();
  for (const [key, value] of Object.entries(messages)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") flat.set(path, value);
    else for (const entry of flatten(value, path)) flat.set(...entry);
  }
  return flat;
}

/** `{name}` placeholders and `@:linked` messages, sorted. */
const placeholders = (message: string) =>
  [...message.matchAll(/\{\s*([\w.]+)\s*\}|@:([\w.]+)/g)]
    .map((match) => match[1] ?? `@:${match[2]}`)
    .sort();

/** vue-i18n splits a message at `|` into plural forms. */
const pluralForms = (message: string) => message.split("|").length;

const INFORMAL_PRONOUN =
  /^(du|dich|dir|dein(e[mnrs]?)?|euch|euer|eure[mnrs]?)$/;
/** Commands to one person ("prüfe"), as messages would use them. */
const INFORMAL_COMMANDS = new Set(
  `achte aktiviere bestelle bestätige bezahle entferne ergänze
  fordere füge gehe geh genieße gib klicke komm korrigiere lies melde nimm nutze öffne
  probiere prüfe reduziere registriere ruf rufe schalte schau schaue schließe schreib
  schreibe setze sieh speichere steigere tippe überprüfe verwende versuch versuche
  wähle warte wende wiederhole`.split(/\s+/),
);

/**
 * The words of a German message that address the guest as "du": the shop
 * says "Sie" (#613). A command counts in lower case or at the start of a
 * sentence, elsewhere it is a noun ("Zu viele Versuche").
 */
const informalWords = (message: string) =>
  message
    .replace(/(^|[.!?:|]\s+)(\p{Lu})/gu, (start) => start.toLowerCase())
    .split(/[^\p{L}]+/u)
    .filter(
      (word) =>
        INFORMAL_PRONOUN.test(word.toLowerCase()) ||
        INFORMAL_COMMANDS.has(word),
    );

const de = flatten(load("de"));
const en = flatten(load("en"));

/** English names both days of a night, German the second one alone (#714). */
const NIGHT = "reservation.shared.night";
const NIGHTS = [NIGHT, "worker.night"];

describe("locale messages", () => {
  it("are one file per area in both languages, keyed by the area", () => {
    expect(areas("en")).toEqual(areas("de"));
    for (const code of ["de", "en"]) {
      for (const area of areas(code)) {
        expect(Object.keys(loadArea(code, area))).toEqual([area]);
      }
    }
  });

  it("English has every German message", () => {
    expect([...de.keys()].filter((key) => !en.has(key))).toEqual([]);
  });

  it("English has no message German lacks", () => {
    expect([...en.keys()].filter((key) => !de.has(key))).toEqual([]);
  });

  it("have the same placeholders and plural forms in both languages", () => {
    const differing = [...de]
      .filter(([key]) => en.has(key) && !NIGHTS.includes(key))
      .filter(
        ([key, message]) =>
          placeholders(message).join() !== placeholders(en.get(key)!).join() ||
          pluralForms(message) !== pluralForms(en.get(key)!),
      )
      .map(([key]) => key);
    expect(differing).toEqual([]);
  });

  it("name a night by its days", () => {
    expect(de.get(NIGHT)).toBe("in der Nacht auf {day}");
    expect(en.get(NIGHT)).toBe("night of {from} to {day}");
  });

  it("no English message reads German", () => {
    const german = [...en]
      .map(([key, message]) => [key, germanWords(message).join(" ")])
      .filter(([, words]) => words);
    expect(german).toEqual([]);
  });

  it("no German message says du", () => {
    const informal = [...de, ...Object.entries(SITE_TEXTS.de!)]
      .map(([key, message]) => [key, informalWords(message).join(" ")])
      .filter(([, words]) => words);
    expect(informal).toEqual([]);
  });

  it("no German default content says du", () => {
    const content = new URL("../../content/", import.meta.url);
    const informal = readdirSync(content)
      .filter((file) => /\.(md|yml)$/.test(file))
      .flatMap((file) =>
        readFileSync(new URL(file, content), "utf8")
          .split("\n")
          .map((line) => [file, informalWords(line).join(" ")]),
      )
      .filter(([, words]) => words);
    expect(informal).toEqual([]);
  });

  it.each([
    ["Bitte prüfe deine Angaben.", "prüfe deine"],
    ["Du musst nicht erneut bestellen.", "du"],
    ["Bitte versuche es erneut.", "versuche"],
    ["Prüfe das Postfach oder ruf uns an.", "prüfe ruf"],
    ["Wir liefern zu euch.", "euch"],
    ["Zu viele Versuche. Bitte warten Sie einen Moment.", ""],
    ["Bitte prüfen Sie Ihre Angaben.", ""],
  ])("finds the informal words of %j", (message, words) => {
    expect(informalWords(message).join(" ")).toBe(words);
  });

  // a shop may switch its order mails off: a guest who looks for one in
  // vain takes the order for lost and orders again
  it.each([
    ["de", de, "rufen Sie uns an, bevor Sie erneut bestellen"],
    ["en", en, "call us before you order again"],
  ])("no text about an order counts on a mail: %s", (_, messages, call) => {
    const mails = [...messages]
      .filter(
        ([key]) =>
          key.startsWith("order.") || key === "auth.registrationForm.emailHint",
      )
      .filter(([, message]) =>
        /mail|postfach|inbox|bestätigung\b|confirmation\b/i.test(message),
      )
      .map(([key]) => key);
    expect(mails).toEqual([]);
    expect(messages.get("order.summary.statusUnknown.description")).toContain(
      call,
    );
  });

  it("no message is empty", () => {
    const empty = [...de, ...en].filter(([, message]) => !message.trim());
    expect(empty).toEqual([]);
  });

  it("escape the characters vue-i18n reads as syntax", () => {
    // an e-mail address or a bare @ starts a linked message, `{` a
    // placeholder: they must be written as {'@'} / {'{'}
    const unescaped = [...de, ...en]
      .filter(([, message]) => /(^|[^{'])@(?!:)/.test(message))
      .map(([key]) => key);
    expect(unescaped).toEqual([]);
  });
});

it.each([".env.example", "README.md"])(
  "%s names the shop's description as nuxt.config.ts reads it",
  (file) => {
    const read = (path: string) =>
      readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
    const names = read(file).match(/\w*STORE_DESCRIPTION/g);
    expect(names).toEqual(["NUXT_STORE_DESCRIPTION"]);
    expect(read("nuxt.config.ts")).toContain(`process.env.${names![0]} `);
  },
);
