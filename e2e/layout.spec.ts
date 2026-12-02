import { expect, test, type Page } from '@playwright/test';
import {
  ROUTES,
  VIEWPORTS,
  importSamples,
  measureLayout,
  openRoute,
  expectWriter,
  record,
  type LayoutProblem,
} from './support.ts';
// Responsive layout (task 26.1; INT-9.1, INT-9.2, ADS-14.x): at 320, 375, 768, 1280 and 1920 CSS
// pixels there is no horizontal page scrolling except inside table containers, controls are at
// least 44 by 44 CSS pixels, and the Comparison_View stacks below 768 pixels.
async function visitAll(page: Page, touch: boolean): Promise<Record<string, LayoutProblem[]>> {
  const found: Record<string, LayoutProblem[]> = {};
  for (const route of ROUTES) {
    await openRoute(page, route);
    await page.waitForTimeout(250);
    found[route] = await measureLayout(page, touch);
  }
  await openRoute(page, '/cases');
  await page.getByRole('main').locator('a[href*="#/cases/"]').first().click();
  await expect(page.getByRole('main').locator('h1').first()).toBeVisible();
  await page.waitForTimeout(250);
  found['/cases/:id'] = await measureLayout(page, touch);
  await openRoute(page, '/duplicate-candidates');
  await page
    .getByRole('link', { name: /Open the Comparison_View of candidate pair 1/ })
    .first()
    .click();
  await expect(page.getByRole('radio', { name: 'Potential duplicate' })).toBeVisible();
  await page.waitForTimeout(250);
  found['/comparison'] = await measureLayout(page, touch);
  return found;
}
for (const width of VIEWPORTS) {
  test(`layout at ${String(width)} px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: width < 768 ? 700 : 900 });
    await page.goto('/#/import');
    await expectWriter(page);
    await importSamples(page);
    const touch = width <= 768;
    const found = await visitAll(page, touch);
    // Comparison_View stacking: the two record panels sit one above the other below 768 px.
    const panels = page.getByRole('main').locator('div.grid.grid-cols-1 > *');
    const first = await panels.nth(0).boundingBox();
    const second = await panels.nth(1).boundingBox();
    expect(first && second).toBeTruthy();
    if (first && second) {
      if (width < 768) expect(second.y).toBeGreaterThanOrEqual(first.y + first.height - 1);
      else expect(Math.abs(second.y - first.y)).toBeLessThan(4);
    }
    if (width < 1024) {
      await openRoute(page, '/import');
      await page.getByRole('button', { name: 'Menu' }).click();
      found['menu-open'] = await measureLayout(page, touch);
    }
    record(testInfo, `layout-${String(width)}`, found);
    const all = Object.entries(found).flatMap(([route, list]) =>
      list.map((p) => `${route}: ${p.kind} ${p.detail}`),
    );
    expect(all, all.join('\n')).toEqual([]);
  });
}