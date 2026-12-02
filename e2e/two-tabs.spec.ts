import { expect, test } from '@playwright/test';
import {
  SAMPLE_FIRST,
  csvFile,
  expectWriter,
  importFile,
  openRoute,
} from './support.ts';
// Two tabs of one browser profile (task 26.1; ADS-20.x): one writer, a read-only second tab, the
// handover offer, and the notice about an operation that was interrupted by closing a tab.
// Stale_Write is covered only by the unit and property tests (tests/property/p42-safe-writes.test.ts):
// it needs a second writer between the read and the write of one operation, which the interface
// cannot produce on demand, so it is NOT TESTED in the browser.
test('one writer, read-only second tab, handover offer and reload', async ({ browser }) => {
  const context = await browser.newContext();
  const a = await context.newPage();
  await a.goto('/#/import');
  await expectWriter(a);
  const b = await context.newPage();
  await b.goto('/#/import');
  await expect(b.getByText('Read-only in this tab').first()).toBeVisible({ timeout: 30_000 });
  await expect(b.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();
  await expect(b.getByRole('main')).toContainText(/exclusive access/i);
  await importFile(a, SAMPLE_FIRST);
  await a.close();
  await expect(
    b.getByText('Editing is now available in this tab. Reload data and enable editing?'),
  ).toBeVisible({ timeout: 30_000 });
  await b.getByRole('button', { name: 'Reload data and enable editing' }).click();
  await expectWriter(b);
  await expect(b.getByRole('button', { name: 'Import', exact: true })).toBeEnabled();
  await openRoute(b, '/cases');
  await expect(b.getByRole('main').locator('a[href*="#/cases/"]').first()).toBeVisible();
  await context.close();
});
test('closing the writer tab during a screening run leaves a notice in the next writer tab', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const context = await browser.newContext();
  const a = await context.newPage();
  await a.goto('/#/import');
  await expectWriter(a);
  const b = await context.newPage();
  await b.goto('/#/import');
  await expect(b.getByText('Read-only in this tab').first()).toBeVisible({ timeout: 30_000 });
  await a.locator('input[type=file]').setInputFiles(csvFile(500));
  await a.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(a.locator('section[aria-busy=true]')).toBeVisible({ timeout: 60_000 });
  // Close only after the screening run has written its 'started' marker. Before that marker the
  // run has stored nothing, so there is nothing to report; the timing differs between engines.
  await expect
    .poll(
      () =>
        a.evaluate(
          () =>
            new Promise<boolean>((resolve) => {
              const req = indexedDB.open('pnssf');
              req.onerror = () => resolve(false);
              req.onsuccess = () => {
                const db = req.result;
                const all = db
                  .transaction('operations', 'readonly')
                  .objectStore('operations')
                  .getAll();
                all.onsuccess = () => {
                  db.close();
                  resolve(
                    (all.result as { kind: string; status: string }[]).some(
                      (m) => m.kind === 'screening-run' && m.status === 'started',
                    ),
                  );
                };
                all.onerror = () => {
                  db.close();
                  resolve(false);
                };
              };
            }),
        ),
      { timeout: 60_000 },
    )
    .toBe(true);
  await a.close({ runBeforeUnload: false });
  await b.getByRole('button', { name: 'Reload data and enable editing' }).click({ timeout: 60_000 });
  await expectWriter(b);
  await expect(b.getByText('Operations that were not saved')).toBeVisible({ timeout: 30_000 });
  await b.getByRole('button', { name: 'Acknowledge this notice' }).first().click();
  await expect(b.getByText(/The notice was acknowledged/).first()).toBeVisible();
  await context.close();
});