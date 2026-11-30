// Property 35: CSV formula neutralization invariant (ADS-18.12, ADS-18.15, INT-7.7).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  neutralizeFormula,
  noticeColumn,
  serializeCsv,
  type CsvColumn,
} from '../../src/core/csv/index.ts';
import { needsNeutralization, parseCsvStrict, trickyText } from '../support/csv.ts';

const NUM_RUNS = 500;

describe('P35 CSV formula neutralization invariant', () => {
  it('adds exactly one apostrophe exactly when the documented rule applies', () => {
    fc.assert(
      fc.property(trickyText, (text) => {
        const out = neutralizeFormula(text);
        expect(out).toBe(needsNeutralization(text) ? `'${text}` : text);
      }),
      { numRuns: NUM_RUNS },
    );
  });
  it('the result never satisfies the rule, so it cannot start a formula', () => {
    fc.assert(
      fc.property(trickyText, (text) => {
        expect(needsNeutralization(neutralizeFormula(text))).toBe(false);
      }),
      { numRuns: NUM_RUNS },
    );
  });
  it('holds for arbitrary Unicode strings too', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), (text) => {
        expect(neutralizeFormula(text)).toBe(needsNeutralization(text) ? `'${text}` : text);
      }),
      { numRuns: NUM_RUNS },
    );
  });
  it('every serialized text cell content satisfies the invariant', () => {
    const col: CsvColumn<string> = { name: 'v', type: 'text', get: (r) => r, rowId: (r) => r };
    fc.assert(
      fc.property(trickyText, (text) => {
        const result = serializeCsv([col, noticeColumn<string>('n', (r) => r)], [text]);
        if (!result.ok) throw new Error('expected ok');
        const cell = parseCsvStrict(result.text.slice(1))[1]?.[0];
        expect(cell?.quoted).toBe(true);
        expect(needsNeutralization(cell?.value ?? '')).toBe(false);
        expect(result.text.slice(1).split('\r\n')[1]?.startsWith('"')).toBe(true);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
