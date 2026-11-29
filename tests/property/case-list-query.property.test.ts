// Property 23 (case-list part): filters and search return exactly the matching items
// (task 13.1; design Property 23; INT-4.2 to INT-4.6). The candidate-list part is added by
// task 15.2.
//
// Entries are generated directly (as the CaseReader returns them) from small pools, so that
// Case_References, import times, Batch_IDs, and Finding counts repeat and sort ties occur.
// The expected results come from an oracle written here from the requirement text: a
// per-field substring check for search, separate severity and rule checks, and a key-tuple
// comparison for the order. All values are invented.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { BatchId, IsoUtc, RecordId, Severity, SourceValue } from '../../src/core/types.ts';
import type { CaseListEntry } from '../../src/services/case-reader.ts';
import {
  CASE_SORT_COLUMNS,
  DEFAULT_CASE_LIST_QUERY,
  clearCaseFilters,
  filterCases,
  queryCases,
  sortCases,
  type CaseListQuery,
  type CaseSortColumn,
  type SortDirection,
} from '../../src/services/case-list-query.ts';
import { deepFreeze } from '../support/stored-case.ts';

const TIMEOUT_MS = 120_000;
const RUNS = 400;
const SEVERITIES: readonly Severity[] = ['Error', 'Warning', 'Information'];
const RULES = ['BLANK-ONSET', 'CV-seriousness', 'DATE-PARTIAL', 'IMPORT-DUP-REFERENCE'] as const;
const BATCHES: readonly BatchId[] = [
  'bat_00000000-0000-4000-8000-00000000000a',
  'bat_00000000-0000-4000-8000-00000000000b',
];
const TIMES: readonly IsoUtc[] = ['2026-11-02T14:05:09.123Z', '2026-11-03T08:00:00.000Z'];
const PLACEHOLDER = '[REDACTED]';
/** Text that a generated redacted value replaced. It is never stored in an entry. */
const ORIGINAL_OF_REDACTED = 'Wilhelmina Quaxby';
const REFERENCES = ['DSS-0001', 'dss-0001', 'DEMO-7', 'Ref-Élan'];
const TEXTS = ['Tralimode', 'Headache', 'rash, generalised', 'ZENTRAVIR 20', 'élan vital'];

