import { describe, expect, it } from "vitest";
import {
  buildLlmsTxt as buildInLocale,
  toLlmsMenu as toMenuInLocale,
  type LlmsTxtInput,
} from "../../server/utils/llmsTxt";
import { messages } from "../support/messages";
import {
  holiday,
  openingInterval,
  sortOpeningHours,
  type MenuSection,
  type Weekday,
} from "../../shared/domain";
import { menuDish as dish } from "../support/dishes";

// the German shop's words (ADR 0002: the builder takes the locale's)
const DE = { t: messages("de").t, language: "de-DE" };
const EN = { t: messages("en").t, language: "en-GB" };
const buildLlmsTxt = (input: LlmsTxtInput) => buildInLocale(input, DE);
type MenuArgs = Parameters<typeof toMenuInLocale>;
const toLlmsMenu = (
  sections: MenuArgs[0],
  dishes: MenuArgs[1],
  siteUrl: MenuArgs[2],
) => toMenuInLocale(sections, dishes, siteUrl, "de-DE");

const now = new Date("2026-10-05T12:00:00Z");

describe("buildLlmsTxt", () => {
  it("renders shop, hours, ordering, menu and pages as Markdown", () => {
    const text = buildLlmsTxt({
      name: "Pizzeria Esempio",
      description: "Italienisch-deutsche Küche seit 1997.",
      url: "https://www.pizzeria-esempio.example",
      cuisine: "Italienische Küche",
      address: {
        street: "Musterstraße 1",
        postalCode: "12345",
        city: "Musterstadt",
      },
      telephone: "+49 123 456789",
      deliveryAreas: ["12345 Musterstadt", "12346 Beispieldorf"],
      openingHours: sortOpeningHours(
        ([1, 2, 3, 4, 5] as Weekday[]).map((weekday) => ({
          weekday,
          interval: openingInterval("11:30", "22:00"),
        })),
      ),
      holidays: [
        // ended before `now`: left out
        holiday({
          id: "summer",
          firstDay: "2026-07-13",
          lastDay: "2026-08-05",
        }),
        holiday({ id: "xmas", firstDay: "2026-12-24", lastDay: "2026-12-26" }),
      ],
      acceptsOrders: true,
      deliveryTime: 30,
      pickupTime: 20,
      menuUrl: "https://www.pizzeria-esempio.example/speisekarte",
      menu: [
        {
          name: "Pizza",
          url: "https://www.pizzeria-esempio.example/c/Pizza/",
          items: [
            {
              name: "Pizza Margherita",
              price: 7,
              fromPrice: true,
              ingredients: ["Tomatensoße", "Mozzarella"],
              diets: ["vegetarian"],
            },
            {
              name: "Pizza Salami",
              price: 8.5,
              url: "https://www.pizzeria-esempio.example/c/Pizza/?produkt=22",
            },
          ],
        },
        {
          name: "Nudeln",
          items: [],
          sections: [
            {
              name: "Spaghetti",
              items: [
                {
                  name: "Spaghetti Aglio e Olio",
                  price: 9,
                  diets: ["vegetarian", "vegan"],
                },
              ],
            },
          ],
        },
        // no products: left out
        { name: "Saisonales", items: [] },
      ],
      pages: [
        {
          title: "Zahlungs- und Lieferinformationen",
          url: "https://www.pizzeria-esempio.example/zahlung-und-versand",
          description: "Zahlungs- und Lieferinformationen",
        },
      ],
      faq: [
        {
          question: "Wohin liefern Sie?",
          answer: "Nach Musterstadt und Beispieldorf.",
        },
      ],
      currency: "EUR",
      now,
      timeZone: "Europe/Berlin",
    });

    expect(text).toBe(`# Pizzeria Esempio

> Pizzeria Esempio: Italienische Küche in Musterstadt. Online bestellen zur Lieferung oder Abholung unter https://www.pizzeria-esempio.example.

Italienisch-deutsche Küche seit 1997.

## Kontakt

- Adresse: Musterstraße 1, 12345 Musterstadt
- Telefon: +49 123 456789
- Website: https://www.pizzeria-esempio.example

## Öffnungszeiten

- Mo–Fr: 11:30–22:00
- Sa–So: Ruhetag
- Geschlossen: 24.12.2026 – 26.12.2026

## Bestellen

- Online bestellen: https://www.pizzeria-esempio.example/speisekarte
- Liefergebiet: 12345 Musterstadt, 12346 Beispieldorf
- Lieferzeit: ca. 30 Minuten
- Abholung im Restaurant möglich, abholbereit in ca. 20 Minuten

## Häufige Fragen

### Wohin liefern Sie?

Nach Musterstadt und Beispieldorf.

## Speisekarte

### [Pizza](https://www.pizzeria-esempio.example/c/Pizza/)

- Pizza Margherita: ab 7,00 € (Tomatensoße, Mozzarella; vegetarisch)
- [Pizza Salami](https://www.pizzeria-esempio.example/c/Pizza/?produkt=22): 8,50 €

### Nudeln

#### Spaghetti

- Spaghetti Aglio e Olio: 9,00 € (vegan)

## Weitere Informationen

- [Zahlungs- und Lieferinformationen](https://www.pizzeria-esempio.example/zahlung-und-versand)
`);
  });

  it("keeps a holiday until its last day in the restaurant's time zone", () => {
    const text = buildLlmsTxt({
      name: "ShopBite",
      url: "https://example.com",
      openingHours: { intervals: [] },
      holidays: [
        holiday({ id: "h", firstDay: "2026-10-04", lastDay: "2026-10-05" }),
      ],
      // still 5 October in Berlin, already 6 October in UTC
      now: new Date("2026-10-05T23:30:00+02:00"),
      timeZone: "Europe/Berlin",
    });
    expect(text).toContain("- Geschlossen: 04.10.2026 – 05.10.2026");
  });

  it("names other names of the shop under Kontakt", () => {
    expect(
      buildLlmsTxt({
        name: "Pizzeria Esempio",
        alternateNames: ["Esempio / Alter Hof", "Alter Hof"],
        url: "https://www.pizzeria-esempio.example",
        now,
        timeZone: "Europe/Berlin",
      }),
    ).toContain(`## Kontakt

- Auch bekannt als: Esempio / Alter Hof, Alter Hof
- Website: https://www.pizzeria-esempio.example
`);
  });

  it("leaves out what is not configured", () => {
    expect(
      buildLlmsTxt({
        name: "ShopBite",
        alternateNames: [],
        url: "https://example.com",
        now,
        timeZone: "Europe/Berlin",
      }),
    ).toBe(`# ShopBite

> ShopBite.

## Kontakt

- Website: https://example.com
`);
  });
});

