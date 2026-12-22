import { expect, type Locator, type Page } from "@playwright/test";

/** The widths of small and common phones. */
const PHONE_WIDTHS = [320, 360, 390];

/** Measures that a button's text stays inside its padding on phones. */
export async function expectLabelInside(page: Page, button: Locator) {
  const before = page.viewportSize();
  for (const width of PHONE_WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    const { box, text } = await button.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const inner = element.getBoundingClientRect();
      const words = range.getBoundingClientRect();
      const rect = ({ left, right, top, bottom }: DOMRect) => ({
        left,
        right,
        top,
        bottom,
      });
      return { box: rect(inner), text: rect(words) };
    });
    const label = `${width} px, ${await button.innerText()}: button ${JSON.stringify(box)}, text ${JSON.stringify(text)}`;
    expect(text.left, label).toBeGreaterThanOrEqual(box.left + 4);
    expect(text.right, label).toBeLessThanOrEqual(box.right - 4);
    expect(text.top, label).toBeGreaterThanOrEqual(box.top);
    expect(text.bottom, label).toBeLessThanOrEqual(box.bottom);
  }
  if (before) await page.setViewportSize(before);
}
