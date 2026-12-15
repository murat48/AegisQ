import { expect, type Page } from "@playwright/test";
import path from "node:path";

export const SHOTS = path.resolve(__dirname, "../../docs/screenshots");

export const VIEWPORTS = {
  mobile: { width: 375, height: 812 },
  tablet: { width: 768, height: 1024 },
  desktop: { width: 1440, height: 900 },
} as const;

/** Fails if the document is wider than the viewport (horizontal scrolling). */
export async function expectNoHorizontalOverflow(page: Page, where: string) {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll, `horizontal overflow on ${where}: scrollWidth ${scroll} > clientWidth ${client}`).toBeLessThanOrEqual(client);
}

export async function shot(page: Page, name: string, fullPage = true) {
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage });
}

/**
 * Fails if visible items in the app top bar overlap horizontally. A [data-header-slot]
 * is measured by its content (which may overflow the slot); a [data-header-group] by its children.
 */
export async function expectHeaderItemsDoNotOverlap(page: Page, where: string) {
  const boxes = await page.evaluate(() => {
    const header = document.querySelector("header");
    if (!header) return [];
    const items = Array.from(header.children).flatMap((el) => {
      if (el.hasAttribute("data-header-group")) return Array.from(el.children);
      if (el.hasAttribute("data-header-slot")) return el.firstElementChild ? [el.firstElementChild] : [];
      return [el];
    });
    return items
      .map((el) => ({ r: el.getBoundingClientRect(), label: el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 30) ?? el.tagName }))
      .filter(({ r }) => r.width > 0 && r.height > 0)
      .map(({ r, label }) => ({ left: r.left, right: r.right, label }));
  });
  expect(boxes.length, `no header items found on ${where}`).toBeGreaterThan(2);
  const sorted = boxes.sort((a, b) => a.left - b.left);
  for (let i = 1; i < sorted.length; i++) {
    expect(sorted[i].left, `header overlap on ${where}: "${sorted[i - 1].label}" and "${sorted[i].label}"`).toBeGreaterThanOrEqual(sorted[i - 1].right - 0.5);
  }
}
