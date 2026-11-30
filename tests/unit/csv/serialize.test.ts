// Unit tests for the type-aware CSV serializer (Task 19.1; ADS-17.11, ADS-18.11 to ADS-18.20).
import { describe, expect, it } from 'vitest';
import {
  buildCsvNotice,
  CSV_NOTICE_STATEMENT,
  formatTenths,
  neutralizeFormula,
  noticeColumn,
  NUMERIC_PATTERN,
  serializeCsv,
  type CsvColumn,
} from '../../../src/core/csv/index.ts';
import { parseCsvStrict } from '../../support/csv.ts';

interface Row {
  id: string;
  ref: string;
  score: number | string;
}
const columns: CsvColumn<Row>[] = [
  { name: 'record_id', type: 'text', get: (r) => r.id, rowId: (r) => r.id },
  { name: 'case_reference', type: 'text', get: (r) => r.ref, rowId: (r) => r.id },
  { name: 'contribution', type: 'numeric', get: (r) => r.score, rowId: (r) => r.id },
];
const NOTICE = buildCsvNotice({
  referenceDate: '2026-11-02',
  severityConfigurationId: 'sev_3f9a0c1d2b4e5f60',
});
const tableColumns: CsvColumn<Row>[] = [...columns, noticeColumn<Row>(NOTICE, (r) => r.id)];
const row = (over: Partial<Row> = {}): Row => ({ id: 'rec_1', ref: 'CASE-1', score: '1', ...over });

function ok(rows: Row[]): string {
  const result = serializeCsv(tableColumns, rows);
  if (!result.ok) throw new Error('expected ok');
  return result.text;
}
function cells(rows: Row[]): { value: string; quoted: boolean }[][] {
  return parseCsvStrict(ok(rows).slice(1));
}

describe('formatTenths', () => {
  it('formats integer tenths with an ASCII minus and never "-0"', () => {
    expect(formatTenths(748)).toBe('74.8');
    expect(formatTenths(-150)).toBe('-15');
    expect(formatTenths(0)).toBe('0');
    expect(formatTenths(-0)).toBe('0');
    expect(formatTenths(-5)).toBe('-0.5');
    expect(formatTenths(5)).toBe('0.5');
    expect(formatTenths(1000)).toBe('100');
    expect(formatTenths(-748)).not.toContain('\u2212');
  });
  it('rejects non-finite, non-integer, and unsafe values', () => {
    for (const bad of [
      NaN,
      Infinity,
      -Infinity,
      1.5,
      0.1,
      Number.MAX_SAFE_INTEGER + 1,
      -(2 ** 60),
    ]) {
      expect(() => formatTenths(bad)).toThrow(RangeError);
    }
  });
});

describe('neutralizeFormula', () => {
  it('adds one apostrophe to formula-like text', () => {
    for (const t of ['=1+1', '+A1', '-5', '@SUM(A1)', '=HYPERLINK("x")']) {
      expect(neutralizeFormula(t)).toBe(`'${t}`);
    }
  });
  it('handles leading spaces, tabs, carriage returns, and control characters', () => {
    for (const t of [
      '  =1',
      '\t=1',
      '\tabc',
      '\rabc',
      '\r=1',
      '\u0000=1',
      '\u001f+A1',
      '\u007f-5',
      '\u0085@x',
      '\u00a0=1',
      '\n =1',
    ]) {
      expect(neutralizeFormula(t)).toBe(`'${t}`);
    }
  });
  it('leaves other text unchanged, including number-like text and existing apostrophes', () => {
    for (const t of ['', '00123', 'abc', 'a=b', "'=1", ' abc', 'notice: x', '1-2']) {
      expect(neutralizeFormula(t)).toBe(t);
    }
  });
});

