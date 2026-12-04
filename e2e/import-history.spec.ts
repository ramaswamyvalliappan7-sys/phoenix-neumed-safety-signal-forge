import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { SAMPLE_DIR, expectWriter, measureLayout, openRoute, record, scanAxe } from './support.ts';
// "Previously Imported Files" on the Import page in a real browser. Each test runs in a new,
// isolated browser context, so it starts from an empty Local_Store. Every record is invented.

const REFERENCE_DATE = '2026-11-02';

async function importSample(page: Page, name: string): Promise<void> {
  await page.getByRole('textbox', { name: 'Reference date (Reference_Date)' }).fill(REFERENCE_DATE);
  await page.locator('input[type=file]').setInputFiles(path.join(SAMPLE_DIR, name));
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(
    page.getByRole('main').getByText(/Duplicate screening finished and its result was saved/),
  ).toBeVisible({ timeout: 60_000 });
}

function history(page: Page) {
  return page.getByRole('region', { name: 'Previously Imported Files', exact: true });
}

async function expectTotals(page: Page, batches: number, cases: number): Promise<void> {
  await expect(history(page)).toContainText(
    `Recorded import batches: ${String(batches)}. Stored cases in these batches: ${String(cases)}.`,
  );
}

/**
 * The stored file name of each row, newest first, read from the DOM in the page. In Firefox 159
 * a chained Playwright locator read here (allInnerTexts/allTextContents under getByRole) crashed
 * the content process in 3 of 3 runs, like the documented Firefox axe crash (docs/accessibility.md);
 * a plain DOM read passed. The assertion itself is unchanged.
 */
async function fileColumn(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('[data-import-history] tbody tr th > span:first-child')].map(
      (span) => span.textContent ?? '',
    ),
  );
}

test('import history: four files, cancelled repeat, navigation and reload', async ({
  page,
  browserName,
}, testInfo) => {
  test.setTimeout(240_000);
  await page.goto('/#/import');
  await expectWriter(page);
  await expect(history(page)).toContainText('No file has been imported in this browser yet.');

  await importSample(page, 'duplicate-sample-set-1-first-import.csv');
  await expectTotals(page, 1, 16);
  await importSample(page, 'duplicate-sample-set-2-second-import.csv');
  await expectTotals(page, 2, 18);
  await importSample(page, 'intake-sample-1-validation-categories.csv');
  await expectTotals(page, 3, 21);
  await importSample(page, 'intake-sample-2-privacy-examples.csv');
  await expectTotals(page, 4, 23);
  await expect(page.getByRole('main').getByText(/Cases stored: 2\. Cases rejected: 1\./)).toBeVisible();
  const files = await fileColumn(page);
  expect(files.map((text) => text.trim())).toEqual([
    'intake-sample-2-privacy-examples.csv',
    'intake-sample-1-validation-categories.csv',
    'duplicate-sample-set-2-second-import.csv',
    'duplicate-sample-set-1-first-import.csv',
  ]);
  await expect(history(page).locator('tbody tr').nth(3)).toContainText('16');

  // Identical content again, cancelled: no additional batch.
  await page.locator('input[type=file]').setInputFiles(
    path.join(SAMPLE_DIR, 'duplicate-sample-set-1-first-import.csv'),
  );
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  const warning = page.getByRole('region', { name: 'The cases in this file were imported before' });
  await expect(warning).toBeVisible({ timeout: 30_000 });
  await warning.getByRole('button', { name: 'Cancel import' }).click();
  await expect(page.getByRole('main').getByText('Import cancelled. Nothing was saved.')).toBeVisible();
  await expectTotals(page, 4, 23);

  if (browserName !== 'firefox') {
    const axe = await scanAxe(page);
    record(testInfo, 'axe-import-history', axe);
    expect(axe).toEqual([]);
  }

  await openRoute(page, '/cases');
  await openRoute(page, '/import');
  await expectTotals(page, 4, 23);

  await page.reload();
  await expect(page.getByRole('main').locator('h1').first()).toBeVisible();
  await expectTotals(page, 4, 23);
  expect(await history(page).locator('tbody tr').count()).toBe(4);
});

for (const width of [320, 375, 768] as const) {
  test(`import history layout at ${String(width)} px`, async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/#/import');
    await expectWriter(page);
    await importSample(page, 'duplicate-sample-set-1-first-import.csv');
    await importSample(page, 'duplicate-sample-set-2-second-import.csv');
    await expectTotals(page, 2, 18);
    await history(page).scrollIntoViewIfNeeded();
    const problems = await measureLayout(page, true);
    record(testInfo, `import-history-layout-${String(width)}`, problems);
    expect(problems.map((p) => `${p.kind} ${p.detail}`)).toEqual([]);
    const box = await history(page).boundingBox();
    expect(box).toBeTruthy();
    if (box) expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
  });
}