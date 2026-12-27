import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { RouteLocationNormalized } from "vue-router";
import middleware from "../../app/middleware/search-term.global";

/** `?search=` of the search forms up to 3.1.8 leads to the results (#659). */
const nuxt = () => useNuxtApp() as { _processingMiddleware?: string | boolean };

// as in the router's guard: `navigateTo` answers where to go
beforeEach(() => {
  nuxt()._processingMiddleware = true;
});
afterEach(() => {
  delete nuxt()._processingMiddleware;
});

async function follow(path: string) {
  const router = useRouter();
  const answer = await middleware(
    router.resolve(path) as RouteLocationNormalized,
    router.currentRoute.value,
  );
  return answer && router.resolve(answer as object).fullPath;
}

describe("search-term middleware", () => {
  it.each([
    ["/suche?search=Salami", "/suche?q=Salami"],
    ["/Speisekarte/Pizza/?search=Salami", "/suche?q=Salami"],
    ["/suche?search=Salami&search=Tonno", "/suche?q=Salami"],
    [
      "/suche?utm_source=flyer&produkt=21&search=Salami",
      "/suche?utm_source=flyer&produkt=21&q=Salami",
    ],
  ])("leads %s to %s", async (from, to) => {
    expect(await follow(from)).toBe(to);
  });

  it.each([
    "/suche",
    "/suche?search=",
    "/suche?q=Tonno&search=Salami",
    "/suche?q=&search=Salami",
    "/bestellung/kasse?search=Salami",
    "/anmelden?search=Salami",
    "/?search=Salami",
    "/wp-login.php?search=Salami",
    "/.env?search=Salami",
  ])("leaves %s alone", async (path) => {
    expect(await follow(path)).toBeUndefined();
  });

  it("adds to the browser's history instead of replacing the page before", async () => {
    const router = useRouter();
    const answer = await middleware(
      router.resolve("/suche?search=Salami") as RouteLocationNormalized,
      router.currentRoute.value,
    );
    expect(answer).not.toHaveProperty("replace", true);
  });
});
