<div align="center">

# 🍕 ShopBite Storefront

**A headless Shopware 6 storefront built for food delivery.**

Nuxt 4 · Vue 3 · Tailwind CSS v4 · TypeScript — shipped as a reusable Nuxt layer,
so every shop is a handful of config lines instead of a fork.

[Live demo](https://demo.shopbite.de) ·
Documentation ([Deutsch](https://shopbite.de/docs/storefront/first-steps), [English](https://shopbite.de/en/docs/storefront/first-steps)) ·
[Quickstart](https://github.com/shopbite-de/shopbite)

[![Nuxt](https://img.shields.io/badge/Nuxt-4-00DC82?logo=nuxt&logoColor=white)](https://nuxt.com)
[![Vue](https://img.shields.io/badge/Vue-3-4FC08D?logo=vue.js&logoColor=white)](https://vuejs.org)
[![Shopware](https://img.shields.io/badge/Shopware-6-189EFF?logo=shopware&logoColor=white)](https://www.shopware.com)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-v4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
[![License: MIT](https://img.shields.io/badge/License-MIT-ff5b00)](./LICENSE)

<img src="./public/screenshot-desktop.png" alt="ShopBite storefront" width="820">

</div>

---

## Why this exists

Generic shop templates don't know that a kitchen closes at 22:00, that a pizza comes
with four toppings priced individually, or that "delivery in 30 minutes" has to be
validated against today's opening hours _and_ the public holiday calendar.

ShopBite does. It's a pure headless frontend — no Shopware template engine, no Twig —
talking to the Store API and to the custom routes added by the
[ShopBite Shopware plugin](https://github.com/shopbite-de/shopware-plugin).

## Features

|                             |                                                                             |
| --------------------------- | --------------------------------------------------------------------------- |
| 🕒 **Opening hours**        | Multi-interval business hours per weekday, live open/closed state           |
| 📅 **Delivery slots**       | 5-minute increments, respects prep time, holidays and closing times         |
| 🧀 **Extras & toppings**    | Configurable products grouped into container line items (UUID v5 reference) |
| 📍 **Address autocomplete** | Geoapify via a server proxy — the API key never reaches the browser         |
| 🚚 **Delivery zones**       | City/postcode validation before checkout even starts                        |
| 🎟️ **Vouchers**             | Discount codes backed by the ShopBite plugin                                |
| 📱 **Installable PWA**      | Offline-aware service worker, app manifest, mobile bottom navigation        |
| ⚡ **SSR + caching**        | Server routes with tuned TTLs for products, listings, categories            |
| 🔍 **SEO ready**            | Sitemap, canonical URLs, share previews, title template, structured data    |
| 📊 **Analytics**            | Matomo via `@nuxt/scripts`                                                  |
| 🎨 **Themeable**            | Nuxt UI + Tailwind v4 tokens — brand a shop by overriding CSS variables     |
| 🌐 **Multi-channel**        | Optional sales channel switching for multi-location businesses              |

## Quick start

```bash
pnpm install
cp .env.example .env
pnpm dev
```

The shop is now running on **http://localhost:3000**.

> **Prerequisites** — Node.js LTS, pnpm 10+, and a Shopware 6 instance with the
> [ShopBite plugin](https://github.com/shopbite-de/shopware-plugin) installed
> (required for business hours, holidays and shop config).

### Minimum configuration

| Variable                                     | What it does                                                  |
| -------------------------------------------- | ------------------------------------------------------------- |
| `NUXT_SHOPWARE_ENDPOINT`                     | Store API base URL, e.g. `https://shop.example.com/store-api` |
| `NUXT_SHOPWARE_ACCESS_TOKEN`                 | Sales channel access key                                      |
| `NUXT_PUBLIC_STORE_URL`                      | Public shop URL, base for canonical URLs and the sitemap      |
| `NUXT_STORE_NAME` / `NUXT_STORE_DESCRIPTION` | Branding for `<head>`, PWA manifest and OG tags               |
| `NUXT_GEOAPIFY_API_KEY`                      | Server-side key for address autocomplete (optional)           |

See [`.env.example`](./.env.example) for the full list.

### Table requests online (preview)

`NUXT_SHOP_BITE_FEATURE_RESERVATIONS=true` lets guests ask for a table, if the backend offers it (ShopBite plugin: the setting `online`). Before you switch it on, check that Shopware sees the address of each guest: the plugin allows an address three requests in ten minutes, and the storefront's server passes the guest's address on in `X-Forwarded-For`. Shopware reads that header only from a proxy it trusts, so `TRUSTED_PROXIES` (Symfony's `framework.trusted_proxies`) must name the storefront and the proxies in front of it. Otherwise all guests share the limit of one. The proxy in front of the storefront must overwrite an `X-Forwarded-For` that a client sends.

While guests can ask, the links to reserve a table in the shop's own `content/index.yml` (`hero.links`, `gallery.links`, `link` of the facts in `features.features`) lead to the form instead of dialling; the telephone stays on the form, the contact page and in the header. A `tel:` link counts as one when its label speaks of a table or a reservation ("Tisch reservieren", "Book a table"), so nothing has to be changed. For another label set `reservation: true` on the link, and `reservation: false` on one that must go on dialling:

```yaml
hero:
  links:
    - label: Jetzt anrufen
      to: "tel:+49123456789"
      reservation: true
```

## Use it as a Nuxt layer

This package is published to npm and designed to be **extended**, not cloned.
A complete shop looks like this:

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  extends: ["@shopbite-de/storefront"],
  runtimeConfig: {
    public: {
      site: {
        name: "Masala Mio",
        description: "Indische Küche, italienisch gedacht",
      },
    },
  },
});
```

Everything — pages, components, composables, server routes — comes along. Override any
file by recreating it at the same path in your own `app/` directory.

### Language of the shop

A shop speaks one language ([ADR 0002](./docs/adr/0002-one-locale-per-shop.md)): German (`de`, the default) or English (`en`), set at build time, because it also decides the paths of the pages:

```ts
// nuxt.config.ts of the shop
export default defineNuxtConfig({
  extends: ["@shopbite-de/storefront"],
  shopBite: { locale: "en" }, // or NUXT_SHOPBITE_LOCALE=en for the build
});
```

| Page         | `de` (default)                                     | `en`                                            |
| ------------ | -------------------------------------------------- | ----------------------------------------------- |
| Checkout     | `/bestellung/kasse`                                | `/order/checkout`                               |
| Order        | `/bestellung/<id>`                                 | `/order/<id>`                                   |
| Account      | `/konto`, `/konto/profil`                          | `/account`, `/account/profile`                  |
| Login        | `/anmelden`                                        | `/login`                                        |
| Registration | `/registrierung`                                   | `/register`                                     |
| Wishlist     | `/merkliste`                                       | `/favourites`                                   |
| Search       | `/suche`                                           | `/search`                                       |
| Contact      | `/kontakt`                                         | `/contact`                                      |
| Table        | `/reservieren`, `/reservierung`                    | `/book-a-table`, `/reservation`                 |
| Password     | `/passwort-vergessen`, `/account/recover/password` | `/forgot-password`, `/account/recover/password` |

Menu sections keep the paths the backend gives them. Texts, dates, times and prices follow the locale (`de-DE`, `en-GB`); prices stay in the backend's currency and times in the restaurant's time zone. The content folder holds the shop's pages in its language. Single paths can be changed with `shopBite.paths`, by route name or content page (`imprint`, `privacy`, `terms`, `shipping`):

```ts
shopBite: { locale: "en", paths: { merkliste: "/saved-dishes", terms: "/terms-of-sale" } },
```

**Override single messages** in the shop's own `i18n/locales/<code>.json` (or `i18n/locales/<code>/*.json`); the build merges it over the storefront's ([`i18n/locales/`](./i18n/locales/), one file per area, top-level key = area) and compiles the result into the app bundle, so the browser loads no messages and runs no message compiler:

```json
// i18n/locales/de.json
{
  "order": {
    "summary": {
      "button": { "placeOrder": "Jetzt zahlungspflichtig bestellen" }
    }
  }
}
```

**Add a language** the same way (`i18n/locales/nl.json`) and select it, with its language tag for dates and prices; messages it does not translate fall back to English, its pages keep the German paths unless `shopBite.paths` moves them:

```ts
// nuxt.config.ts
shopBite: {
  locale: "nl",
  language: "nl-NL",
  paths: { suche: "/zoeken", merkliste: "/favorieten" },
},
```

A child page's path must lie below its parent's, so child pages move with their parent: moving the checkout means moving `bestellung`, `bestellung-kasse`, `bestellung-id`, `bestellung-id-erfolg` and `bestellung-id-fehler` together (e.g. `/bestelling`, `/bestelling/kassa`, `/bestelling/:id()`, `/bestelling/:id()/gelukt`, `/bestelling/:id()/mislukt`).

Templates use `$t("area.key")` and `<i18n-t keypath="…">` with a slot per placeholder, scripts `const { t } = useI18n()`.

[`test/layer/`](./test/layer/) is such a shop: it overrides a German message and adds Dutch, and CI builds and checks it in both languages.

## Scripts

```bash
pnpm dev              # Dev server on :3000
pnpm build            # Production build
pnpm preview          # Preview the production build
pnpm generate         # Static generation

pnpm typecheck        # nuxt typecheck — must stay at zero errors
pnpm lint:fix         # Prettier + ESLint, autofix

pnpm test:unit        # Vitest (unit + Nuxt environments)
pnpm bdd:memory       # behaviour tests (Gherkin, test/bdd) on the memory backend
pnpm bdd:shopware     # the same features against the quickstart's Shopware (CLAUDE.md, Behaviour tests)
pnpm test:a11y        # axe on the main and account pages, memory backend, needs a build with SHOPBITE_TEST_SEAMS=1
pnpm i18n:en          # an English build: main flows in English, no German left, no message key (test/i18n)
pnpm test:ui          # Vitest UI

pnpm generate-types   # Regenerate Store API types after plugin changes
```

Run a single test:

```bash
pnpm vitest run test/nuxt/useDeliveryTime.test.ts
pnpm test:bdd cart.feature
```

## Architecture

```
app/
├── components/     Cart, Checkout, Product, Food, Navigation, Header, …
├── composables/    Business logic — useOpeningHours, useDeliveryTime, useAddToCart, …
├── pages/          Routes at the German paths (/bestellung, /konto); other locales move them (i18n/shopLocale.ts)
├── validation/     Zod schemas for forms
└── assets/css/     Tailwind v4 theme tokens
server/api/         BFF routes (domain types from the ports), cached Store API proxies, the Geoapify key guard
api-types/          Auto-generated Store API types (pnpm generate-types)
content/            Legal pages as Markdown (@nuxt/content)
test/               unit · nuxt · contract · bdd (Gherkin behaviour tests) · a11y
```

**Composables carry the domain.** `@shopware/composables` is extended as a Nuxt layer,
so project composables in `app/composables/` transparently override the upstream ones.
API responses are validated with Zod before they reach a component.

Key ones worth knowing:

- **`useOpeningHours`**, **`useHolidays`**, **`useShopConfig`**, **`useShippingMethods`** — restaurant operations from the storefront's own routes (`/api/shop/*`, `/api/checkout/shipping-methods`), in the restaurant's time zone
- **`useDeliveryTime`** — the wished time window in 5-minute steps, lead time and holiday aware
- **`useAddToCart`** — extras/toppings become a container line item keyed by UUID v5
- **`useAddressAutocomplete`** — Geoapify behind `/api/address/autocomplete`

## Docker

```bash
docker compose up --build     # → http://localhost:3000
./container pnpm -v           # run a command inside the container
```

## Contributing

CI runs **setup → lint → unit → behaviour tests (memory backend)** on every push; the same features run against Shopware nightly (`bdd-shopware.yaml`). Before opening a PR:

```bash
pnpm lint:fix && pnpm typecheck && pnpm test:unit
```

Engineering notes for tricky changes live in [`docs/notes/`](./docs/notes);
day-to-day conventions and gotchas are in [`CLAUDE.md`](./CLAUDE.md).

## Related services

| Repo                                                                | Role                                                        |
| ------------------------------------------------------------------- | ----------------------------------------------------------- |
| [`shopware-plugin`](https://github.com/shopbite-de/shopware-plugin) | Custom Store API routes, DAL entities, checkout processors  |
| `migrator`                                                          | Scrapes restaurant menus and imports them via the Admin API |
| `order-printer`                                                     | Polls orders and prints them on an ESC/POS thermal printer  |

## License

[MIT](./LICENSE) — built with 🔥 by [@veliu](https://github.com/veliu)
