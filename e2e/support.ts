import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
// Shared helpers of the end-to-end suite (task 26.1). Every record used here is invented.

export const SAMPLE_DIR = path.resolve('public/samples');
export const SAMPLE_FIRST = path.join(SAMPLE_DIR, 'duplicate-sample-set-1-first-import.csv');
export const SAMPLE_SECOND = path.join(SAMPLE_DIR, 'duplicate-sample-set-2-second-import.csv');
export const VIEWPORTS = [320, 375, 768, 1280, 1920] as const;
export const ROUTES = [
  '/',
  '/import',
  '/cases',
  '/batches',
  '/validation',
  '/duplicate-candidates',
  '/decision-history',
  '/local-data',
  '/settings',
] as const;

export async function openRoute(page: Page, route: string): Promise<void> {
  // Change the hash inside the current document. A page.goto to the URL already shown would
  // reload the page, and a reloaded writer tab gives up its lock (the handover path). Reloads are
  // therefore not part of ordinary navigation. The first visit uses goto on the current origin.
  const current = page.url();
  if (current.startsWith('http')) {
    await page.evaluate((hash) => {
      window.location.hash = hash;
    }, `#${route}`);
  } else {
    await page.goto(`/#${route}`);
  }
  await expect(page.getByRole('main').locator('h1').first()).toBeVisible();
}
/** Waits until this tab has been confirmed as the writer tab. */
export async function expectWriter(page: Page): Promise<void> {
  await expect(page.getByText('Editing available in this tab').first()).toBeVisible({
    timeout: 30_000,
  });
}
export interface ImportOptions {
  timeout?: number;
}
/** Imports one file through the Import page and waits for the automatic screening result. */
export async function importFile(
  page: Page,
  file: string | { name: string; mimeType: string; buffer: Buffer },
  options: ImportOptions = {},
): Promise<void> {
  const timeout = options.timeout ?? 60_000;
  await openRoute(page, '/import');
  await page.locator('input[type=file]').setInputFiles(file);
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByRole('main').getByText(/Import saved\. Rows read/)).toBeVisible({
    timeout,
  });
  await expect(
    page.getByRole('main').getByText(/Duplicate screening finished and its result was saved/),
  ).toBeVisible({ timeout });
}
/** Imports the two documented sample files in order. */
export async function importSamples(page: Page): Promise<void> {
  await importFile(page, SAMPLE_FIRST);
  await importFile(page, SAMPLE_SECOND);
}
/** Saves a disposition for the first listed candidate pair. */
export async function saveFirstDisposition(page: Page): Promise<void> {
  await openRoute(page, '/duplicate-candidates');
  await page
    .getByRole('link', { name: /Open the Comparison_View of candidate pair 1/ })
    .first()
    .click();
  await page.getByRole('radio', { name: 'Potential duplicate' }).check();
  await page.getByLabel('Fictional reviewer identity').fill('Reviewer ONE');
  await page.getByLabel('Rationale').fill('invented rationale for the automated test');
  await page.getByRole('button', { name: 'Save disposition' }).click();
  await expect(page.getByRole('main').getByText(/The disposition was saved/)).toBeVisible();
}

/** Builds an invented Case_File with `count` rows (maximum 500). */
export function buildCsv(count: number): string {
  const header =
    'case_reference,receipt_date,report_type,seriousness,patient_age,patient_age_unit,patient_sex,patient_weight_kg,reporter_qualification,reporter_country,suspect_1_name,suspect_1_dose,suspect_1_dose_unit,suspect_1_route,suspect_1_start_date,suspect_1_stop_date,event_1_term,event_1_onset_date,concomitant_1_name,lab_1_test,lab_1_result,lab_1_unit,lab_1_date,outcome,narrative';
  let seed = 26001;
  const random = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
  const a = ['bar', 'cor', 'del', 'fen', 'gal', 'hix', 'jor', 'kel', 'lum', 'mav'];
  const b = ['ta', 'vo', 'ri', 'mu', 'ne', 'so', 'da', 'pi', 'lo', 'ze'];
  const c = ['dex', 'lin', 'zol', 'mab', 'tan', 'vir', 'pam', 'rol'];
  const events = ['headache', 'nausea', 'dizziness', 'fatigue', 'tremor', 'insomnia', 'cough'];
  const day = 86_400_000;
  const epoch = Date.UTC(2025, 0, 1);
  const iso = (n: number): string => new Date(epoch + n * day).toISOString().slice(0, 10);
  const rows: string[] = [header];
  let previous: string[] | null = null;
  for (let n = 1; n <= count; n += 1) {
    let fields: string[];
    if (previous !== null && n % 25 === 0) {
      fields = [...previous];
      fields[0] = `E2E-${String(n).padStart(4, '0')}`;
    } else {
      const drug = (pick(a) + pick(b) + pick(c)).replace(/^./, (x) => x.toUpperCase());
      const event = pick(events);
      const start = Math.floor(random() * 600);
      const length = 3 + Math.floor(random() * 25);
      fields = [
        `E2E-${String(n).padStart(4, '0')}`,
        iso(start + length + 2),
        'spontaneous',
        random() < 0.2 ? 'serious' : 'non-serious',
        String(1 + Math.floor(random() * 89)),
        'years',
        random() < 0.5 ? 'female' : 'male',
        String(40 + Math.floor(random() * 70)),
        pick(['physician', 'pharmacist', 'consumer']),
        pick(['XA', 'XB', 'XC', 'XD']),
        drug,
        String(5 * (1 + Math.floor(random() * 20))),
        'mg',
        'oral',
        iso(start),
        iso(start + length),
        event,
        iso(start + 2),
        '',
        '',
        '',
        '',
        '',
        'recovered',
        `Invented automated test case ${String(n)}: ${event} reported after ${drug.toLowerCase()}.`,
      ];
    }
    previous = fields;
    rows.push(fields.join(','));
  }
  return `${rows.join('\n')}\n`;
}
export function csvFile(count: number): { name: string; mimeType: string; buffer: Buffer } {
  return {
    name: `e2e-invented-${String(count)}.csv`,
    mimeType: 'text/csv',
    buffer: Buffer.from(buildCsv(count), 'utf8'),
  };
}

