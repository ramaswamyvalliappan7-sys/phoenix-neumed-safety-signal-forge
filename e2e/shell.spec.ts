import { inflateSync } from 'node:zlib';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { VIEWPORTS, expectWriter, importSamples, openRoute, record, scanAxe } from './support.ts';

// Application shell (PNSSF redesign phase 2): header, navigation, status and footer at the five
// documented widths, route reachability from the navigation, and the rendered focus outline
// next to the evergreen controls. The outline check reads pixels from a real screenshot
// (decoded here, no extra dependency), so it measures what the engine drew, not token values.

const NAV = [
  ['Import', '/import'],
  ['Cases', '/cases'],
  ['Batches', '/batches'],
  ['Validation', '/validation'],
  ['Duplicate candidates', '/duplicate-candidates'],
  ['Decision history', '/decision-history'],
  ['Local data', '/local-data'],
  ['Settings', '/settings'],
] as const;

type Rgb = [number, number, number];

/** Decodes an 8-bit RGB or RGBA, non-interlaced PNG (what Playwright screenshots produce). */
function decodePng(buf: Buffer): {
  width: number;
  height: number;
  px: (x: number, y: number) => Rgb;
} {
  let pos = 8;
  let width = 0;
  let height = 0;
  let channels = 4;
  const idat: Buffer[] = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      if (data[8] !== 8 || data[12] !== 0) throw new Error('unsupported PNG');
      channels = data[9] === 6 ? 4 : data[9] === 2 ? 3 : 0;
      if (channels === 0) throw new Error('unsupported PNG colour type');
    } else if (type === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)] ?? 0;
    for (let x = 0; x < stride; x += 1) {
      const v = raw[y * (stride + 1) + 1 + x] ?? 0;
      const a = x >= channels ? (out[y * stride + x - channels] ?? 0) : 0;
      const b = y > 0 ? (out[(y - 1) * stride + x] ?? 0) : 0;
      const c = x >= channels && y > 0 ? (out[(y - 1) * stride + x - channels] ?? 0) : 0;
      let pred = 0;
      if (filter === 1) pred = a;
      else if (filter === 2) pred = b;
      else if (filter === 3) pred = Math.floor((a + b) / 2);
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[y * stride + x] = (v + pred) & 0xff;
    }
  }
  return {
    width,
    height,
    px: (x, y) => {
      const i = y * stride + x * channels;
      return [out[i] ?? 0, out[i + 1] ?? 0, out[i + 2] ?? 0];
    },
  };
}

function luminance([r, g, b]: Rgb): number {
  const f = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}
const hex = (c: Rgb) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/**
 * Samples the rendered focus outline on the left side of a focused control, on its vertical
 * middle: the outline itself (3 px wide, 2 px outside the control), the 2 px gap between outline
 * and control, the background outside the outline, and the control's own fill.
 */
async function sampleFocusRing(page: Page, target: Locator) {
  const box = await target.boundingBox();
  if (box === null) throw new Error('no box');
  const pad = 12;
  const clip = { x: box.x - pad, y: box.y, width: box.width + 2 * pad, height: box.height };
  const png = decodePng(await page.screenshot({ clip }));
  const scale = png.width / clip.width;
  const y = Math.floor(png.height / 2);
  const at = (cssX: number) => png.px(Math.round(cssX * scale), y);
  const ring = at(pad - 3.5);
  const gap = at(pad - 1);
  const outside = at(pad - 8);
  const fill = at(pad + 4);
  return {
    ring: hex(ring),
    gap: hex(gap),
    outside: hex(outside),
    fill: hex(fill),
    ringVsOutside: contrast(ring, outside),
    ringVsGap: contrast(ring, gap),
    ringVsFill: contrast(ring, fill),
  };
}

/** Presses Tab until the target has focus (keyboard focus, so :focus-visible applies). */
async function tabTo(page: Page, target: Locator, limit = 80): Promise<void> {
  for (let i = 0; i < limit; i += 1) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error('target not reached with Tab');
}

