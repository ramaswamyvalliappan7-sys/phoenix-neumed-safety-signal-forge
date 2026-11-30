// Task 20.1: the export privacy gate, notice, file name, numeric cells, and serializer step.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CSV_NOTICE_STATEMENT, buildCsvNotice } from '../../../src/core/csv/index.ts';
import {
  EXPORT_COLUMNS,
  EXPORT_TYPES,
  buildExportNotice,
  exportFileName,
  pointsCell,
  recheckProjection,
  screenProjection,
  serializeProjection,
  tenthsCell,
  type ExportType,
} from '../../../src/core/exports/index.ts';
import { REDACTED_PLACEHOLDER, screenValue } from '../../../src/core/privacy/screen.ts';
import { recId } from '../../support/candidate.ts';
import { decId } from '../../support/decision.ts';
import { parseCsvStrict } from '../../support/csv.ts';
import { STRONG_VALUES, VALID_IDENTIFIER, validRow } from '../../support/export-rows.ts';
import { deepFreeze } from '../../support/stored-case.ts';

function screened(type: ExportType) {
  return EXPORT_COLUMNS[type].filter((c) => c.handling.kind === 'screened');
}
function identifiers(type: ExportType) {
  return EXPORT_COLUMNS[type].filter((c) => c.handling.kind === 'generated-id');
}

describe('export privacy gate: valid rows', () => {
  it('passes a valid row of every export unchanged', () => {
    for (const type of EXPORT_TYPES) {
      const row = deepFreeze(validRow(type));
      const result = screenProjection(EXPORT_COLUMNS[type], [row]);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.rows[0]?.cells).toEqual(row.cells);
        expect(result.redactedCount).toBe(0);
        expect(recheckProjection(EXPORT_COLUMNS[type], result.rows)).toBeNull();
      }
    }
  });

  it('accepts valid generated identifiers that the pattern screener would flag', () => {
    // Why generated identifiers are format-checked: a digit run inside the identifier matches the
    // telephone-like pattern (documented deviation from literal ADS-18.6, scientific-lead decision).
    const flagged = screenValue('record_id', recId(1));
    expect(flagged.matches.some((m) => m.strength === 'strong')).toBe(true);
    const row = validRow('validation-report');
    expect(row.cells['record_id']).toBe(recId(1));
    expect(screenProjection(EXPORT_COLUMNS['validation-report'], [row]).ok).toBe(true);
  });

  it('accepts the fixed Batch unknown label, screened like other text', () => {
    const row = validRow('candidate-list', { batch_id_a: 'Batch unknown' });
    expect(screenProjection(EXPORT_COLUMNS['candidate-list'], [row]).ok).toBe(true);
    for (const bad of ['batch unknown', 'Batch unknown ', 'Batch  unknown', ' Batch unknown']) {
      const result = screenProjection(EXPORT_COLUMNS['candidate-list'], [
        validRow('candidate-list', { batch_id_a: bad }),
      ]);
      expect(result.ok).toBe(false);
    }
  });
});

