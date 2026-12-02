import { expect, test } from '@playwright/test';
import os from 'node:os';
import { csvFile, expectWriter, record } from './support.ts';
// 500-record scenario (task 26.1; ADS-14.x): a full import and automatic screening run of 500
// invented records in Chromium, once without throttling and once with the CPU slowed 4 times
// (Chrome DevTools Protocol CPU throttling; an emulation, not a real low-end phone).
// Only completion is asserted. The measured values are recorded in test-results/measurements.
for (const rate of [1, 4]) {
  test(`500 records, CPU throttling ${String(rate)}x`, async ({ browser, browserName }, testInfo) => {
    test.skip(browserName !== 'chromium', 'Main-thread task measurement uses Chromium only');
    test.setTimeout(900_000);
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.addInitScript(() => {
      const tasks: number[] = [];
      (window as unknown as { __longTasks: number[] }).__longTasks = tasks;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) tasks.push(entry.duration);
      }).observe({ type: 'longtask', buffered: true });
    });
    await page.goto('/#/import');
    await expectWriter(page);
    const client = await context.newCDPSession(page);
    await client.send('Emulation.setCPUThrottlingRate', { rate });
    await page.locator('input[type=file]').setInputFiles(csvFile(500));
    const started = Date.now();
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(page.getByRole('main').getByText(/Import saved\. Rows read: 500/)).toBeVisible({
      timeout: 600_000,
    });
    const importedAt = Date.now();
    const finished = page
      .getByRole('main')
      .getByText(/Duplicate screening finished and its result was saved/);
    await expect(finished).toBeVisible({ timeout: 800_000 });
    const doneAt = Date.now();
    const tasks = await page.evaluate(
      () => (window as unknown as { __longTasks: number[] }).__longTasks,
    );
    const screeningText = await finished.first().innerText();
    const result = {
      browser: `Chromium ${browser.version()}`,
      cpuThrottlingRate: rate,
      records: 500,
      importMs: importedAt - started,
      screeningAfterImportMs: doneAt - importedAt,
      totalMs: doneAt - started,
      longTaskCount: tasks.length,
      longestMainThreadTaskMs: tasks.length === 0 ? 0 : Math.round(Math.max(...tasks)),
      screeningText: screeningText.replace(/Screening_Run ID: \S+\./, '').slice(0, 200),
      machine: {
        platform: `${os.platform()} ${os.release()}`,
        cpu: os.cpus()[0]?.model ?? 'unknown',
        logicalCores: os.cpus().length,
        memoryGiB: Math.round(os.totalmem() / 2 ** 30),
        node: process.version,
        playwrightWorkers: 'other test files may run in parallel and add load',
      },
    };
    record(testInfo, `performance-${String(rate)}x`, result);
    console.log(JSON.stringify(result));
    await context.close();
  });
}