function rec(n: number): RecordId {
  return `rec_00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}

const plain = (text: string): SourceValue => ({
  text,
  blank: false,
  explicitUnknown: false,
  redacted: false,
});

const sourceValue: fc.Arbitrary<SourceValue> = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom(...TEXTS).map(plain) },
  {
    weight: 1,
    arbitrary: fc.constantFrom('', '   ').map((text) => ({ ...plain(text), blank: true })),
  },
  { weight: 1, arbitrary: fc.constant({ ...plain('Not reported'), explicitUnknown: true }) },
  { weight: 1, arbitrary: fc.constant({ ...plain(PLACEHOLDER), redacted: true }) },
);

const caseReference: fc.Arbitrary<SourceValue> = fc.oneof(
  { weight: 5, arbitrary: fc.constantFrom(...REFERENCES).map(plain) },
  { weight: 1, arbitrary: fc.constant({ ...plain(''), blank: true }) },
  { weight: 1, arbitrary: fc.constant({ ...plain(PLACEHOLDER), redacted: true }) },
);

function entryArb(n: number): fc.Arbitrary<CaseListEntry> {
  return fc
    .record({
      caseReference,
      others: fc.array(sourceValue, { maxLength: 4 }),
      batchId: fc.option(fc.constantFrom(...BATCHES), { nil: null }),
      importedAt: fc.option(fc.constantFrom(...TIMES), { nil: null, freq: 4 }),
      rowNumber: fc.integer({ min: 2, max: 4 }),
      counts: fc.tuple(fc.nat(2), fc.nat(2), fc.nat(2)),
      ruleIds: fc.subarray([...RULES]),
    })
    .map((g) => ({
      recordId: rec(n),
      caseReference: g.caseReference,
      batchId: g.batchId,
      importedAt: g.importedAt,
      rowNumber: g.rowNumber,
      findingCounts: { Error: g.counts[0], Warning: g.counts[1], Information: g.counts[2] },
      ruleIds: g.ruleIds,
      sourceFields: [
        { field: 'case_reference', value: g.caseReference },
        ...g.others.map((value, index) => ({ field: `field_${index}`, value })),
      ],
    }));
}

const entriesArb: fc.Arbitrary<CaseListEntry[]> = fc
  .uniqueArray(fc.integer({ min: 1, max: 0xffff }), { maxLength: 12 })
  .chain((ns) =>
    ns.length === 0 ? fc.constant<CaseListEntry[]>([]) : fc.tuple(...ns.map(entryArb)),
  );

/** Search texts: fragments of the pools in any letter case, whitespace, and random text. */
const searchArb: fc.Arbitrary<string> = fc.oneof(
  fc.constant(''),
  fc.constantFrom(' ', '   ', '\t'),
  fc
    .tuple(
      fc.constantFrom(...REFERENCES, ...TEXTS, PLACEHOLDER, 'Not reported', 'rec_0000', 'redacted'),
      fc.nat(12),
      fc.integer({ min: 1, max: 6 }),
      fc.constantFrom('same', 'upper', 'lower'),
      fc.constantFrom('', ' ', '  '),
    )
    .map(([text, from, length, letterCase, pad]) => {
      const piece = text.slice(from % text.length, (from % text.length) + length);
      const cased =
        letterCase === 'upper'
          ? piece.toUpperCase()
          : letterCase === 'lower'
            ? piece.toLowerCase()
            : piece;
      return `${pad}${cased}${pad}`;
    }),
  fc.constantFrom('Wilhelmina', ORIGINAL_OF_REDACTED, 'Blank', 'Stated as unknown'),
  fc.string({ maxLength: 4 }),
);

const queryArb: fc.Arbitrary<CaseListQuery> = fc.record({
  search: searchArb,
  severity: fc.option(fc.constantFrom(...SEVERITIES), { nil: null }),
  ruleId: fc.option(fc.constantFrom(...RULES, 'NO-SUCH-RULE'), { nil: null }),
  sortColumn: fc.constantFrom(...CASE_SORT_COLUMNS),
  sortDirection: fc.constantFrom<SortDirection>('ascending', 'descending'),
});

// ---------------------------------------------------------------------------------------
// Oracle, written from INT-4.2 to INT-4.5 and the documented sort rules.
// ---------------------------------------------------------------------------------------

function oracleMatches(entry: CaseListEntry, query: CaseListQuery): boolean {
  if (query.severity !== null && !(entry.findingCounts[query.severity] > 0)) return false;
  if (query.ruleId !== null && !entry.ruleIds.some((id) => id === query.ruleId)) return false;
  const needle = query.search.replace(/^\s+|\s+$/g, '');
  if (needle === '') return true;
  const lowered = needle.toLowerCase();
  const fields: string[] = [entry.recordId];
  for (const item of entry.sourceFields) if (!item.value.blank) fields.push(item.value.text);
  return fields.some((text) => text.toLowerCase().indexOf(lowered) !== -1);
}

type Key = { value: string | number | null; descending: boolean };

function oracleKeys(entry: CaseListEntry, column: CaseSortColumn, dir: SortDirection): Key[] {
  const d = dir === 'descending';
  const reference = entry.caseReference.blank ? null : entry.caseReference.text;
  const c = entry.findingCounts;
  const primary: Record<CaseSortColumn, Key[]> = {
    recordId: [{ value: entry.recordId, descending: d }],
    caseReference: [{ value: reference, descending: d }],
    findings: [
      { value: c.Error, descending: d },
      { value: c.Warning, descending: d },
      { value: c.Information, descending: d },
    ],
    importDate: [
      { value: entry.importedAt, descending: d },
      { value: entry.rowNumber, descending: d },
    ],
    batchId: [{ value: entry.batchId, descending: d }],
  };
  return [
    ...primary[column],
    { value: entry.importedAt, descending: false },
    { value: entry.rowNumber, descending: false },
    { value: entry.recordId, descending: false },
  ];
}

function compareKeys(a: Key[], b: Key[]): number {
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    const y = b[i];
    if (x === undefined || y === undefined) break;
    if (x.value === y.value) continue;
    // Missing values come last whatever the direction.
    if (x.value === null) return 1;
    if (y.value === null) return -1;
    const less = x.value < y.value;
    return (less ? -1 : 1) * (x.descending ? -1 : 1);
  }
  return 0;
}

function oracleQuery(entries: readonly CaseListEntry[], query: CaseListQuery): RecordId[] {
  return entries
    .filter((entry) => oracleMatches(entry, query))
    .map((entry) => ({ entry, keys: oracleKeys(entry, query.sortColumn, query.sortDirection) }))
    .sort((x, y) => compareKeys(x.keys, y.keys))
    .map((item) => item.entry.recordId);
}

function ids(entries: readonly CaseListEntry[]): RecordId[] {
  return entries.map((entry) => entry.recordId);
}

/** A deterministic reordering of the entries, chosen by fast-check. */
const permutationArb = fc.array(fc.nat(), { maxLength: 12 });

function reorder<T>(items: readonly T[], keys: readonly number[]): T[] {
  return items
    .map((item, index) => ({ item, key: keys[index] ?? index }))
    .sort((a, b) => a.key - b.key)
    .map((x) => x.item);
}

describe('Property 23 (case list): filters and search return exactly the matching cases', () => {
  it(
    'returns exactly the matching cases, once each, in the documented order, for any input order',
    () => {
      const seen = { noMatch: 0, someMatch: 0, repeatedReference: 0, tie: 0, search: 0 };
      fc.assert(
        fc.property(entriesArb, queryArb, permutationArb, (generated, query, keys) => {
          const entries = deepFreeze(generated);
          const snapshot = JSON.stringify(entries);
          const result = queryCases(entries, query);
          const expected = oracleQuery(entries, query);

          // 1, 2, 6: exactly the matching cases, in the expected order.
          expect(ids(result)).toEqual(expected);
          // 3: no case twice.
          expect(new Set(ids(result)).size).toBe(result.length);
          // 4: each result is the stored entry itself, with its own Record_ID.
          for (const entry of result) expect(entries).toContain(entry);
          // 1: every shown case meets every set condition.
          for (const entry of result) expect(oracleMatches(entry, query)).toBe(true);
          // 5, 8: the result does not depend on the input order (ties included).
          expect(ids(queryCases(reorder(entries, keys), query))).toEqual(expected);
          // 14: inputs unchanged.
          expect(JSON.stringify(entries)).toBe(snapshot);

          if (result.length === 0) seen.noMatch += 1;
          else seen.someMatch += 1;
          if (query.search.trim() !== '') seen.search += 1;
          const refs = entries
            .filter((e) => !e.caseReference.blank)
            .map((e) => e.caseReference.text);
          if (new Set(refs).size < refs.length) seen.repeatedReference += 1;
          for (let i = 1; i < result.length; i += 1) {
            const a = result[i - 1];
            const b = result[i];
            if (a !== undefined && b !== undefined && a.importedAt === b.importedAt) seen.tie += 1;
          }
        }),
        { numRuns: RUNS },
      );
      for (const [branch, count] of Object.entries(seen)) {
        expect(count, branch).toBeGreaterThan(0);
      }
    },
    TIMEOUT_MS,
  );

  it(
    'sorting is an ordered permutation and never changes membership',
    () => {
      fc.assert(
        fc.property(
          entriesArb,
          fc.constantFrom(...CASE_SORT_COLUMNS),
          fc.constantFrom<SortDirection>('ascending', 'descending'),
          (generated, column, direction) => {
            const entries = deepFreeze(generated);
            const sorted = sortCases(entries, column, direction);
            expect(sorted).toHaveLength(entries.length);
            expect(new Set(sorted)).toEqual(new Set(entries));
            const keys = sorted.map((entry) => oracleKeys(entry, column, direction));
            for (let i = 1; i < keys.length; i += 1) {
              const previous = keys[i - 1];
              const current = keys[i];
              if (previous !== undefined && current !== undefined) {
                expect(compareKeys(previous, current)).toBeLessThan(0);
              }
            }
          },
        ),
        { numRuns: RUNS },
      );
    },
    TIMEOUT_MS,
  );

  it(
    'clearing the filters shows every stored case; empty or blank search does not filter',
    () => {
      fc.assert(
        fc.property(
          entriesArb,
          queryArb,
          fc.constantFrom('', ' ', '  ', '\t', '\n '),
          (generated, query, blank) => {
            const entries = deepFreeze(generated);
            const cleared = clearCaseFilters(query);
            expect(cleared.sortColumn).toBe(query.sortColumn);
            expect(cleared.sortDirection).toBe(query.sortDirection);
            expect(new Set(ids(queryCases(entries, cleared)))).toEqual(new Set(ids(entries)));
            expect(queryCases(entries, cleared)).toHaveLength(entries.length);
            // A blank search gives the same cases as no search at all.
            expect(ids(queryCases(entries, { ...query, search: blank }))).toEqual(
              ids(queryCases(entries, { ...query, search: '' })),
            );
            // Default query: every case in the default order.
            expect(ids(queryCases(entries, DEFAULT_CASE_LIST_QUERY))).toEqual(
              oracleQuery(entries, DEFAULT_CASE_LIST_QUERY),
            );
          },
        ),
        { numRuns: RUNS },
      );
    },
    TIMEOUT_MS,
  );

  it(
    'search ignores letter case, keeps records with the same Case_Reference apart, and never finds replaced text',
    () => {
      fc.assert(
        fc.property(entriesArb, queryArb, (generated, query) => {
          const entries = deepFreeze(generated);
          const upper = filterCases(entries, { ...query, search: query.search.toUpperCase() });
          const lower = filterCases(entries, { ...query, search: query.search.toLowerCase() });
          expect(ids(upper)).toEqual(ids(lower));
          expect(ids(filterCases(entries, query))).toEqual(ids(lower));

          // Each record sharing a searched Case_Reference is its own row.
          for (const reference of REFERENCES) {
            const matching = entries.filter(
              (e) =>
                !e.caseReference.blank &&
                e.caseReference.text.toLowerCase() === reference.toLowerCase(),
            );
            const found = filterCases(entries, { ...DEFAULT_CASE_LIST_QUERY, search: reference });
            for (const entry of matching) expect(found).toContain(entry);
          }

          // The text a redacted value replaced is not stored, so it cannot be found; the
          // placeholder itself is shown and can be.
          expect(
            filterCases(entries, { ...DEFAULT_CASE_LIST_QUERY, search: ORIGINAL_OF_REDACTED }),
          ).toEqual([]);
          const withPlaceholder = entries.filter((e) =>
            e.sourceFields.some((item) => item.value.redacted && item.value.text === PLACEHOLDER),
          );
          const placeholderHits = filterCases(entries, {
            ...DEFAULT_CASE_LIST_QUERY,
            search: '[redacted]',
          });
          for (const entry of withPlaceholder) expect(placeholderHits).toContain(entry);
        }),
        { numRuns: RUNS },
      );
    },
    TIMEOUT_MS,
  );
});
