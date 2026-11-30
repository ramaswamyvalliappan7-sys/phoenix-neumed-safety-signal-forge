// Property 36: CSV numeric fidelity and validation (ADS-18.11, ADS-18.17 to ADS-18.19).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  formatTenths,
  noticeColumn,
  NUMERIC_PATTERN,
  serializeCsv,
  type CsvColumn,
} from '../../src/core/csv/index.ts';
import { parseCsvStrict } from '../support/csv.ts';

const NUM_RUNS = 300;
interface Row {
  id: string;
  value: number | string;
}
const columns: CsvColumn<Row>[] = [
  { name: 'record_id', type: 'text', get: (r) => r.id, rowId: (r) => r.id },
  { name: 'score', type: 'numeric', get: (r) => r.value, rowId: (r) => r.id },
];
const withNotice: CsvColumn<Row>[] = [...columns, noticeColumn<Row>('n', (r) => r.id)];
const safeTenths = fc.integer({ min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER });

/** Exact decimal reading of a Numeric_Cell back to integer tenths, using BigInt. */
function tenthsFromDecimal(text: string): bigint {
  const negative = text.startsWith('-');
  const [whole = '', frac = ''] = (negative ? text.slice(1) : text).split('.');
  const magnitude = BigInt(whole) * 10n + BigInt(frac === '' ? '0' : frac);
  return negative ? -magnitude : magnitude;
}

describe('P36 CSV numeric fidelity and validation', () => {
  it('formats any safe integer tenths as an exact ASCII decimal', () => {
    fc.assert(
      fc.property(safeTenths, (t) => {
        const text = formatTenths(t);
        expect(NUMERIC_PATTERN.test(text)).toBe(true);
        expect(text).not.toContain('\u2212');
        expect(text).not.toMatch(/^-0(?:\.0+)?$/);
        expect(tenthsFromDecimal(text)).toBe(BigInt(t));
        expect(/\.\d{2,}/.test(text)).toBe(false);
      }),
      { numRuns: NUM_RUNS },
    );
  });
  it('keeps valid negative fractions and never writes negative zero (regression)', () => {
    expect(formatTenths(-1)).toBe('-0.1');
    expect(formatTenths(-5)).toBe('-0.5');
    expect(formatTenths(-9)).toBe('-0.9');
    expect(formatTenths(-0)).toBe('0');
    expect(formatTenths(0)).toBe('0');
  });
  it('writes the formatted value as an unquoted cell that reads back to the same tenths', () => {
    fc.assert(
      fc.property(fc.array(safeTenths, { minLength: 1, maxLength: 5 }), (values) => {
        const rows = values.map((t, k) => ({ id: `rec_${k}`, value: formatTenths(t) }));
        const result = serializeCsv(withNotice, rows);
        if (!result.ok) throw new Error('expected ok');
        const parsed = parseCsvStrict(result.text.slice(1));
        expect(parsed).toHaveLength(values.length + 1);
        // Two declared columns plus the notice column the serializer always appends last.
        expect(parsed.every((r) => r.length === columns.length + 1)).toBe(true);
        values.forEach((t, k) => {
          const cell = parsed[k + 1]?.[1];
          expect(cell?.quoted).toBe(false);
          expect(tenthsFromDecimal(cell?.value ?? '')).toBe(BigInt(t));
        });
      }),
      { numRuns: NUM_RUNS },
    );
  });
  it('accepts finite number values whose written form matches the pattern', () => {
    fc.assert(
      fc.property(fc.integer({ min: -100000, max: 100000 }), (t) => {
        const result = serializeCsv(withNotice, [{ id: 'r', value: t / 10 }]);
        if (!result.ok) throw new Error('expected ok');
        expect(parseCsvStrict(result.text.slice(1))[1]?.[1]?.value).toBe(formatTenths(t));
      }),
      { numRuns: NUM_RUNS },
    );
  });
  const invalid = fc.oneof(
    fc.constantFrom<number | string>(
      NaN,
      Infinity,
      -Infinity,
      1e21,
      -1e21,
      1e-7,
      '1e5',
      '1E5',
      '',
      ' ',
      ' 1',
      '1 ',
      '1\n',
      '1,000',
      '+5',
      '.5',
      '5.',
      '-',
      '--1',
      '1.2.3',
      'abc',
      'NaN',
      'Infinity',
      '\u22125',
      '\u0661',
      '-0',
      '-0.0',
    ),
    fc
      .string({ minLength: 1, maxLength: 6 })
      .filter((s) => !NUMERIC_PATTERN.test(s) || /^-0(\.0+)?$/.test(s)),
  );
  it('refuses the whole file and names the column and first failing row', () => {
    fc.assert(
      fc.property(
        fc.array(safeTenths, { maxLength: 4 }),
        invalid,
        fc.array(safeTenths, { maxLength: 4 }),
        (before, bad, after) => {
          const rows: Row[] = [
            ...before.map((t, k) => ({ id: `rec_a${k}`, value: formatTenths(t) })),
            { id: 'rec_bad', value: bad },
            ...after.map((t, k) => ({ id: `rec_c${k}`, value: formatTenths(t) })),
          ];
          const result = serializeCsv(withNotice, rows);
          expect(result).toEqual({ ok: false, column: 'score', rowId: 'rec_bad' });
          expect(Object.keys(result)).not.toContain('text');
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
