import { expect, test } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  SAMPLE_FIRST,
  SAMPLE_SECOND,
  expectWriter,
  importFile,
  importSamples,
  openRoute,
  record,
  saveFirstDisposition,
} from './support.ts';
// Critical workflows (task 26.1): import and validation, screening and candidate review,
// Decision history, backup, restore, CSV exports and the Local data page.
test('import, validation, screening and candidate review', async ({ page }, testInfo) => {
  await page.goto('/#/import');
  await expectWriter(page);
  await importFile(page, SAMPLE_FIRST);
  await expect(page.getByRole('main').getByText(/Findings: Error/).first()).toBeVisible();
  await importFile(page, SAMPLE_SECOND);
  await openRoute(page, '/cases');
  await expect(page.getByRole('main').locator('a[href*="#/cases/"]').first()).toBeVisible();
  await openRoute(page, '/batches');
  await expect(page.getByRole('main').locator('tbody tr, li').first()).toBeVisible();
  await openRoute(page, '/validation');
  await page.getByRole('button', { name: 'Run validation on all cases' }).click();
  await expect(page.getByRole('main').getByText(/Validation run saved/).first()).toBeVisible({
    timeout: 60_000,
  });
  await openRoute(page, '/duplicate-candidates');
  await expect(
    page.getByRole('link', { name: /Open the Comparison_View of candidate pair 1/ }).first(),
  ).toBeVisible();
  const candidateText = await page.getByRole('main').innerText();
  record(testInfo, 'candidates-text-length', { length: candidateText.length });
  await page.getByRole('button', { name: 'Run full screening' }).click();
  await expect(
    page.getByRole('main').getByText(/Full screening run finished and its result was saved/).first(),
  ).toBeVisible({ timeout: 60_000 });
});
test('privacy refusal: a file with a strong identifier pattern is not stored as is', async ({
  page,
}) => {
  await page.goto('/#/import');
  await expectWriter(page);
  await page
    .locator('input[type=file]')
    .setInputFiles(path.resolve('public/samples/intake-sample-2-privacy-examples.csv'));
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByRole('main').getByText(/Import saved|Nothing was stored|rejected/i).first()).toBeVisible({
    timeout: 30_000,
  });
  const text = await page.getByRole('main').innerText();
  expect(text).toMatch(/privacy|redact/i);
});
test('Decision history, CSV exports, backup and restore', async ({ page, browser }, testInfo) => {
  await page.goto('/#/import');
  await expectWriter(page);
  await importSamples(page);
  await saveFirstDisposition(page);
  await openRoute(page, '/decision-history');
  await expect(page.getByRole('main').getByText(/Decision_Entries: 1/)).toBeVisible();
  await openRoute(page, '/local-data');
  const dir = path.resolve('test-results', `downloads-${testInfo.project.name}`);
  mkdirSync(dir, { recursive: true });
  const exports: Record<string, string> = {
    'Export validation report as CSV': 'validation',
    'Export candidate list as CSV': 'candidates',
    'Export decision history as CSV': 'decisions',
  };
  const exported: Record<string, number> = {};
  for (const [button, key] of Object.entries(exports)) {
    const waiting = page.waitForEvent('download');
    await page.getByRole('button', { name: button }).click();
    const download = await waiting;
    expect(download.suggestedFilename()).toMatch(/\.csv$/);
    const file = path.join(dir, download.suggestedFilename());
    await download.saveAs(file);
    const body = readFileSync(file, 'utf8');
    expect(body.length).toBeGreaterThan(20);
    exported[key] = body.split('\n').length;
  }
  record(testInfo, 'export-line-counts', exported);
  const backupWait = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Create local backup' }).click();
  const backup = await backupWait;
  const backupPath = path.join(dir, backup.suggestedFilename());
  await backup.saveAs(backupPath);
  await expect(page.getByText(/Backup started/).first()).toBeVisible();
  // Restore into a new, empty browser profile.
  const context = await browser.newContext();
  const other = await context.newPage();
  await other.goto('/#/local-data');
  await expectWriter(other);
  await other.getByRole('radio', { name: 'Add missing records from backup' }).check();
  await other.getByLabel('Backup file').setInputFiles(backupPath);
  await other.getByRole('button', { name: 'Check backup file' }).click();
  await expect(other.getByRole('heading', { name: 'Restore preview' })).toBeVisible({ timeout: 30_000 });
  await other.getByRole('button', { name: 'Confirm restore' }).click();
  await expect(other.getByText(/Restore complete/).first()).toBeVisible({ timeout: 30_000 });
  await openRoute(other, '/decision-history');
  await expect(other.getByRole('main').getByText(/Decision_Entries: 1/)).toBeVisible();
  await openRoute(other, '/cases');
  await expect(other.getByRole('main').locator('a[href*="#/cases/"]').first()).toBeVisible();
  await context.close();
});
test('a corrupted backup file is refused and stores nothing', async ({ page }, testInfo) => {
  const dir = path.resolve('test-results', `downloads-${testInfo.project.name}`);
  mkdirSync(dir, { recursive: true });
  await page.goto('/#/local-data');
  await expectWriter(page);
  await page.getByLabel('Backup file').setInputFiles({
    name: 'not-a-backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"this":"is not a backup"}', 'utf8'),
  });
  await page.getByRole('radio', { name: 'Add missing records from backup' }).check();
  await page.getByRole('button', { name: 'Check backup file' }).click();
  await expect(page.getByRole('main').getByText(/could not|cannot|refused|not a/i).first()).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole('button', { name: 'Confirm restore' })).toHaveCount(0);
});
test('Local data page explains storage and has no delete-all control', async ({ page }) => {
  await openRoute(page, '/local-data');
  await expect(page.getByRole('main')).toContainText(/this browser/i);
  await expect(page.getByRole('button', { name: /delete all|erase|clear all/i })).toHaveCount(0);
});
test('sample files are served from the application', async ({ request }) => {
  for (const file of [SAMPLE_FIRST, SAMPLE_SECOND]) {
    const response = await request.get(`/samples/${path.basename(file)}`);
    expect(response.ok()).toBe(true);
  }
});