describe("toLlmsMenu", () => {
  const section = (
    id: string,
    name: string,
    path: string,
    children: MenuSection[] = [],
  ): MenuSection => ({
    id,
    name,
    description: null,
    icon: null,
    media: null,
    path,
    seo: { title: null, description: null, indexable: true },
    children,
  });

  /** The names below each section, sub-sections after their parent. */
  const outline = (menu: ReturnType<typeof toLlmsMenu>): string[] =>
    menu.flatMap(({ name, items, sections }) => [
      `${name}: ${items.map((item) => item.name).join(", ")}`,
      ...outline(sections ?? []),
    ]);
  const shown = (id: string, sectionIds: string[], shownInIds: string[]) =>
    dish({ id, name: id, number: id, sectionIds, shownInIds });

  it("lists every dish once: under a section of its own, else under one that lists it by a rule", () => {
    const menu = toLlmsMenu(
      [
        section("today", "Heute", "/Heute/"),
        section("pizza", "Pizza", "/Pizza/", [
          section("spezial", "Spezial", "/Pizza/Spezial/"),
        ]),
        section("lunch", "Mittag", "/Mittag/"),
      ],
      [
        shown("only by a rule", [], ["lunch", "today"]),
        shown("own and by a rule", ["pizza"], ["today", "pizza"]),
        // like the page of "Pizza", which lists it under the sub-section
        shown("in both", ["pizza", "spezial"], ["pizza", "spezial"]),
        shown("in two", ["lunch", "pizza"], ["lunch", "pizza"]),
        // "spezial" lists by a rule that does not match it, "pizza" by hand
        shown("own one above", ["spezial"], ["today", "pizza"]),
        // "today" lists by a rule that does not match it
        shown("not shown", ["today"], []),
      ],
      "https://pizza.example.com",
    );
    expect(outline(menu)).toEqual([
      "Heute: only by a rule",
      "Pizza: in two, own and by a rule, own one above",
      "Spezial: in both",
      "Mittag: ",
    ]);
    expect(menu[0]!.items[0]!.url).toBe(
      "https://pizza.example.com/Heute/?produkt=only+by+a+rule",
    );
  });

  it("lists each section's own dishes by name with link, price and ingredients", () => {
    const menu = toLlmsMenu(
      [
        section("pizza", "Pizza", "/Speisekarte/Pizza/", [
          section("spezial", "Spezial", "/Speisekarte/Pizza/Spezial/"),
        ]),
      ],
      [
        dish({
          id: "p10",
          name: "Pizza 10",
          number: "10",
          sectionIds: ["pizza"],
        }),
        dish({
          id: "p9",
          name: "Pizza 9",
          number: "9",
          sectionIds: ["pizza"],
          priceFrom: true,
          path: "/Speisekarte/Pizza/?produkt=9",
        }),
        dish({
          id: "s",
          name: "Salami",
          number: "22",
          sectionIds: ["spezial"],
          diets: [],
        }),
      ],
      "https://pizza.example.com",
    );
    expect(menu).toEqual([
      {
        name: "Pizza",
        url: "https://pizza.example.com/Speisekarte/Pizza/",
        items: [
          {
            name: "Pizza 9",
            url: "https://pizza.example.com/Speisekarte/Pizza/?produkt=9",
            price: 7,
            fromPrice: true,
            ingredients: ["Tomatensoße", "Käse"],
            diets: ["vegetarian"],
          },
          expect.objectContaining({
            name: "Pizza 10",
            url: "https://pizza.example.com/Speisekarte/Pizza/?produkt=10",
          }),
        ],
        sections: [
          {
            name: "Spezial",
            url: "https://pizza.example.com/Speisekarte/Pizza/Spezial/",
            items: [expect.objectContaining({ name: "Salami", diets: [] })],
            sections: [],
          },
        ],
      },
    ]);
  });
});