for (const width of VIEWPORTS) {
  test(`shell at ${String(width)} px: header, navigation, status and footer fit`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: width < 768 ? 740 : 900 });
    await page.goto('/#/import');
    await expectWriter(page);
    await expect
      .poll(() =>
        page.evaluate(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0)),
      )
      .toBe(true);
    const m = await page.evaluate(() => {
      const header = document.querySelector('header')?.getBoundingClientRect();
      const home = document.querySelector('header a[href="#/"]')?.getBoundingClientRect();
      const banner = document
        .querySelector('section[aria-label="Demonstration notice"]')
        ?.getBoundingClientRect();
      const logos = [...document.images].map((img) => {
        const r = img.getBoundingClientRect();
        return {
          right: r.right,
          ratio: r.width / r.height,
          natural: img.naturalWidth / img.naturalHeight,
          h: r.height,
        };
      });
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        headerHeight: header?.height ?? -1,
        bannerHeight: banner?.height ?? -1,
        homeRight: home?.right ?? -1,
        homeHeight: home?.height ?? -1,
        logos,
      };
    });
    record(testInfo, `shell-${String(width)}`, m);
    await page
      .locator('header')
      .screenshot({ path: testInfo.outputPath(`header-${String(width)}.png`) });
    expect(m.scrollWidth).toBeLessThanOrEqual(m.innerWidth + 1);
    expect(m.homeRight).toBeLessThanOrEqual(m.innerWidth);
    expect(m.homeHeight).toBeLessThanOrEqual(64);
    for (const logo of m.logos) {
      expect(logo.right).toBeLessThanOrEqual(m.innerWidth);
      expect(Math.abs(logo.ratio - logo.natural)).toBeLessThan(0.05);
    }
    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    const menu = page.getByRole('button', { name: 'Menu', exact: true });
    if (width >= 1024) {
      await expect(nav).toBeVisible();
      await expect(menu).toBeHidden();
    } else {
      await expect(nav).toBeHidden();
      await expect(menu).toBeVisible();
      const mb = await menu.boundingBox();
      expect(mb !== null && mb.width >= 44 && mb.height >= 44).toBe(true);
      await menu.click();
      await expect(nav).toBeVisible();
      await expect(menu).toHaveAttribute('aria-expanded', 'true');
      const open = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth + 1,
      );
      expect(open).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`menu-open-${String(width)}.png`) });
    }
    // Every navigation target is at least 44 by 44 CSS pixels.
    for (const link of await nav.getByRole('link').all()) {
      const b = await link.boundingBox();
      expect(b !== null && b.width >= 44 && b.height >= 43.5).toBe(true);
    }
  });
}

test('every navigation entry opens its page and is marked as the current page', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await expectWriter(page);
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  for (const [label, path] of NAV) {
    await nav.getByRole('link', { name: label, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#${path}$`));
    await expect(page.getByRole('main').locator('h1').first()).toBeVisible();
    const current = nav.locator('[aria-current="page"]');
    await expect(current).toHaveCount(1);
    await expect(current).toHaveText(label);
    const bg = await current.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(bg).not.toBe('rgba(0, 0, 0, 0)');
  }
});

test('narrow screens reach every page through the menu', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto('/');
  await expectWriter(page);
  for (const [label, path] of NAV) {
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: label, exact: true })
      .click();
    await expect(page).toHaveURL(new RegExp(`#${path}$`));
    await expect(page.getByRole('main').locator('h1').first()).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeHidden();
  }
});

test('rendered focus outline stands out next to evergreen controls', async ({
  page,
  browserName,
}, testInfo) => {
  test.skip(
    browserName === 'webkit',
    'Playwright WebKit does not move Tab focus to links and buttons by default (docs/accessibility.md); its outline is covered by app.spec.ts by script focus.',
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/import');
  await expectWriter(page);
  await importSamples(page);
  const results: Record<string, unknown> = {};
  // A navigation entry on the white navigation card.
  const navLink = page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Cases', exact: true });
  await page.getByRole('region', { name: 'Demonstration notice' }).click();
  await tabTo(page, navLink, 20);
  results['nav link'] = await sampleFocusRing(page, navLink);
  // A filled evergreen primary button (Duplicate candidates: run a full screening run).
  await openRoute(page, '/duplicate-candidates');
  const primary = page.getByRole('button', { name: 'Run full screening' });
  await expect(primary).toBeEnabled();
  await page.getByRole('main').locator('h1').first().click();
  await tabTo(page, primary, 40);
  results['primary button'] = await sampleFocusRing(page, primary);
  // The outlined menu button on a narrow screen.
  await page.setViewportSize({ width: 375, height: 740 });
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  await page.getByRole('region', { name: 'Demonstration notice' }).click();
  await tabTo(page, menu, 10);
  results['menu button'] = await sampleFocusRing(page, menu);
  record(testInfo, 'focus-ring', results);
  for (const [name, r] of Object.entries(results) as [
    string,
    { ringVsOutside: number; ringVsGap: number },
  ][]) {
    expect(r.ringVsOutside, `${name} ${JSON.stringify(r)}`).toBeGreaterThanOrEqual(3);
    expect(r.ringVsGap, `${name} ${JSON.stringify(r)}`).toBeGreaterThanOrEqual(3);
  }
});

for (const width of [320, 1920] as const) {
  test(`accessibility scan of the shell on the overview at ${String(width)} px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await expectWriter(page);
    if (width < 1024) await page.getByRole('button', { name: 'Menu', exact: true }).click();
    const findings = await scanAxe(page);
    record(testInfo, `shell-axe-${String(width)}`, findings);
    expect(findings, JSON.stringify(findings, null, 2)).toEqual([]);
  });
}
