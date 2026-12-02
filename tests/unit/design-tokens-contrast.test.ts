// Contrast of the phase 1 design tokens (PNSSF redesign). The colours are read from
// src/ui/styles.css, so a changed token value is measured again here. Ratios use the WCAG 2.x
// relative-luminance formula. Required: 4.5:1 for normal text (WCAG 1.4.3) and 3:1 for
// control boundaries, focus indicators and other meaningful non-text parts (WCAG 1.4.11).
// Rendered pixels, anti-aliasing and images are not measured.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const css = readFileSync(path.join(root, 'src/ui/styles.css'), 'utf8');

function token(name: string): string {
  if (name === 'white') return '#ffffff';
  const match = new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{6});`).exec(css);
  if (match?.[1] === undefined) throw new Error(`Colour token --color-${name} not found`);
  return match[1].toLowerCase();
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  const [r = 0, g = 0, b = 0] = channels;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const TEXT = 4.5;
const NON_TEXT = 3;

// [foreground, background, required minimum, measured ratio to two decimals, use]
const PAIRS: readonly [string, string, number, number, string][] = [
  ['white', 'brand-700', TEXT, 6.54, 'primary button label'],
  ['white', 'brand-800', TEXT, 8.28, 'primary button label, hover'],
  ['white', 'brand-900', TEXT, 12.59, 'primary button label, pressed'],
  ['brand-700', 'white', TEXT, 6.54, 'secondary and tertiary label, brand text on cards'],
  ['brand-700', 'canvas', TEXT, 6.08, 'brand text on the page background'],
  ['brand-700', 'brand-50', TEXT, 5.94, 'secondary label, hover'],
  ['brand-700', 'brand-100', TEXT, 5.2, 'secondary label, pressed'],
  ['brand-800', 'brand-50', TEXT, 7.52, 'brand badge, active navigation text'],
  ['ink', 'canvas', TEXT, 13.6, 'body text on the page background'],
  ['ink-muted', 'canvas', TEXT, 7.04, 'secondary text on the page background'],
  ['ink', 'subtle', TEXT, 12.87, 'neutral badge, table header'],
  ['ink-muted', 'subtle', TEXT, 6.67, 'disabled control label'],
  ['ink', 'brand-50', TEXT, 13.29, 'text in a selected row'],
  ['brand-700', 'white', NON_TEXT, 6.54, 'secondary button boundary'],
  ['line-strong', 'white', NON_TEXT, 7.58, 'form-control boundary'],
  ['logo-green', 'white', NON_TEXT, 3.57, 'active-navigation bar, meter fill'],
  ['logo-green', 'canvas', NON_TEXT, 3.32, 'active-navigation bar on the page background'],
  ['logo-green', 'brand-50', NON_TEXT, 3.24, 'active-navigation bar on its tinted item'],
  ['focus', 'white', NON_TEXT, 6.7, 'focus outline on cards'],
  ['focus', 'canvas', NON_TEXT, 6.23, 'focus outline on the page background'],
  ['focus', 'brand-50', NON_TEXT, 6.09, 'focus outline on a tinted item'],
  ['focus', 'subtle', NON_TEXT, 5.9, 'focus outline on a quiet fill'],
  // Application shell (redesign phase 2).
  ['primary', 'surface', TEXT, 6.25, 'existing page links on the old surface colour'],
  ['white', 'primary', TEXT, 6.54, 'existing page primary buttons'],
  ['brand-800', 'white', TEXT, 8.28, 'product name in the header'],
  ['white', 'brand-900', TEXT, 12.59, 'persistent demonstration statement strip'],
  ['warning-text', 'brand-50', TEXT, 6.18, 'unsaved-text warning in the editing offer'],
  ['error-text', 'brand-50', TEXT, 5.97, 'reload failure in the editing offer'],
  ['warning-text', 'warning-bg', TEXT, 6.38, 'warning notice bands'],
  ['info-text', 'info-bg', TEXT, 6.16, 'information notice bands'],
  ['focus', 'warning-bg', NON_TEXT, 6.29, 'focus outline in a warning band'],
  ['focus', 'info-bg', NON_TEXT, 6.16, 'focus outline in an information band'],
];

describe('design token contrast (WCAG 2.x)', () => {
  it.each(PAIRS)('%s on %s meets %s:1 (measured %s:1, %s)', (fg, bg, minimum, measured) => {
    const ratio = contrast(token(fg), token(bg));
    expect(ratio).toBeGreaterThanOrEqual(minimum);
    expect(Number(ratio.toFixed(2))).toBeCloseTo(measured, 2);
  });

  it('keeps the decorative-only colours below the text minimum, as their comments state', () => {
    // These colours must never be used for text; the test records why.
    expect(contrast(token('gold'), token('white'))).toBeLessThan(TEXT);
    expect(contrast(token('line'), token('white'))).toBeLessThan(NON_TEXT);
  });

  it('keeps primary equal to brand-700 and the other measured tokens unchanged', () => {
    // Phase 2 set primary to the brand-700 value; the others are the measured originals.
    expect(token('primary')).toBe(token('brand-700'));
    expect(token('ink')).toBe('#1e293b');
    expect(token('ink-muted')).toBe('#475569');
    expect(token('surface')).toBe('#f8fafc');
    expect(token('focus')).toBe('#1d4ed8');
  });
});
