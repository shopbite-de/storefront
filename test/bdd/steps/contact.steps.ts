import { expect } from "@playwright/test";
import { Given, Then } from "./fixtures";
import { reads } from "../support/storefront";

/** "Marktplatz 5, 54321 Neustadt" */
function parts(address: string) {
  const [, street, postalCode, city] = /^(.+), (\d+) (.+)$/.exec(address)!;
  return { street: street!, postalCode: postalCode!, city: city! };
}
const telHref = (telephone: string) => `tel:${telephone.replaceAll(" ", "")}`;

Given(
  "the restaurant is at {string} with the telephone {string}",
  async ({ backend }, address: string, telephone: string) => {
    await backend.setContact({ address: parts(address), telephone });
  },
);

Then(
  "the footer shows {string} and the telephone {string}",
  async ({ page }, address: string, telephone: string) => {
    const footer = page.getByRole("contentinfo");
    await footer.scrollIntoViewIfNeeded();
    const { street, postalCode, city } = parts(address);
    await expect(footer).toContainText(
      reads(`${street} ${postalCode} ${city}`),
    );
    await expect(footer.getByRole("link", { name: telephone })).toHaveAttribute(
      "href",
      telHref(telephone),
    );
  },
);

Then("the header calls {string}", async ({ page }, telephone: string) => {
  await expect(
    page.getByRole("banner").getByRole("link", { name: /^Anrufen:/ }),
  ).toHaveAttribute("href", telHref(telephone));
});

Then(
  "the start page shows the address {string}",
  async ({ page }, address: string) => {
    await expect(page.getByRole("main").getByText(address)).toBeVisible();
  },
);

/** The HTML as the server sends it, before any script runs. */
Then(
  "search engines read {string} and the telephone {string}",
  async ({ request }, address: string, telephone: string) => {
    const html = await (await request.get("/")).text();
    const { street, postalCode, city } = parts(address);
    const schemas = [
      ...html.matchAll(
        /<script[^>]*type="application\/ld\+json"[^>]*>(.*?)<\/script>/gs,
      ),
    ].map((match) => JSON.parse(match[1]!));
    expect(schemas).toContainEqual(
      expect.objectContaining({
        "@type": "Restaurant",
        telephone,
        address: expect.objectContaining({
          streetAddress: street,
          postalCode,
          addressLocality: city,
        }),
      }),
    );
    const footer = /<footer.*<\/footer>/s.exec(html)?.[0];
    expect(footer).toContain(street);
    expect(footer).toContain(`href="${telHref(telephone)}"`);
  },
);

Then(
  "AI assistants read {string} and the telephone {string}",
  async ({ request }, address: string, telephone: string) => {
    const text = await (await request.get("/llms.txt")).text();
    expect(text).toContain(`: ${address}\n`);
    expect(text).toContain(`: ${telephone}\n`);
  },
);
