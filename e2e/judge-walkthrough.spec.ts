import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import {
  SAMPLE_DIR,
  expectWriter,
  openRoute,
  record,
  saveFirstDisposition,
  scanAxe,
} from './support.ts';
// Judge walkthrough (docs/judge-walkthrough.md) in a real browser. Each Playwright test runs in a
// new, isolated browser context, so it starts from an EMPTY Local_Store, as a judge does in a
// fresh private window. The four shipped sample files are imported once each with
// Reference_Date 2026-11-02, in the recommended order. Then the same file is chosen again: the
// repeated-content warning appears, "Cancel import" saves nothing. Every record is invented.

const REFERENCE_DATE = '2026-11-02';

async function importWithDate(page: Page, name: string): Promise<void> {
  await openRoute(page, '/import');
  await page.getByRole('textbox', { name: 'Reference date (Reference_Date)' }).fill(REFERENCE_DATE);
  await page.locator('input[type=file]').setInputFiles(path.join(SAMPLE_DIR, name));
  await page.getByRole('button', { name: 'Import', exact: true }).click();
}

async function expectImported(page: Page, saved: string, screened: string): Promise<void> {
  const main = page.getByRole('main');
  await expect(main.getByText(saved)).toBeVisible({ timeout: 60_000 });
  await expect(main.getByText(/Duplicate screening finished and its result was saved/)).toBeVisible(
    {
      timeout: 60_000,
    },
  );
  await expect(main.getByText(screened, { exact: false })).toBeVisible();
}

test('judge walkthrough: four sample files once each, then a repeated file is warned about', async ({
  page,
  browserName,
}, testInfo) => {
  test.setTimeout(240_000);
  await page.goto('/#/import');
  await expectWriter(page);

  await importWithDate(page, 'duplicate-sample-set-1-first-import.csv');
  await expectImported(
    page,
    'Import saved. Rows read: 16. Cases stored: 16. Cases rejected: 0. Rows that could not be read: 0. Findings: Error 4, Warning 6, Information 92.',
    'Pairs compared: 120. Pairs listed for human review: 7.',
  );
  await importWithDate(page, 'duplicate-sample-set-2-second-import.csv');
  await expectImported(
    page,
    'Import saved. Rows read: 2. Cases stored: 2. Cases rejected: 0. Rows that could not be read: 0. Findings: Error 0, Warning 0, Information 11.',
    'Pairs compared: 33. Pairs listed for human review: 2.',
  );
  await importWithDate(page, 'intake-sample-1-validation-categories.csv');
  await expectImported(
    page,
    'Import saved. Rows read: 3. Cases stored: 3. Cases rejected: 0. Rows that could not be read: 0. Findings: Error 11, Warning 10, Information 11.',
    'Pairs compared: 57. Pairs listed for human review: 0.',
  );
  await importWithDate(page, 'intake-sample-2-privacy-examples.csv');
  await expectImported(
    page,
    'Import saved. Rows read: 3. Cases stored: 2. Cases rejected: 1. Rows that could not be read: 0. Findings: Error 1, Warning 1, Information 0.',
    'Pairs compared: 43. Pairs listed for human review: 4.',
  );
  // Privacy screening: the strong (email-like) row is rejected, the weak (name-like) value is redacted.
  const report = await page.getByRole('main').innerText();
  expect(report).toContain('PRIVACY-STRONG-REJECTED');
  expect(report).toContain('PRIVACY-WEAK-REDACTED');

  await openRoute(page, '/cases');
  const cases = page.getByRole('main');
  await expect(cases.getByText('Stored records: 23.')).toBeVisible();
  const casesText = await cases.innerText();
  expect(casesText).toContain('VAL-0001');
  expect(casesText).toContain('PRV-0001');
  expect(casesText).not.toContain('PRV-0003');
  expect(casesText).not.toContain('not-a-real-person@example.invalid');

  // The same file again: warned about before anything is saved.
  await importWithDate(page, 'duplicate-sample-set-1-first-import.csv');
  const warning = page.getByRole('region', { name: 'The cases in this file were imported before' });
  await expect(warning).toBeVisible({ timeout: 30_000 });
  await expect(warning).toBeFocused();
  await expect(warning).toContainText('The 16 cases this file would store have identical content');
  await expect(warning).toContainText('Earlier import batches with identical case content: 1.');
  await expect(warning.getByRole('table')).toContainText('duplicate-sample-set-1-first-import.csv');
  // axe is not run in Firefox: Firefox 159 crashes the content process during axe analysis of
  // populated pages (documented in docs/accessibility.md). The workflow itself is checked there.
  if (browserName !== 'firefox') {
    const axe = await scanAxe(page);
    record(testInfo, 'axe-repeat-warning', axe);
    expect(axe).toEqual([]);
  }
  await warning.getByRole('button', { name: 'Cancel import' }).click();
  await expect(
    page.getByRole('main').getByText('Import cancelled. Nothing was saved.'),
  ).toBeVisible();
  await expect(warning).toHaveCount(0);
  await openRoute(page, '/cases');
  await expect(page.getByRole('main').getByText('Stored records: 23.')).toBeVisible();

  // A full screening run over the 23 records, then one human disposition.
  await openRoute(page, '/duplicate-candidates');
  await page.getByRole('button', { name: 'Run full screening' }).click();
  await expect(
    page
      .getByRole('main')
      .getByText(/Pairs compared: 253\. Pairs listed for human review: 13\./)
      .first(),
  ).toBeVisible({ timeout: 60_000 });
  await saveFirstDisposition(page);
  await openRoute(page, '/decision-history');
  await expect(page.getByRole('main').getByText(/Decision_Entries: 1/)).toBeVisible();
});

test('repeated file: "Import again as a new batch" stores a second, separate batch', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.goto('/#/import');
  await expectWriter(page);
  await importWithDate(page, 'duplicate-sample-set-2-second-import.csv');
  await expectImported(page, 'Import saved. Rows read: 2.', 'Pairs compared: 1.');
  await importWithDate(page, 'duplicate-sample-set-2-second-import.csv');
  const warning = page.getByRole('region', { name: 'The cases in this file were imported before' });
  await expect(warning).toBeVisible({ timeout: 30_000 });
  await warning.getByRole('button', { name: 'Import again as a new batch' }).click();
  await expectImported(page, 'Import saved. Rows read: 2.', 'Pairs compared: 5.');
  await openRoute(page, '/cases');
  await expect(page.getByRole('main').getByText('Stored records: 4.')).toBeVisible();
});