describe("buildLlmsTxt in English", () => {
  it("writes the shop's language", () => {
    const text = buildInLocale(
      {
        name: "ShopBite",
        url: "https://example.com",
        address: { street: "1 Sample Street", city: "Sampletown" },
        openingHours: { intervals: [] },
        holidays: [
          holiday({ id: "h", firstDay: "2026-12-24", lastDay: "2026-12-26" }),
        ],
        acceptsOrders: true,
        deliveryTime: 30,
        pickupTime: 15,
        menu: [
          {
            name: "Pizza",
            items: [
              {
                name: "Margherita",
                price: 7,
                fromPrice: true,
                diets: ["vegetarian"],
              },
            ],
          },
        ],
        now: new Date("2026-12-01T12:00:00+01:00"),
        timeZone: "Europe/Berlin",
      },
      EN,
    );
    expect(text).toContain("## Contact");
    expect(text).toContain("- Address: 1 Sample Street, Sampletown");
    expect(text).toContain("- Closed: 24/12/2026 – 26/12/2026");
    expect(text).toContain("- Delivery time: about 30 minutes");
    expect(text).toContain(
      "- Pickup at the restaurant, ready in about 15 minutes",
    );
    expect(text).toContain("- Margherita: from €7.00 (vegetarian)");
    expect(text).not.toMatch(/Kontakt|Geschlossen|Lieferzeit|ab /);
  });
});