describe('serializeCsv numeric cells', () => {
  it('writes negative values such as -15 unquoted and unaltered', () => {
    const data = cells([row({ score: formatTenths(-150) })]);
    expect(data[1]?.[2]).toEqual({ value: '-15', quoted: false });
    expect(ok([row({ score: -15 })])).toContain(',-15,');
  });
  it('writes number inputs, including negative zero as "0"', () => {
    expect(cells([row({ score: -0 })])[1]?.[2]?.value).toBe('0');
    expect(cells([row({ score: 74.8 })])[1]?.[2]?.value).toBe('74.8');
  });
  it('never neutralizes numeric cells', () => {
    expect(ok([row({ score: '-15' })])).not.toContain("'-15");
  });
  it.each([
    ['NaN', NaN],
    ['Infinity', Infinity],
    ['-Infinity', -Infinity],
    ['1e21', 1e21],
    ['1e-7', 1e-7],
    ['exponent text', '1e5'],
    ['empty', ''],
    ['leading space', ' 1'],
    ['trailing space', '1 '],
    ['trailing newline', '1\n'],
    ['thousands separator', '1,000'],
    ['plus sign', '+5'],
    ['no leading digit', '.5'],
    ['no trailing digit', '5.'],
    ['letters', 'abc'],
    ['two points', '1.2.3'],
    ['Unicode minus', '\u22125'],
    ['negative zero text', '-0'],
    ['negative zero decimal text', '-0.0'],
  ])('refuses %s and names the column and row identifier', (_label, bad) => {
    const result = serializeCsv(tableColumns, [
      row({ id: 'rec_ok' }),
      row({ id: 'rec_bad', score: bad }),
    ]);
    expect(result).toEqual({ ok: false, column: 'contribution', rowId: 'rec_bad' });
    expect('text' in result).toBe(false);
  });
  it('matches NUMERIC_PATTERN as documented', () => {
    for (const good of ['0', '-15', '74.8', '100']) expect(NUMERIC_PATTERN.test(good)).toBe(true);
    for (const bad of ['1e5', '1,0', ' 1', '-', '']) expect(NUMERIC_PATTERN.test(bad)).toBe(false);
  });
});

describe('serializeCsv text cells', () => {
  it('neutralizes formula-like text and quotes every text cell', () => {
    for (const t of ['=1+1', '+A1', '-5', '@SUM(A1)']) {
      expect(cells([row({ ref: t })])[1]?.[1]).toEqual({ value: `'${t}`, quoted: true });
    }
  });
  it('neutralizes a malicious synthetic Case_Reference', () => {
    const ref = '=HYPERLINK("http://example.invalid")';
    const text = ok([row({ ref })]);
    expect(text).toContain(`"'=HYPERLINK(""http://example.invalid"")"`);
    expect(cells([row({ ref })])[1]?.[1]?.value).toBe(`'${ref}`);
  });
  it('neutralizes text with leading padding before a formula character', () => {
    for (const t of [' =1', '\t=1', '\r=1', '\u0001+1', '\u2003@x']) {
      expect(cells([row({ ref: t })])[1]?.[1]?.value).toBe(`'${t}`);
    }
  });
  it('keeps number-like text and leading zeroes as quoted text', () => {
    expect(cells([row({ ref: '00123' })])[1]?.[1]).toEqual({ value: '00123', quoted: true });
    expect(cells([row({ ref: '-5' })])[1]?.[1]).toEqual({ value: "'-5", quoted: true });
  });
  it('keeps quotes, commas, LF, CR, and tabs inside the quoted cell', () => {
    const ref = 'a "b", c\nd\re\r\nf\tg';
    const data = cells([row({ ref })]);
    expect(data).toHaveLength(2);
    expect(data[1]).toHaveLength(4);
    expect(data[1]?.[1]?.value).toBe(ref);
    expect(ok([row({ ref })])).toContain('"a ""b"", c\nd\re\r\nf\tg"');
  });
});

