import { queryCollection } from "@nuxt/content/server";
import { faqAnswers } from "../../utils/faqAnswers";
import { shopConfigData } from "../../utils/shopData";

// The pages query Nuxt Content through these routes instead of
// `queryCollection()` in the browser: on client-side navigation the latter
// downloads the SQLite WASM build (865 KB) plus the collection dump (#314).
export default defineEventHandler(async (event) => {
  const page = await queryCollection(event, "home").first();

  if (!page) {
    throw createError({ statusCode: 404, statusMessage: "Page not found" });
  }

  if (!page.faq?.items) return page;
  const shop = await shopConfigData.cached().catch(() => null);
  const items = faqAnswers(page.faq.items, !!shop?.reservations);
  return { ...page, faq: { ...page.faq, items } };
});
