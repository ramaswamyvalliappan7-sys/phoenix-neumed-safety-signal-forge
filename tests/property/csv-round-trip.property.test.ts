// Property 37: CSV round trip, including zero rows and notices
// (ADS-18.10, ADS-18.13, ADS-18.15, ADS-18.16, ADS-18.20, INT-6.13, INT-7.3, INT-7.5, INT-7.6).
// The columns below are representative test columns, not the production export column lists
// (those belong to Task 20.1 and docs/formats.md).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  buildCsvNotice,
  formatTenths,
  noticeColumn,
  serializeCsv,
  type CsvColumn,
} from '../../src/core/csv/index.ts';
import { needsNeutralization, parseCsvStrict, trickyText } from '../support/csv.ts';

const NUM_RUNS = 200;

/** Checks the encoded bytes EF BB BF and that exactly one BOM leads the text. */
function expectUtf8Bom(out: string): void {
  const bytes = new TextEncoder().encode(out);
  expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xef, 0xbb, 0xbf]);
  expect(out.slice(1).startsWith('\uFEFF')).toBe(false);
}

interface Item {
  id: string;
  a: string;
  b: string;
  tenths: number;
}
const text = (name: string, get: (i: Item) => string): CsvColumn<Item> => ({
  name,
  type: 'text',
  get,
  rowId: (i) => i.id,
});
const num = (name: string): CsvColumn<Item> => ({
  name,
  type: 'numeric',
  get: (i) => formatTenths(i.tenths),
  rowId: (i) => i.id,
});

const exportTypes: {
  name: string;
  screening: boolean;
  columns: CsvColumn<Item>[];
  notice: string;
}[] = [
  {
    name: 'validation report',
    screening: false,
    columns: [
      text('record_id', (i) => i.id),
      text('case_reference', (i) => i.a),
      text('message', (i) => i.b),
    ],
    notice: buildCsvNotice({
      referenceDate: '2026-11-02',
      severityConfigurationId: 'sev_3f9a0c1d2b4e5f60',
    }),
  },
  {
    name: 'candidate list',
    screening: true,
    columns: [
      text('pair_key', (i) => i.id),
      text('case_reference_a', (i) => i.a),
      text('disposition', (i) => i.b),
      num('similarity_score'),
      num('contribution_x'),
    ],
    notice: buildCsvNotice({
      referenceDate: null,
      severityConfigurationId: 'sev_3f9a0c1d2b4e5f60',
      configurationVersion: 'cfg_1a2b3c4d',
    }),
  },
  {
    name: 'decision history',
    screening: true,
    columns: [
      text('decision_entry_id', (i) => i.id),
      text('rationale', (i) => i.a),
      text('reviewer_identity', (i) => i.b),
      num('similarity_score'),
    ],
    notice: buildCsvNotice({
      referenceDate: null,
      severityConfigurationId: 'sev_3f9a0c1d2b4e5f60',
      configurationVersion: 'cfg_1a2b3c4d',
    }),
  },
];

const item = fc.record({
  id: trickyText,
  a: trickyText,
  b: trickyText,
  tenths: fc.integer({ min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER }),
});

describe.each(exportTypes)('P37 CSV round trip: $name', ({ columns, notice, screening }) => {
  it('parses to one header row and one row per item with exact cell fidelity', () => {
    fc.assert(
      fc.property(fc.array(item, { maxLength: 6 }), (items) => {
        const result = serializeCsv([...columns, noticeColumn<Item>(notice, (i) => i.id)], items);
        if (!result.ok) throw new Error('expected ok');
        const out = result.text;
        expectUtf8Bom(out);
        expect(out.endsWith('\r\n')).toBe(true);
        const parsed = parseCsvStrict(out.slice(1));
        expect(parsed).toHaveLength(items.length + 1);
        expect(parsed.every((r) => r.length === columns.length + 1)).toBe(true);

        const header = parsed[0] ?? [];
        columns.forEach((c, k) => {
          expect(header[k]).toEqual({ value: c.name, quoted: true });
        });
        expect(header[columns.length]).toEqual({ value: `notice: ${notice}`, quoted: true });

        items.forEach((it, r) => {
          const cells = parsed[r + 1] ?? [];
          columns.forEach((c, k) => {
            const original = String(c.get(it));
            const cell = cells[k];
            if (c.type === 'numeric') {
              expect(cell).toEqual({ value: original, quoted: false });
            } else {
              const expected = needsNeutralization(original) ? `'${original}` : original;
              expect(cell).toEqual({ value: expected, quoted: true });
            }
          });
          expect(cells[columns.length]).toEqual({ value: notice, quoted: true });
        });
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('with zero items is exactly one CRLF-terminated header line carrying the notice', () => {
    const result = serializeCsv([...columns, noticeColumn<Item>(notice, (i) => i.id)], []);
    if (!result.ok) throw new Error('expected ok');
    const body = result.text.slice(1);
    expectUtf8Bom(result.text);
    expect(body.endsWith('\r\n')).toBe(true);
    expect(body.split('\r\n')).toHaveLength(2);
    expect(body.match(/\n/g)).toHaveLength(1);
    const parsed = parseCsvStrict(body);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.at(-1)?.value).toBe(`notice: ${notice}`);
    expect(parsed[0]?.at(-1)?.value).toMatch(
      /Reference date: (\d{4}-\d{2}-\d{2}|none \(no validation run\))\./,
    );
    expect(parsed[0]?.at(-1)?.value).toContain('Severity configuration: sev_3f9a0c1d2b4e5f60.');
    const headerNotice = parsed[0]?.at(-1)?.value ?? '';
    if (screening) {
      expect(headerNotice).toContain('Configuration version: cfg_1a2b3c4d.');
      expect(headerNotice.endsWith('Configuration version: cfg_1a2b3c4d.')).toBe(true);
    } else {
      expect(headerNotice).not.toContain('Configuration version');
    }
  });
});
