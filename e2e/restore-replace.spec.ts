import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import {
  SAMPLE_FIRST,
  SAMPLE_SECOND,
  expectWriter,
  importFile,
  openRoute,
  saveFirstDisposition,
  scanAxe,
} from './support.ts';
// The demonstration failure scenario in a real browser (owner-authorised recovery workflow;
// docs/restore-replace.md). Each browser context is a separate, isolated browser profile:
// - profile A holds the intended dataset (18 cases in 2 import batches, one decision) and makes a
//   Local_Backup of it;
// - profile B holds an incorrect dataset (the second sample file imported twice: 20 cases in 3
//   import batches, with a different decision).
// The backup is then used in profile B: the additive mode is previewed and cancelled, the
// replacement is previewed, cancelled, and finally confirmed with the keyboard only. Every record is
// invented. No real browser profile of the user is touched.
const HISTORY = 'Previously Imported Files';
async function expectTotals(page: Page, batches: number, cases: number): Promise<void> {
  await openRoute(page, '/import');
  await expect(page.getByRole('region', { name: HISTORY, exact: true })).toContainText(
    `Recorded import batches: ${String(batches)}. Stored cases in these batches: ${String(cases)}.`,
    { timeout: 30_000 },
  );
}
async function expectDecisionHistory(page: Page, reviewer: string, absent: string): Promise<void> {
  await openRoute(page, '/decision-history');
  await expect(page.getByRole('main').getByText(/Decision_Entries: 1/)).toBeVisible();
  await expect(page.getByRole('main')).toContainText(reviewer);
  await expect(page.getByRole('main')).not.toContainText(absent);
}

