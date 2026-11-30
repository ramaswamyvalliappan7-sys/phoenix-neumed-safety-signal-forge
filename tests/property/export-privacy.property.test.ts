// @vitest-environment node
// Task 20.1 property tests:
// - P33 (extended for exports): a strong match in any screened column refuses the export and shows
//   only the field, a safe row identifier, and the category; weak matches become "[REDACTED]" in the
//   projection only; other text is unchanged.
// - P38: an export holds only its allowlisted columns, whatever else a row carries.
// - P27 (extended for exports): any sequence of exports leaves every stored item, the
//   Store_Revision, and the operation markers unchanged.
// All data is invented.
import 'fake-indexeddb/auto';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  EXPORT_COLUMNS,
  EXPORT_TYPES,
  screenProjection,
  recheckProjection,
  serializeProjection,
} from '../../src/core/exports/index.ts';
import { REDACTED_PLACEHOLDER, screenValue } from '../../src/core/privacy/screen.ts';
import { parseCsvStrict } from '../support/csv.ts';
import { exportFixture, exportHarness } from '../support/export.ts';
import { STRONG_VALUES, validRow } from '../support/export-rows.ts';
import { dumpStores, storeRevision } from '../support/import.ts';
import { withFreshIndexedDb } from '../support/storage.ts';

const SCREENED_TARGETS = EXPORT_TYPES.flatMap((type) =>
  EXPORT_COLUMNS[type]
    .filter((column) => column.handling.kind === 'screened')
    .map((column) => ({ type, column: column.name })),
);
const STRONG_CATEGORIES = [
  'email-like',
  'telephone-like',
  'national-id-like',
  'street-address-like',
  'labelled-identifier',
];

describe('P33 extended: export privacy invariant', () => {
  it('refuses a strong match anywhere and reveals only field, row identifier, and category', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...SCREENED_TARGETS),
        fc.constantFrom(...STRONG_VALUES),
        fc.constantFrom('', 'see: ', 'note '),
        fc.constantFrom('', ' end', '.'),
        fc.integer({ min: 1, max: 4 }),
        fc.nat(3),
        (target, strong, before, after, rowCount, position) => {
          const at = position % rowCount;
          const rows = Array.from({ length: rowCount }, (_, i) =>
            i === at
              ? validRow(target.type, { [target.column]: `${before}${strong.text}${after}` })
              : validRow(target.type),
          );
          const result = screenProjection(EXPORT_COLUMNS[target.type], rows);
          expect(result.ok).toBe(false);
          if (result.ok) return;
          expect(result.kind).toBe('privacy');
          expect(result.field).toBe(target.column);
          expect(result.rowId).toBe(
            rows[at]?.refusalIdByColumn?.[target.column] ?? rows[at]?.refusalId,
          );
          if (result.kind === 'privacy') expect(STRONG_CATEGORIES).toContain(result.category);
          const shown = JSON.stringify(result);
          for (const piece of ['reviewer.demo', 'example.invalid', 'MRN', '+00', 'see:', 'note']) {
            expect(shown).not.toContain(piece);
          }
        },
      ),
      { numRuns: 300 },
    );
  });

  it('keeps unflagged text, redacts weak matches, and never keeps raw flagged text', () => {
    const textArb = fc.oneof(
      fc.string({ maxLength: 40 }),
      fc.constantFrom(
        'Dr Alpha',
        'Seen by Reviewer Alpha',
        'Agreed with Mr. Example after review',
        'Plain synthetic note',
        'Patient MRN 0000000',
        'a@b.invalid',
      ),
    );
    fc.assert(
      fc.property(fc.constantFrom(...SCREENED_TARGETS), textArb, (target, text) => {
        const row = validRow(target.type, { [target.column]: text });
        const result = screenProjection(EXPORT_COLUMNS[target.type], [row]);
        const oracle = screenValue(target.column, text);
        const strong = oracle.matches.some((m) => m.strength === 'strong');
        if (strong) {
          expect(result.ok).toBe(false);
          return;
        }
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const cell = result.rows[0]?.cells[target.column];
        expect(cell).toBe(oracle.redacted ? REDACTED_PLACEHOLDER : text);
        expect(result.redactedCount).toBe(oracle.redacted ? 1 : 0);
        expect(recheckProjection(EXPORT_COLUMNS[target.type], result.rows)).toBeNull();
      }),
      { numRuns: 400 },
    );
  });
});

describe('P38: exports never include excluded content', () => {
  it('writes only the allowlisted columns, whatever else a row carries', () => {
    const extraKey = fc.constantFrom(
      'narrative',
      'file_name',
      'source_data',
      'patient_age',
      'batch_file_name',
      'import_report',
      'extra_value',
    );
    fc.assert(
      fc.property(
        fc.constantFrom(...EXPORT_TYPES),
        fc.array(fc.tuple(extraKey, fc.stringMatching(/^[a-z0-9]{6,12}$/)), {
          minLength: 1,
          maxLength: 6,
        }),
        (type, extras) => {
          const base = validRow(type);
          const cells: Record<string, string | number> = { ...base.cells };
          for (const [key, value] of extras) cells[key] = `zzx${value}`;
          const columns = EXPORT_COLUMNS[type];
          const projected = screenProjection(columns, [{ ...base, cells }]);
          expect(projected.ok).toBe(true);
          if (!projected.ok) return;
          const csv = serializeProjection(columns, projected.rows, 'Synthetic test notice.');
          expect(csv.ok).toBe(true);
          if (!csv.ok) return;
          expect(csv.text).not.toContain('zzx');
          const header = (parseCsvStrict(csv.text.slice(1))[0] ?? []).map((c) => c.value);
          expect(header).toEqual([...columns.map((c) => c.name), 'notice: Synthetic test notice.']);
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe('P27 extended: exports change nothing', () => {
  const fresh = withFreshIndexedDb();

  it('leaves every store, the Store_Revision, and the operation markers unchanged', async () => {
    const db = await fresh.open();
    await exportFixture(db);
    const before = await dumpStores(db);
    const revision = await storeRevision(db);
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.record({ type: fc.constantFrom(...EXPORT_TYPES), optIn: fc.boolean() }), {
          minLength: 1,
          maxLength: 6,
        }),
        async (requests) => {
          const h = exportHarness(db);
          for (const r of requests) {
            const outcome = await h.service.exportCsv({
              type: r.type,
              includeHumanComments: r.optIn,
            });
            const refused = r.type === 'reviewer-comments' && !r.optIn;
            expect(outcome.kind).toBe(
              refused ? 'refused-comments-not-enabled' : 'download-started',
            );
          }
          expect(await dumpStores(db)).toEqual(before);
          expect(await storeRevision(db)).toBe(revision);
        },
      ),
      { numRuns: 12 },
    );
  }, 120_000);
});