export interface AxeFinding {
  id: string;
  impact: string | null | undefined;
  nodes: number;
  help: string;
  targets: string[];
}
/** Runs axe-core (WCAG 2.0/2.1 A and AA rules, including colour contrast). */
export async function scanAxe(page: Page): Promise<AxeFinding[]> {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return result.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    nodes: v.nodes.length,
    help: v.help,
    targets: v.nodes.slice(0, 4).map((n) => n.target.join(' ')),
  }));
}
/** Appends an observation to the measurement file read when results are written up. */
export function record(testInfo: TestInfo, name: string, value: unknown): void {
  const dir = path.resolve('test-results', 'measurements');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${testInfo.project.name}-${name.replace(/[^\w-]+/g, '_')}.json`);
  writeFileSync(file, JSON.stringify(value, null, 2));
}

export interface LayoutProblem {
  kind: string;
  detail: string;
}
/**
 * Layout checks in the page: no horizontal page scrolling (scrolling inside a table or other
 * scroll container is allowed), and, when `touch` is set, every visible control is at least
 * 44 by 44 CSS pixels.
 */
export async function measureLayout(page: Page, touch: boolean): Promise<LayoutProblem[]> {
  return page.evaluate((checkTouch) => {
    const problems: { kind: string; detail: string }[] = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > window.innerWidth + 1) {
      problems.push({
        kind: 'page-overflow',
        detail: `scrollWidth ${String(doc.scrollWidth)} > innerWidth ${String(window.innerWidth)}`,
      });
    }
    const describe = (el: Element): string =>
      `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}[${(el.textContent ?? '').trim().slice(0, 40)}]`;
    const insideScroller = (el: Element): boolean => {
      for (let p = el.parentElement; p !== null; p = p.parentElement) {
        const o = getComputedStyle(p).overflowX;
        if ((o === 'auto' || o === 'scroll') && p.scrollWidth >= p.clientWidth) return true;
      }
      return false;
    };
    const visible = (el: Element): boolean => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
    };
    for (const el of document.body.querySelectorAll('*')) {
      if (!visible(el) || insideScroller(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.right > window.innerWidth + 1 && r.left < window.innerWidth) {
        problems.push({ kind: 'element-overflow', detail: `${describe(el)} right ${String(Math.round(r.right))}` });
      }
    }
    if (checkTouch) {
      const controls = document.body.querySelectorAll(
        'a[href], button, select, textarea, input:not([type=hidden]), summary, [role=button], [role=link]',
      );
      for (const el of controls) {
        // The skip link is hidden until it receives focus.
        if (!visible(el) || el.getAttribute('href') === '#main-content') continue;
        let box = el.getBoundingClientRect();
        if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
          const label = el.closest('label') ?? (el.id ? document.querySelector(`label[for="${el.id}"]`) : null);
          if (label !== null) box = label.getBoundingClientRect();
        }
        // Links that wrap across lines are measured by their client rects.
        const rects = el instanceof HTMLAnchorElement ? [...el.getClientRects()] : [box];
        for (const rect of rects) {
          if (rect.width < 43.5 || rect.height < 43.5) {
            problems.push({
              kind: 'touch-target',
              detail: `${describe(el)} ${rect.width.toFixed(0)}x${rect.height.toFixed(0)}`,
            });
            break;
          }
        }
      }
    }
    return problems;
  }, touch);
}
/** Whether the element that has keyboard focus shows a visible focus outline. */
export async function focusIsVisible(page: Page): Promise<{ ok: boolean; detail: string }> {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (el === null || el === document.body) return { ok: true, detail: 'body' };
    const s = getComputedStyle(el);
    const width = Number.parseFloat(s.outlineWidth);
    const ok = s.outlineStyle !== 'none' && width >= 2;
    return {
      ok,
      detail: `${el.tagName.toLowerCase()}[${(el.textContent ?? '').trim().slice(0, 30)}] outline ${s.outlineStyle} ${s.outlineWidth}`,
    };
  });
}
export async function textOf(locator: Locator): Promise<string> {
  return (await locator.innerText()).trim();
}