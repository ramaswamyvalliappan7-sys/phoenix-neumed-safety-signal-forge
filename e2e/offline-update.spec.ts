import { expect, test, type Page } from '@playwright/test';
import {
  SAMPLE_FIRST,
  SAMPLE_SECOND,
  expectWriter,
  importFile,
  openRoute,
  record,
  saveFirstDisposition,
} from './support.ts';
// Offline use and application update (task 26.1; ADS-15.4 to ADS-15.11). Limits: the browser
// decides whether a service worker runs. Playwright offline mode is an emulation of the network
// and is not the same as a device in aeroplane mode.
async function waitForOfflineReady(page: Page): Promise<string[]> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect
    .poll(
      async () =>
        page.evaluate(async () => {
          const names = await caches.keys();
          let count = 0;
          for (const name of names) count += (await (await caches.open(name)).keys()).length;
          return count;
        }),
      { timeout: 30_000 },
    )
    .toBeGreaterThan(10);
  return page.evaluate(() => caches.keys());
}
async function coreSummary(page: Page): Promise<Record<string, string>> {
  const main = page.getByRole('main');
  const saved = (await main.getByText(/Import saved\. Rows read/).first().innerText()).trim();
  const screening = (
    await main.getByText(/Duplicate screening finished and its result was saved/).first().innerText()
  )
    .replace(/Screening_Run ID: \S+\./, '')
    .trim();
  return { saved, screening };
}
test('Core_Operations give the same result online and offline', async ({ browser, browserName }, testInfo) => {
  const online = await browser.newContext();
  const onlinePage = await online.newPage();
  await onlinePage.goto('/#/import');
  await expectWriter(onlinePage);
  await importFile(onlinePage, SAMPLE_FIRST);
  const onlineResult = await coreSummary(onlinePage);
  await online.close();
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/');
  const cacheNames = await waitForOfflineReady(page);
  await context.setOffline(true);
  const fromNetwork: string[] = [];
  page.on('requestfinished', (request) => {
    if (!request.url().includes('localhost')) fromNetwork.push(request.url());
  });
  await page.reload();
  await expect(page.getByRole('banner')).toContainText(/synthetic/i);
  await expect(page.getByRole('status', { name: 'Connection status' })).toContainText(/Offline/);
  await page.goto('/#/import');
  await expectWriter(page);
  await importFile(page, SAMPLE_FIRST);
  const offlineResult = await coreSummary(page);
  expect(offlineResult).toEqual(onlineResult);
  await page.goto('/#/validation');
  await page.getByRole('button', { name: 'Run validation on all cases' }).click();
  await expect(page.getByRole('main').getByText(/Validation run saved/).first()).toBeVisible({ timeout: 30_000 });
  await importFile(page, SAMPLE_SECOND);
  await saveFirstDisposition(page);
  await openRoute(page, '/decision-history');
  await expect(page.getByRole('main').getByText(/Decision_Entries: 1/)).toBeVisible();
  await openRoute(page, '/local-data');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Create local backup' }).click();
  expect((await download).suggestedFilename().length).toBeGreaterThan(0);
  record(testInfo, 'offline', { browserName, cacheNames, onlineResult, offlineResult, externalRequests: fromNetwork });
  expect(fromNetwork).toEqual([]);
  await context.close();
});
test('a rebuilt service worker is offered, never activated without a click, and keeps data', async ({
  browser,
  browserName,
}, testInfo) => {
  const { createServer } = await import('node:http');
  const { cpSync, mkdtempSync, readFileSync, appendFileSync, existsSync, statSync } = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pnssf-e2e-'));
  cpSync(path.resolve('dist'), dir, { recursive: true });
  const types: Record<string, string> = {
    '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
    '.webmanifest': 'application/manifest+json', '.csv': 'text/csv', '.md': 'text/markdown',
    '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml',
  };
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    let file = path.join(dir, decodeURIComponent(url.pathname));
    if (!file.startsWith(dir)) { response.writeHead(403).end(); return; }
    if (existsSync(file) && statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!existsSync(file)) { response.writeHead(404).end(); return; }
    response.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    response.end(readFileSync(file));
  });
  await new Promise<void>((resolve) => server.listen(0, 'localhost', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  const origin = `http://localhost:${String(port)}`;
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.goto(`${origin}/#/import`);
    await expectWriter(page);
    await waitForOfflineReady(page);
    // Without clientsClaim the first page load is not controlled; a reload puts it under the worker.
    await page.reload();
    await expect
      .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
      .toBe(true);
    await expectWriter(page);
    await importFile(page, SAMPLE_FIRST);
    // "Rebuild": change the service worker file so the browser sees a new version.
    appendFileSync(path.join(dir, 'sw.js'), `\n// rebuilt for the update test ${String(Date.now())}\n`);
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      await registration?.update();
    });
    const notice = page.getByRole('region', { name: 'Application update' });
    await expect(notice).toBeVisible({ timeout: 30_000 });
    await expect(notice).toContainText('A new version is available');
    // Not activated yet: a waiting worker exists and the page still has the old controller.
    const state = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      return { waiting: registration?.waiting !== null, installing: registration?.installing != null };
    });
    expect(state.waiting).toBe(true);
    await notice.getByRole('button', { name: 'Not now' }).click();
    await expect(notice).toHaveCount(0);
    await page.reload();
    await expect(notice).toBeVisible({ timeout: 30_000 });
    await notice.getByRole('button', { name: 'Load new version' }).click();
    await expect(page.getByRole('banner')).toContainText(/synthetic/i);
    await expect(notice).toHaveCount(0, { timeout: 30_000 });
    await openRoute(page, '/cases');
    await expect(page.getByRole('main').locator('a[href*="#/cases/"]').first()).toBeVisible();
    record(testInfo, 'update', { browserName, result: 'notice shown, Not now hides it, Load new version activates, stored cases kept' });
  } finally {
    await context.close();
    server.close();
  }
});