describe('serializeCsv layout and notice', () => {
  it('starts with a BOM, ends every record with CRLF, and has one header record', () => {
    const text = ok([row(), row({ id: 'rec_2' })]);
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text.endsWith('\r\n')).toBe(true);
    const parsed = parseCsvStrict(text.slice(1));
    expect(parsed).toHaveLength(3);
    expect(parsed.every((r) => r.length === 4)).toBe(true);
  });
  it('writes header names as quoted text and the notice header last with its prefix', () => {
    const header = cells([])[0] ?? [];
    expect(header.map((c) => c.quoted)).toEqual([true, true, true, true]);
    expect(header.slice(0, 3).map((c) => c.value)).toEqual([
      'record_id',
      'case_reference',
      'contribution',
    ]);
    expect(header[3]?.value).toBe(`notice: ${NOTICE}`);
  });
  it('repeats the notice without the prefix in every data row, last column', () => {
    const data = cells([row(), row({ id: 'rec_2' })]);
    expect(data[1]?.[3]?.value).toBe(NOTICE);
    expect(data[2]?.[3]?.value).toBe(NOTICE);
  });
  it('builds the documented notice text', () => {
    expect(NOTICE).toBe(
      `${CSV_NOTICE_STATEMENT} Reference date: 2026-11-02. Severity configuration: sev_3f9a0c1d2b4e5f60.`,
    );
    expect(CSV_NOTICE_STATEMENT).toContain('Synthetic demonstration data only.');
    expect(CSV_NOTICE_STATEMENT).toContain('not clinically validated; not regulatory-approved');
    expect(buildCsvNotice({ referenceDate: null, severityConfigurationId: 'sev_x' })).toContain(
      'Reference date: none (no validation run).',
    );
    expect(
      buildCsvNotice({
        referenceDate: null,
        severityConfigurationId: 'sev_x',
        configurationVersion: 'cfg_9',
      }),
    ).toMatch(/Configuration version: cfg_9\.$/);
    expect(buildCsvNotice({ referenceDate: null, severityConfigurationId: 'sev_x' })).not.toContain(
      'Configuration version',
    );
  });
  it('refuses an empty column list', () => {
    expect(() => serializeCsv([], [])).toThrow();
  });
});

describe('noticeColumn helper', () => {
  it('builds a final text column with the prefixed header and the exact notice text', () => {
    const text = 'abc';
    const col = noticeColumn<Row>(text, (r) => r.id);
    expect(col.name).toBe('notice: abc');
    expect(col.type).toBe('text');
    expect(col.get(row())).toBe('abc');
    expect(col.rowId(row({ id: 'rec_9' }))).toBe('rec_9');
  });
  it('preserves notice text exactly, including quotes, commas, and line breaks', () => {
    const text = 'a "q", b\nc\r\n d';
    const result = serializeCsv([...columns, noticeColumn<Row>(text, (r) => r.id)], [row()]);
    if (!result.ok) throw new Error('expected ok');
    const parsed = parseCsvStrict(result.text.slice(1));
    expect(parsed[0]?.at(-1)?.value).toBe(`notice: ${text}`);
    expect(parsed[1]?.at(-1)?.value).toBe(text);
  });
  it('produces a complete notice header for zero rows', () => {
    const result = serializeCsv(tableColumns, []);
    if (!result.ok) throw new Error('expected ok');
    const parsed = parseCsvStrict(result.text.slice(1));
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.at(-1)?.value).toBe(`notice: ${NOTICE}`);
    expect(result.text.endsWith('\r\n')).toBe(true);
  });
});