describe('export privacy gate: screened text columns', () => {
  it('refuses a strong match in every screened column of every export', () => {
    for (const type of EXPORT_TYPES) {
      for (const column of screened(type)) {
        for (const strong of STRONG_VALUES) {
          const row = validRow(type, { [column.name]: strong.text });
          const result = screenProjection(EXPORT_COLUMNS[type], [row]);
          expect(result.ok, `${type}.${column.name}`).toBe(false);
          if (result.ok) continue;
          expect(result.kind).toBe('privacy');
          expect(result.field).toBe(column.name);
          expect(result.rowId).toBe(row.refusalIdByColumn?.[column.name] ?? row.refusalId);
          if (result.kind === 'privacy') expect(result.category).toBe(strong.category);
          // The refusal carries no part of the value (INT-2.6, ADS-18.7).
          const serialized = JSON.stringify(result);
          for (const piece of ['reviewer.demo', 'example.invalid', 'MRN', '+00']) {
            expect(serialized).not.toContain(piece);
          }
        }
      }
    }
  });

  it('replaces a weak match with [REDACTED] in the projection only', () => {
    for (const type of EXPORT_TYPES) {
      for (const column of screened(type)) {
        const row = deepFreeze(validRow(type, { [column.name]: 'Dr Alpha' }));
        const result = screenProjection(EXPORT_COLUMNS[type], [row]);
        expect(result.ok, `${type}.${column.name}`).toBe(true);
        if (!result.ok) continue;
        expect(result.rows[0]?.cells[column.name]).toBe(REDACTED_PLACEHOLDER);
        expect(result.redactedCount).toBe(1);
        expect(row.cells[column.name]).toBe('Dr Alpha'); // the input row is unchanged
        expect(recheckProjection(EXPORT_COLUMNS[type], result.rows)).toBeNull();
      }
    }
  });

  it('never keeps the raw text of a redacted value in the output rows', () => {
    const row = validRow('decision-history', { rationale: 'Agreed with Mr. Example after review' });
    const result = screenProjection(EXPORT_COLUMNS['decision-history'], [row]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(JSON.stringify(result.rows)).not.toContain('Example');
  });

  it('refuses the whole export when only one of many rows has a strong match', () => {
    const rows = [
      validRow('reviewer-comments'),
      validRow('reviewer-comments', { comment: 'Call +00 000 000 0000' }),
    ];
    expect(screenProjection(EXPORT_COLUMNS['reviewer-comments'], rows).ok).toBe(false);
  });

  it('screens timestamps, dates, and enumerations like any other text, with no match', () => {
    const fixed = [
      'Exact_Match',
      'Approximate_Match',
      'Conflict',
      'No_Match',
      'Missing',
      'Unknown_Stated',
      'Not_Comparable',
      'Same_Batch',
      'Cross_Import',
      'Batch_Unknown',
      'Error',
      'Warning',
      'Information',
      'Rule output',
      'Human comment',
      'Potential duplicate',
      'Not a duplicate',
      'Insufficient information',
      'Not yet reviewed',
      'yes',
      'no',
      'Batch unknown',
    ];
    for (const text of fixed) expect(screenValue('x', text).matches, text).toEqual([]);
    fc.assert(
      fc.property(
        fc.date({
          min: new Date('2000-01-01T00:00:00.000Z'),
          max: new Date('2099-12-31T23:59:59.999Z'),
          noInvalidDate: true,
        }),
        (date) => {
          const iso = date.toISOString();
          expect(screenValue('recorded_at', iso).matches).toEqual([]);
          expect(screenValue('reference_date', iso.slice(0, 10)).matches).toEqual([]);
        },
      ),
      { numRuns: 500 },
    );
  });
});

describe('export privacy gate: generated identifier columns', () => {
  it('refuses a malformed identifier in every identifier column of every export', () => {
    for (const type of EXPORT_TYPES) {
      for (const column of identifiers(type)) {
        const ok = String(validRow(type).cells[column.name]);
        const malformed = [
          ` ${ok}`,
          `${ok} `,
          `${ok}\n`,
          `${ok} reviewer.demo@example.invalid`,
          ok.toUpperCase(),
          ok.replace(/[0-9]/, '\uFF10'),
          `x${ok}`,
          '',
          'Patient MRN 0000000',
          REDACTED_PLACEHOLDER,
        ].filter((value) => value !== ok);
        for (const value of malformed) {
          // Keep a valid row identifier so the refusal can name the row.
          const base = validRow(type);
          const row = { ...base, cells: { ...base.cells, [column.name]: value } };
          const result = screenProjection(EXPORT_COLUMNS[type], [row]);
          expect(result.ok, `${type}.${column.name} ${JSON.stringify(value)}`).toBe(false);
          if (result.ok) continue;
          expect(result.kind).toBe('identifier');
          expect(result.field).toBe(column.name);
          // The refusal names the column only, never the malformed value.
          expect(JSON.stringify(result)).not.toContain('reviewer.demo');
          expect(JSON.stringify(result)).not.toContain('MRN');
          expect(recheckProjection(EXPORT_COLUMNS[type], [row])).not.toBeNull();
        }
      }
    }
  });

  it('refuses a malformed row identifier without showing it', () => {
    const base = validRow('decision-history');
    const row = { ...base, rowId: 'Patient MRN 0000000' };
    const result = screenProjection(EXPORT_COLUMNS['decision-history'], [row]);
    expect(result).toEqual({ ok: false, kind: 'identifier', field: 'row_identifier', rowId: null });
  });

  it('refuses a missing or non-text cell without showing a value', () => {
    const base = validRow('reviewer-comments');
    const cells: Record<string, string | number> = { ...base.cells };
    delete cells['comment'];
    expect(screenProjection(EXPORT_COLUMNS['reviewer-comments'], [{ ...base, cells }])).toEqual({
      ok: false,
      kind: 'cell',
      field: 'comment',
      rowId: base.refusalId,
    });
    const numberInText = validRow('reviewer-comments', { comment: 5 });
    expect(screenProjection(EXPORT_COLUMNS['reviewer-comments'], [numberInText]).ok).toBe(false);
  });
});

describe('export notice', () => {
  const parts = {
    referenceDate: '2026-11-02',
    severityConfigurationId: VALID_IDENTIFIER['severity-configuration-id'],
    configurationVersions: [VALID_IDENTIFIER['configuration-version']],
  };

  it('keeps the locked wording and includes the identifiers', () => {
    const notice = buildExportNotice(parts);
    expect(notice).toEqual({
      ok: true,
      text: buildCsvNotice({
        referenceDate: '2026-11-02',
        severityConfigurationId: 'sev_0123456789abcdef',
        configurationVersion: 'cfg_0123456789abcdef',
      }),
    });
    if (notice.ok) {
      expect(notice.text).toContain(CSV_NOTICE_STATEMENT);
      expect(notice.text).toContain('Reference date: 2026-11-02.');
      expect(notice.text).toContain('Severity configuration: sev_0123456789abcdef.');
      expect(notice.text).toContain('Configuration version: cfg_0123456789abcdef.');
    }
    expect(screenValue('notice', CSV_NOTICE_STATEMENT).matches).toEqual([]);
  });

  it('writes "none (no validation run)" and omits the version for non-screening exports', () => {
    const notice = buildExportNotice({
      referenceDate: null,
      severityConfigurationId: parts.severityConfigurationId,
    });
    expect(notice.ok && notice.text.includes('Reference date: none (no validation run).')).toBe(
      true,
    );
    expect(notice.ok && notice.text.includes('Configuration version')).toBe(false);
  });

  it('refuses a malformed embedded identifier', () => {
    expect(buildExportNotice({ ...parts, severityConfigurationId: 'sev_BAD' })).toEqual({
      ok: false,
      kind: 'identifier',
    });
    expect(buildExportNotice({ ...parts, configurationVersions: ['cfg_short'] })).toEqual({
      ok: false,
      kind: 'identifier',
    });
    expect(buildExportNotice({ ...parts, configurationVersions: [] })).toEqual({
      ok: false,
      kind: 'identifier',
    });
    expect(
      buildExportNotice({
        ...parts,
        severityConfigurationId: 'sev_0123456789abcdef reviewer.demo@example.invalid',
      }),
    ).toEqual({ ok: false, kind: 'identifier' });
  });

  it('screens the ordinary notice text', () => {
    const result = buildExportNotice({ ...parts, referenceDate: 'reviewer.demo@example.invalid' });
    expect(result).toEqual({ ok: false, kind: 'privacy', category: 'email-like' });
    expect(JSON.stringify(result)).not.toContain('reviewer.demo');
  });
});

describe('export numeric cells and serializer step', () => {
  it('writes integer tenths and whole-tenth points, and rejects everything else', () => {
    expect(tenthsCell(-150)).toBe('-15');
    expect(tenthsCell(0)).toBe('0');
    expect(tenthsCell(748)).toBe('74.8');
    for (const bad of [7.5, Number.NaN, undefined, null, '12', Infinity]) {
      expect(tenthsCell(bad)).toBeNaN();
    }
    expect(pointsCell(80)).toBe('80');
    expect(pointsCell(12.5)).toBe('12.5');
    for (const bad of [0.25, Number.NaN, undefined, '3']) expect(pointsCell(bad)).toBeNaN();
  });

  it('creates a one-line file with the full notice for zero rows', () => {
    for (const type of EXPORT_TYPES) {
      const notice = 'Synthetic demonstration data only. Test notice.';
      const result = serializeProjection(EXPORT_COLUMNS[type], [], notice);
      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      expect(result.text.startsWith('\uFEFF')).toBe(true);
      const lines = result.text.slice(1).split('\r\n');
      expect(lines).toHaveLength(2); // the header line and the empty rest after the final CRLF
      expect(lines[1]).toBe('');
      const header = parseCsvStrict(result.text.slice(1))[0] ?? [];
      expect(header).toHaveLength(EXPORT_COLUMNS[type].length + 1);
      expect(header.at(-1)?.value).toBe(`notice: ${notice}`);
    }
  });

  it('writes negative numbers unquoted and text always quoted', () => {
    const row = validRow('decision-history', { similarity_score: '-15' });
    const result = serializeProjection(EXPORT_COLUMNS['decision-history'], [row], 'n');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const table = parseCsvStrict(result.text.slice(1));
    const index = EXPORT_COLUMNS['decision-history'].findIndex(
      (c) => c.name === 'similarity_score',
    );
    expect(table[1]?.[index]).toEqual({ value: '-15', quoted: false });
    expect(table[1]?.[0]?.quoted).toBe(true);
  });

  it('creates no file when a numeric cell is invalid, and names the column and row', () => {
    const row = validRow('decision-history', { similarity_score: Number.NaN });
    const projected = screenProjection(EXPORT_COLUMNS['decision-history'], [row]);
    expect(projected.ok).toBe(true);
    if (!projected.ok) return;
    expect(serializeProjection(EXPORT_COLUMNS['decision-history'], projected.rows, 'n')).toEqual({
      ok: false,
      column: 'similarity_score',
      rowId: row.rowId,
    });
  });
});

describe('export file name', () => {
  it('uses the documented type labels and the UTC timestamp', () => {
    const at = '2026-11-02T14:05:09.123Z';
    expect(exportFileName('candidate-list', at)).toBe('pnssf_candidates_20261102T140509123Z.csv');
    expect(exportFileName('decision-history', at)).toBe('pnssf_decisions_20261102T140509123Z.csv');
    expect(exportFileName('validation-report', at)).toBe(
      'pnssf_validation-report_20261102T140509123Z.csv',
    );
    expect(exportFileName('reviewer-comments', at)).toBe(
      'pnssf_reviewer-comments_20261102T140509123Z.csv',
    );
  });

  it('refuses a timestamp that is not a real UTC ISO 8601 value', () => {
    for (const bad of ['2026-11-02', '2026-13-02T14:05:09.123Z', '2026-11-02T14:05:09Z', 'x', '']) {
      expect(exportFileName('candidate-list', bad)).toBeNull();
    }
  });
});

describe('privacy refusal identifiers (ADS-18.7)', () => {
  const STRONG = 'Reviewer at reviewer.demo@example.invalid';

  it('show a Record_ID or Decision_Entry_ID for each export, never a Pair_Key or Comment_ID', () => {
    const expected: Record<ExportType, string> = {
      'validation-report': recId(1),
      'candidate-list': recId(1),
      'decision-history': decId(1),
      'reviewer-comments': recId(1),
    };
    for (const type of EXPORT_TYPES) {
      const column = screened(type)[0]?.name ?? '';
      const result = screenProjection(EXPORT_COLUMNS[type], [validRow(type, { [column]: STRONG })]);
      expect(result).toMatchObject({
        ok: false,
        kind: 'privacy',
        field: column,
        rowId: expected[type],
      });
      const shown = JSON.stringify(result);
      expect(shown).not.toContain('|'); // no Pair_Key
      expect(shown).not.toContain('com_'); // no Comment_ID
      expect(shown).not.toContain('reviewer.demo');
    }
  });

  it('maps candidate fields to record A, record B, or the lower Record_ID for pair-level fields', () => {
    const mapping: [string, string][] = [
      ['case_reference_a', recId(1)],
      ['batch_id_a', recId(1)],
      ['case_reference_b', recId(2)],
      ['batch_id_b', recId(2)],
      ['pair_relationship', recId(1)],
      ['similarity_band', recId(1)],
      ['outcome_sex', recId(1)],
      ['current_disposition', recId(1)],
      ['lower_record_id', recId(1)],
      ['screening_run_id', recId(1)],
    ];
    for (const [field, id] of mapping) {
      const result = screenProjection(EXPORT_COLUMNS['candidate-list'], [
        validRow('candidate-list', { [field]: STRONG }),
      ]);
      expect(result.ok, field).toBe(false);
      if (!result.ok) {
        expect(result.field).toBe(field);
        expect(result.rowId, field).toBe(id);
      }
    }
  });

  it('shows null, never an unchecked value, when no permitted identifier can be established', () => {
    const base = validRow('decision-history', { rationale: STRONG });
    const unsafe = [
      'Patient MRN 0000000',
      `${recId(1)}|${recId(2)}`,
      'com_00000000-0000-4000-8000-000000000001',
      ` ${decId(1)}`,
      '',
    ];
    for (const refusalId of unsafe) {
      const result = screenProjection(EXPORT_COLUMNS['decision-history'], [{ ...base, refusalId }]);
      expect(result).toMatchObject({ ok: false, kind: 'privacy', field: 'rationale', rowId: null });
    }
    const byColumn = validRow('candidate-list', { case_reference_b: STRONG });
    const result = screenProjection(EXPORT_COLUMNS['candidate-list'], [
      { ...byColumn, refusalIdByColumn: { case_reference_b: 'not an identifier' } },
    ]);
    expect(result).toMatchObject({ ok: false, field: 'case_reference_b', rowId: null });
  });

  it('keeps the numeric-validation row identifier separate', () => {
    const row = validRow('candidate-list', { similarity_score: Number.NaN });
    const projected = screenProjection(EXPORT_COLUMNS['candidate-list'], [row]);
    expect(projected.ok).toBe(true);
    if (!projected.ok) return;
    expect(serializeProjection(EXPORT_COLUMNS['candidate-list'], projected.rows, 'n')).toEqual({
      ok: false,
      column: 'similarity_score',
      rowId: `${recId(1)}|${recId(2)}`, // the Pair_Key is allowed here (ADS-18.18), not in privacy refusals
    });
  });
});

describe('notice without a screening run', () => {
  const sev = VALID_IDENTIFIER['severity-configuration-id'];

  it('states exactly "Configuration version: none (no screening run)." and keeps the other fields', () => {
    const notice = buildExportNotice({
      referenceDate: null,
      severityConfigurationId: sev,
      noScreeningRun: true,
    });
    expect(notice.ok).toBe(true);
    if (!notice.ok) return;
    expect(notice.text).toContain(CSV_NOTICE_STATEMENT);
    expect(notice.text).toContain('Reference date: none (no validation run).');
    expect(notice.text).toContain(`Severity configuration: ${sev}.`);
    expect(notice.text.endsWith('Configuration version: none (no screening run).')).toBe(true);
    expect(notice.text).not.toMatch(/cfg_/);
  });

  it('refuses to combine "no screening run" with a stated version', () => {
    expect(
      buildExportNotice({
        referenceDate: null,
        severityConfigurationId: sev,
        noScreeningRun: true,
        configurationVersions: [VALID_IDENTIFIER['configuration-version']],
      }),
    ).toEqual({ ok: false, kind: 'identifier' });
  });
});

describe('export file names with millisecond precision', () => {
  it('differ for two timestamps one millisecond apart, and carry no source value', () => {
    const first = exportFileName('candidate-list', '2026-11-02T14:05:09.123Z');
    const second = exportFileName('candidate-list', '2026-11-02T14:05:09.124Z');
    expect(first).toBe('pnssf_candidates_20261102T140509123Z.csv');
    expect(second).toBe('pnssf_candidates_20261102T140509124Z.csv');
    expect(first).not.toBe(second);
    for (const type of EXPORT_TYPES) {
      expect(exportFileName(type, '2026-11-02T14:05:09.123Z')).toMatch(
        /^pnssf_(validation-report|candidates|decisions|reviewer-comments)_\d{8}T\d{9}Z\.csv$/,
      );
    }
  });

  it('is the same for the same millisecond (uniqueness is not guaranteed)', () => {
    expect(exportFileName('decision-history', '2026-11-02T14:05:09.123Z')).toBe(
      exportFileName('decision-history', '2026-11-02T14:05:09.123Z'),
    );
  });
});
