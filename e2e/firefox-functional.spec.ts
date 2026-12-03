import { expect, test } from '@playwright/test';
import { SAMPLE_FIRST, SAMPLE_SECOND, expectWriter, focusIsVisible, importFile, openRoute } from './support.ts';
// Firefox functional verification (automated substitute for a manual checklist). It covers the
// ordinary workflow with keyboard actions and layout measurements. It does NOT run the populated
// axe scan, which crashes Firefox (see docs/accessibility.md, Known issues). That test stays in
// app.spec.ts and is unchanged.
test.beforeEach(({ browserName }) => {
  test.skip(browserName !== 'firefox', 'Firefox functional verification');
});
test('Firefox functional workflow: import, comparison, keyboard disposition, history, 375 px layout', async ({
  page,
}) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/import');
  await expectWriter(page);

  // 1. Import both supplied synthetic files, each with its automatic screening.
  await importFile(page, SAMPLE_FIRST);
  await importFile(page, SAMPLE_SECOND);
  await expect(page.getByRole('main').getByText(/Import saved\. Rows read: 2\b/).first()).toBeVisible();

  // 2. Open the duplicate-candidate Comparison View by keyboard from the candidate list.
  await openRoute(page, '/duplicate-candidates');
  const open = page.getByRole('link', { name: /Open the Comparison_View of candidate pair 1/ }).first();
  await open.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Compare two records', level: 1 })).toBeVisible();

  // 3. Both records and the comparison information are shown.
  const main = page.getByRole('main');
  await expect(main.getByText('Record A (lower Record_ID)').first()).toBeVisible();
  await expect(main.getByText('Record B (higher Record_ID)').first()).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Potential duplicate' })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Not a duplicate' })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Insufficient information' })).toBeVisible();

  // 4. Keyboard navigation with visible focus: Tab walks the form and each stop shows an outline.
  const radio = page.getByRole('radio', { name: 'Potential duplicate' });
  // Reach the form with Tab key presses only. Script focus does not show a focus outline in Firefox
  // until keyboard input has happened, so the walk starts from the keyboard.
  let presses = 0;
  while (!(await radio.evaluate((el) => el === document.activeElement)) && presses < 80) {
    await page.keyboard.press('Tab');
    presses += 1;
  }
  expect(presses, 'keyboard reached the Potential duplicate radio').toBeLessThan(80);
  const focusStates: string[] = [];
  let focusOk = true;
  for (let k = 0; k < 8; k += 1) {

    const state = await focusIsVisible(page);
    focusStates.push(state.detail);
    if (!state.ok) focusOk = false;
    await page.keyboard.press('Tab');
  }
  expect(focusOk, focusStates.join(' | ')).toBe(true);

  // 5. Select a disposition and save it with fictional reviewer information, by keyboard.
  await radio.focus();
  await page.keyboard.press('Space');
  await expect(radio).toBeChecked();
  await page.getByLabel('Fictional reviewer identity').focus();
  await page.keyboard.type('Reviewer ONE');
  await page.getByLabel('Rationale').focus();
  await page.keyboard.type('invented rationale for the Firefox functional check');
  await page.getByRole('button', { name: 'Save disposition' }).focus();
  await page.keyboard.press('Enter');
  await expect(main.getByText(/The disposition was saved/)).toBeVisible();

  // 6. The saved disposition appears in Decision history.
  await openRoute(page, '/decision-history');
  await expect(main.getByText(/Decision_Entries: 1\b/)).toBeVisible();
  await expect(main.getByText('Potential duplicate').first()).toBeVisible();

  // 7. At 375 px the pages have no horizontal overflow of the page itself.
  await page.setViewportSize({ width: 375, height: 800 });
  const overflow: Record<string, number> = {};
  for (const route of ['/duplicate-candidates', '/decision-history']) {
    await openRoute(page, route);
    await page.waitForTimeout(250);
    overflow[route] = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  }
  await openRoute(page, '/duplicate-candidates');
  await page
    .getByRole('link', { name: /Open the Comparison_View of candidate pair 1/ })
    .first()
    .click();
  await expect(page.getByRole('radio', { name: 'Potential duplicate' })).toBeVisible();
  await page.waitForTimeout(250);
  overflow['/comparison'] = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  for (const [route, extra] of Object.entries(overflow)) {
    expect(extra, `${route} overflows by ${String(extra)} px`).toBeLessThanOrEqual(0);
  }
});