describe('notice column declaration errors (programming errors)', () => {
  const noticeAt = (name: string) => ({
    name,
    type: 'text' as const,
    get: () => NOTICE,
    rowId: (r: Row) => r.id,
  });

  it('rejects a missing notice column', () => {
    expect(() => serializeCsv(columns, [])).toThrow(/final column/);
  });
  it('rejects a column named exactly "notice" as the final declaration', () => {
    expect(() => serializeCsv([...columns, noticeAt('notice')], [])).toThrow(/final column/);
  });
  it('rejects a notice column that is not the final column', () => {
    expect(() => serializeCsv([noticeColumn<Row>(NOTICE, (r) => r.id), ...columns], [])).toThrow(
      /final column/,
    );
  });
  it.each(['notice', 'Notice: other', 'notice: other', 'notice_count', 'NOTICE'])(
    'rejects a notice-like column %s placed before the final notice column',
    (name) => {
      expect(() =>
        serializeCsv([...columns, noticeAt(name), noticeColumn<Row>(NOTICE, (r) => r.id)], []),
      ).toThrow(new RegExp(`"${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}" is not last`));
    },
  );
  it.each(['notice:', 'notice x', 'Notice: x', 'notice', 'notice:x'])(
    'rejects the malformed final header "%s"',
    (name) => {
      expect(() => serializeCsv([...columns, noticeAt(name)], [])).toThrow();
    },
  );
  it.each(['', '   '])('rejects an empty notice text %j', (text) => {
    expect(() => serializeCsv([...columns, noticeColumn<Row>(text, (r) => r.id)], [])).toThrow(
      /nonempty notice text/,
    );
  });
  it('rejects a data-row notice that differs from the header text', () => {
    const drifting: CsvColumn<Row> = {
      name: `notice: ${NOTICE}`,
      type: 'text',
      get: (r) => (r.id === 'rec_2' ? 'other text' : NOTICE),
      rowId: (r) => r.id,
    };
    expect(() =>
      serializeCsv([...columns, drifting], [row({ id: 'rec_1' }), row({ id: 'rec_2' })]),
    ).toThrow(/rec_2/);
  });
  it.each([5, undefined, null, { toString: () => NOTICE }])(
    'rejects a non-string notice value %j',
    (value) => {
      const coerced: CsvColumn<Row> = {
        name: `notice: ${NOTICE}`,
        type: 'text',
        get: () => value as unknown as string,
        rowId: (r) => r.id,
      };
      expect(() => serializeCsv([...columns, coerced], [row()])).toThrow(/does not match/);
    },
  );
});

describe('zero-row exports', () => {
  const sets: [string, string[], string][] = [
    [
      'validation report',
      [
        'record_id',
        'case_reference',
        'rule_id',
        'severity',
        'field',
        'message',
        'source',
        'reference_date',
        'generated_at',
        'severity_configuration',
      ],
      buildCsvNotice({
        referenceDate: '2026-11-02',
        severityConfigurationId: 'sev_3f9a0c1d2b4e5f60',
      }),
    ],
    [
      'candidate list',
      ['pair_key', 'similarity_score'],
      buildCsvNotice({
        referenceDate: null,
        severityConfigurationId: 'sev_3f9a0c1d2b4e5f60',
        configurationVersion: 'cfg_1a2b',
      }),
    ],
    [
      'decision history',
      ['decision_entry_id', 'similarity_score'],
      buildCsvNotice({
        referenceDate: null,
        severityConfigurationId: 'sev_3f9a0c1d2b4e5f60',
        configurationVersion: 'cfg_1a2b',
      }),
    ],
  ];
  it.each(sets)(
    '%s with zero rows is exactly one CRLF-terminated header line',
    (_n, names, notice) => {
      const cols: CsvColumn<never>[] = [
        ...names.map((name, k) => ({
          name,
          type: (k === 1 && name === 'similarity_score' ? 'numeric' : 'text') as 'numeric' | 'text',
          get: () => '',
          rowId: () => '',
        })),
        noticeColumn<never>(notice, () => ''),
      ];
      const result = serializeCsv(cols, []);
      if (!result.ok) throw new Error('expected ok');
      const body = result.text.slice(1);
      expect(result.text.charCodeAt(0)).toBe(0xfeff);
      expect(body.endsWith('\r\n')).toBe(true);
      expect(body.indexOf('\r\n')).toBe(body.length - 2);
      expect(body.match(/\n/g)).toHaveLength(1);
      const parsed = parseCsvStrict(body);
      expect(parsed).toHaveLength(1);
      expect(parsed[0]).toHaveLength(names.length + 1);
      const last = parsed[0]?.[names.length]?.value ?? '';
      expect(last).toBe(`notice: ${notice}`);
      expect(last).toMatch(/Reference date: (2026-11-02|none \(no validation run\))\./);
      expect(last).toContain('Severity configuration: sev_3f9a0c1d2b4e5f60.');
    },
  );
});