test('replace the local demonstration dataset from a backup: 20 cases in 3 batches become exactly 18 in 2', async ({
  page,
  browser,
  browserName,
}, testInfo) => {
  test.setTimeout(420_000);
  // Profile A: the intended dataset and its backup.
  await page.goto('/#/import');
  await expectWriter(page);
  await importFile(page, SAMPLE_FIRST);
  await importFile(page, SAMPLE_SECOND);
  await saveFirstDisposition(page);
  await expectTotals(page, 2, 18);
  await openRoute(page, '/local-data');
  const dir = path.resolve('test-results', `replace-${testInfo.project.name}`);
  mkdirSync(dir, { recursive: true });
  const waiting = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Create local backup' }).click();
  const download = await waiting;
  const backupPath = path.join(dir, download.suggestedFilename());
  await download.saveAs(backupPath);

  // Profile B: the incorrect dataset with the accidental repeated import.
  const context = await browser.newContext();
  const b = await context.newPage();
  await b.goto('/#/import');
  await expectWriter(b);
  await importFile(b, SAMPLE_FIRST);
  await importFile(b, SAMPLE_SECOND);
  await b.locator('input[type=file]').setInputFiles(SAMPLE_SECOND);
  await b.getByRole('button', { name: 'Import', exact: true }).click();
  const warning = b.getByRole('region', { name: 'The cases in this file were imported before' });
  await expect(warning).toBeVisible({ timeout: 30_000 });
  await warning.getByRole('button', { name: 'Import again as a new batch' }).click();
  await expect(
    b.getByRole('main').getByText(/Duplicate screening finished and its result was saved/),
  ).toBeVisible({ timeout: 60_000 });
  await expectTotals(b, 3, 20);
  await openRoute(b, '/duplicate-candidates');
  await b
    .getByRole('link', { name: /Open the Comparison_View of candidate pair 1/ })
    .first()
    .click();
  await b.getByRole('radio', { name: 'Not a duplicate' }).check();
  await b.getByLabel('Fictional reviewer identity').fill('Reviewer TWO');
  await b.getByLabel('Rationale').fill('invented rationale in the incorrect dataset');
  await b.getByRole('button', { name: 'Save disposition' }).click();
  await expect(b.getByRole('main').getByText(/The disposition was saved/)).toBeVisible();

  await openRoute(b, '/local-data');
  const panel = b.locator('[data-restore-panel]');
  const addMode = panel.getByRole('radio', { name: 'Add missing records from backup' });
  const replaceMode = panel.getByRole('radio', {
    name: 'Replace local demonstration dataset from backup',
  });
  // No mode is preselected, and both consequences are shown before any choice.
  await expect(addMode).not.toBeChecked();
  await expect(replaceMode).not.toBeChecked();
  await expect(panel).toContainText('It cannot remove accidental imports.');
  await expect(panel).toContainText('Needs a separate confirmation: you must type REPLACE.');
  await panel.getByLabel('Backup file').setInputFiles(backupPath);
  await panel.getByRole('button', { name: 'Check backup file' }).click();
  await expect(panel).toContainText('Choose a restore mode first. Nothing was checked or stored.');

  // Additive mode: shows stored-now and added counts, and is cancelled.
  await addMode.check();
  await panel.getByLabel('Backup file').setInputFiles(backupPath);
  await panel.getByRole('button', { name: 'Check backup file' }).click();
  await expect(panel.getByRole('heading', { name: 'Restore preview' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(panel).toContainText(
    'Stored now: 20 cases in 3 import batches. This restore adds 18 cases and 2 import batches. Afterwards: 38 cases in 5 import batches.',
  );
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await expect(panel).toContainText('Cancelled. Nothing was stored or changed.');
  await expect(panel.getByRole('button', { name: 'Confirm restore' })).toHaveCount(0);

  // Replacement mode: preview, cancel; nothing changed.
  await replaceMode.check();
  await panel.getByLabel('Backup file').setInputFiles(backupPath);
  await panel.getByRole('button', { name: 'Check backup file' }).click();
  await expect(panel.getByRole('heading', { name: 'Replacement preview' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(panel).toContainText('Stored now: 20 cases in 3 import batches.');
  await expect(panel).toContainText('After replacement: 18 cases in 2 import batches.');
  const replaceButton = panel.getByRole('button', { name: 'Replace local data now' });
  await expect(replaceButton).toBeDisabled();
  const typed = panel.getByRole('textbox', { name: 'Type REPLACE to confirm the replacement' });
  await typed.fill('replace');
  await expect(replaceButton).toBeDisabled();
  if (browserName !== 'firefox') {
    // Accessibility scan of the page with the replacement preview open.
    expect(await scanAxe(b)).toEqual([]);
  }
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await expect(panel).toContainText('Cancelled. Nothing was stored or changed.');
  await expectTotals(b, 3, 20);
  await expectDecisionHistory(b, 'Reviewer TWO', 'Reviewer ONE');

  // Replacement with the keyboard only (choosing the file needs the browser's file dialog, which a
  // test cannot drive, so the file is set directly).
  await openRoute(b, '/local-data');
  await b.getByRole('button', { name: 'Create local backup' }).focus();
  await b.keyboard.press('Tab');
  await expect(addMode).toBeFocused();
  await b.keyboard.press('ArrowDown');
  await expect(replaceMode).toBeChecked();
  await expect(replaceMode).toBeFocused();
  await b.keyboard.press('Tab');
  const fileInput = panel.getByLabel('Backup file');
  await expect(fileInput).toBeFocused();
  await fileInput.setInputFiles(backupPath);
  await b.keyboard.press('Tab');
  await expect(panel.getByRole('button', { name: 'Check backup file' })).toBeFocused();
  await b.keyboard.press('Enter');
  await expect(panel.getByRole('heading', { name: 'Replacement preview' })).toBeVisible({
    timeout: 30_000,
  });
  await b.keyboard.press('Tab');
  await expect(typed).toBeFocused();
  await b.keyboard.type('REPLACE');
  await expect(replaceButton).toBeEnabled();
  await b.keyboard.press('Tab');
  await expect(replaceButton).toBeFocused();
  await b.keyboard.press('Enter');
  await expect(panel.getByText(/Replacement complete\./)).toBeVisible({ timeout: 60_000 });
  await expect(panel).toContainText(
    'The 20 cases in 3 import batches that were stored before have been replaced. The stored data is now exactly the backup dataset, unchanged: 18 cases in 2 import batches',
  );

  // Exactly the backup dataset: 2 batches, 18 cases, and only the backup's decision.
  await expectTotals(b, 2, 18);
  await expectDecisionHistory(b, 'Reviewer ONE', 'Reviewer TWO');

  // Refresh, then reopen the browser profile in a new page: the replaced dataset stays.
  await b.reload();
  await expectWriter(b);
  await expectTotals(b, 2, 18);
  await b.close();
  const reopened = await context.newPage();
  await reopened.goto('/#/import');
  await expectWriter(reopened);
  await expectTotals(reopened, 2, 18);
  await expectDecisionHistory(reopened, 'Reviewer ONE', 'Reviewer TWO');
  await context.close();
  // Profile A was never changed.
  await expectTotals(page, 2, 18);
});

test('a corrupted backup file in replacement mode is refused and changes nothing', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.goto('/#/import');
  await expectWriter(page);
  await importFile(page, SAMPLE_FIRST);
  await expectTotals(page, 1, 16);
  await openRoute(page, '/local-data');
  const panel = page.locator('[data-restore-panel]');
  await panel
    .getByRole('radio', { name: 'Replace local demonstration dataset from backup' })
    .check();
  await panel.getByLabel('Backup file').setInputFiles({
    name: 'not-a-backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"this":"is not a backup"}', 'utf8'),
  });
  await panel.getByRole('button', { name: 'Check backup file' }).click();
  await expect(panel.getByText('Restore refused. Nothing was stored.')).toBeVisible({
    timeout: 30_000,
  });
  await expect(panel.getByRole('button', { name: 'Replace local data now' })).toHaveCount(0);
  await expectTotals(page, 1, 16);
});
