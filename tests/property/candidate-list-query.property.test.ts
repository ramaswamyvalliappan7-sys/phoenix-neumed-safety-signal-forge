// Property 23 (candidate part, task 15.2): the candidate filters and search return exactly the
// matching pairs (design 5.7, 12.4; ADS-7.5 to ADS-7.8). Pairs are built directly as the
// minimal fields the pure functions read; no screening is run. All values are invented.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DISPOSITIONS } from '../../src/core/decisions/index.ts';
import type {
  BandId,
  DecisionEntry,
  Disposition,
  PairRelationship,
  RecordId,
  SourceValue,
} from '../../src/core/types.ts';
import type { CandidateListEntry } from '../../src/services/candidate-reader.ts';
import {
  EMPTY_CANDIDATE_FILTER,
  NOT_YET_REVIEWED,
  bandChoices,
  filterCandidates,
  hasCandidateFilters,
  type CandidateFilter,
  type DispositionFilter,
} from '../../src/services/candidate-list-query.ts';
import { deepFreeze } from '../support/stored-case.ts';

const TIMEOUT_MS = 120_000;
const RELATIONSHIPS: readonly PairRelationship[] = ['Same_Batch', 'Cross_Import', 'Batch_Unknown'];
const BANDS: readonly BandId[] = ['band_high', 'band_medium', 'band_low'];
const PLACEHOLDER = '[REDACTED]';
// A small alphabet in mixed case, so that matches, partial matches, and ties are frequent.
const REFERENCES = ['SYN-0001', 'syn-0001', 'SYN-0002', 'Ref-AB', 'ref-ab', 'XY9'] as const;
const FILTER_OPTIONS: readonly DispositionFilter[] = [NOT_YET_REVIEWED, ...DISPOSITIONS];

function plain(text: string): SourceValue {
  return { text, blank: false, explicitUnknown: false, redacted: false };
}

const caseReference: fc.Arbitrary<SourceValue | null> = fc.oneof(
  { weight: 5, arbitrary: fc.constantFrom(...REFERENCES).map(plain) },
  { weight: 1, arbitrary: fc.constant({ ...plain(''), blank: true }) },
  { weight: 1, arbitrary: fc.constant({ ...plain(PLACEHOLDER), redacted: true }) },
  { weight: 1, arbitrary: fc.constant(null) },
);

function recordId(n: number): RecordId {
  return `rec_00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}

const record = fc.record({
  recordId: fc.integer({ min: 1, max: 40 }).map(recordId),
  caseReference,
});

const currentDisposition: fc.Arbitrary<Disposition | null> = fc.constantFrom<Disposition | null>(
  null,
  ...DISPOSITIONS,
);

const entry: fc.Arbitrary<CandidateListEntry> = fc
  .record({
    a: record,
    b: record,
    relationship: fc.constantFrom(...RELATIONSHIPS),
    band: fc.constantFrom(...BANDS),
    limited: fc.boolean(),
    disposition: currentDisposition,
    label: fc.constantFrom('High', 'Medium', 'Low', null),
  })
  .map(
    (v) =>
      ({
        pair: { relationship: v.relationship, band: v.band, limitedInformation: v.limited },
        records: [
          { ...v.a, batchId: null, found: true },
          { ...v.b, batchId: null, found: true },
        ],
        bandLabel: v.label,
        currentDisposition:
          v.disposition === null ? null : ({ disposition: v.disposition } as DecisionEntry),
      }) as unknown as CandidateListEntry,
  );

// Entries get a unique rank marker so ordering can be checked by identity.
const entries = fc.array(entry, { maxLength: 14 });

const filter: fc.Arbitrary<CandidateFilter> = fc.record({
  relationship: fc.constantFrom<PairRelationship | null>(null, ...RELATIONSHIPS),
  band: fc.constantFrom<BandId | null>(null, ...BANDS),
  disposition: fc.constantFrom<DispositionFilter | null>(null, ...FILTER_OPTIONS),
  limitedInformation: fc.constantFrom<boolean | null>(null, true, false),
  search: fc.oneof(
    fc.constant(''),
    fc.constantFrom('   ', 'syn', 'SYN-0001', 'ref', 'REF-ab', '000000000003', 'xy9', 'nomatch'),
  ),
});

/** Independent oracle: each condition is written out separately. */
function oracle(list: readonly CandidateListEntry[], f: CandidateFilter): CandidateListEntry[] {
  const needle = f.search.trim().toLowerCase();
  return list.filter((e) => {
    if (f.relationship !== null && e.pair.relationship !== f.relationship) return false;
    if (f.band !== null && e.pair.band !== f.band) return false;
    if (f.limitedInformation !== null && e.pair.limitedInformation !== f.limitedInformation) {
      return false;
    }
    if (f.disposition === NOT_YET_REVIEWED && e.currentDisposition !== null) return false;
    if (
      f.disposition !== null &&
      f.disposition !== NOT_YET_REVIEWED &&
      e.currentDisposition?.disposition !== f.disposition
    ) {
      return false;
    }
    if (needle === '') return true;
    return e.records.some(
      (r) =>
        r.recordId.toLowerCase().includes(needle) ||
        (r.caseReference !== null &&
          !r.caseReference.blank &&
          r.caseReference.text.toLowerCase().includes(needle)),
    );
  });
}

describe('Property 23 (candidate list): filters and search return exactly the matching pairs', () => {
  it(
    'returns exactly the pairs that meet every set condition, in the input order',
    () => {
      fc.assert(
        fc.property(entries, filter, (list, f) => {
          const result = filterCandidates(list, f);
          const expected = oracle(list, f);
          expect(result).toHaveLength(expected.length);
          result.forEach((e, i) => {
            expect(e).toBe(expected[i]);
          });
        }),
        { numRuns: 300 },
      );
    },
    TIMEOUT_MS,
  );

  it(
    'combines the conditions with AND: the result is the intersection of the single-condition results',
    () => {
      fc.assert(
        fc.property(entries, filter, (list, f) => {
          const each: CandidateFilter[] = [
            { ...EMPTY_CANDIDATE_FILTER, relationship: f.relationship },
            { ...EMPTY_CANDIDATE_FILTER, band: f.band },
            { ...EMPTY_CANDIDATE_FILTER, disposition: f.disposition },
            { ...EMPTY_CANDIDATE_FILTER, limitedInformation: f.limitedInformation },
            { ...EMPTY_CANDIDATE_FILTER, search: f.search },
          ];
          const sets = each.map((single) => new Set(filterCandidates(list, single)));
          const intersection = list.filter((e) => sets.every((s) => s.has(e)));
          const result = filterCandidates(list, f);
          expect(result).toHaveLength(intersection.length);
          result.forEach((e, i) => {
            expect(e).toBe(intersection[i]);
          });
        }),
        { numRuns: 300 },
      );
    },
    TIMEOUT_MS,
  );

  it(
    'clearing every condition, or a blank search, returns every pair in the same order',
    () => {
      fc.assert(
        fc.property(entries, filter, fc.constantFrom('', ' ', '   '), (list, f, blank) => {
          expect(hasCandidateFilters(EMPTY_CANDIDATE_FILTER)).toBe(false);
          const cleared = filterCandidates(list, EMPTY_CANDIDATE_FILTER);
          expect(cleared).toHaveLength(list.length);
          cleared.forEach((e, i) => {
            expect(e).toBe(list[i]);
          });
          const blankSearch = filterCandidates(list, { ...EMPTY_CANDIDATE_FILTER, search: blank });
          expect(blankSearch).toHaveLength(list.length);
          // Narrowing never reorders: the result is a subsequence of the input.
          const result = filterCandidates(list, f);
          let from = 0;
          for (const e of result) {
            const at = list.indexOf(e, from);
            expect(at).toBeGreaterThanOrEqual(from);
            from = at + 1;
          }
        }),
        { numRuns: 200 },
      );
    },
    TIMEOUT_MS,
  );

  it(
    'search ignores letter case and reads the Record_ID and Case_Reference of both records',
    () => {
      fc.assert(
        fc.property(
          entries.filter((list) => list.length > 0),
          fc.nat(),
          fc.constantFrom(0, 1),
          fc.constantFrom('recordId', 'caseReference'),
          fc.boolean(),
          (list, pick, side, field, upper) => {
            const target = list[pick % list.length];
            const rec = target?.records[side as 0 | 1];
            if (target === undefined || rec === undefined) return;
            const source =
              field === 'recordId'
                ? rec.recordId
                : rec.caseReference !== null && !rec.caseReference.blank
                  ? rec.caseReference.text
                  : null;
            if (source === null) return;
            const typed = upper ? source.toUpperCase() : source.toLowerCase();
            const result = filterCandidates(list, { ...EMPTY_CANDIDATE_FILTER, search: typed });
            expect(result).toContain(target);
            const flipped = filterCandidates(list, {
              ...EMPTY_CANDIDATE_FILTER,
              search: upper ? typed.toLowerCase() : typed.toUpperCase(),
            });
            expect(flipped).toEqual(result);
          },
        ),
        { numRuns: 300 },
      );
    },
    TIMEOUT_MS,
  );

  it(
    '"Not yet reviewed" selects exactly the pairs without a Decision_Entry and never a reviewed pair',
    () => {
      fc.assert(
        fc.property(entries, (list) => {
          const unreviewed = filterCandidates(list, {
            ...EMPTY_CANDIDATE_FILTER,
            disposition: NOT_YET_REVIEWED,
          });
          expect(unreviewed).toEqual(list.filter((e) => e.currentDisposition === null));
          for (const d of DISPOSITIONS) {
            const reviewed = filterCandidates(list, { ...EMPTY_CANDIDATE_FILTER, disposition: d });
            expect(reviewed.every((e) => e.currentDisposition?.disposition === d)).toBe(true);
            expect(reviewed.some((e) => unreviewed.includes(e))).toBe(false);
          }
        }),
        { numRuns: 150 },
      );
    },
    TIMEOUT_MS,
  );

  it(
    'filters by the stored band identifier, not its label, and changes no input',
    () => {
      fc.assert(
        fc.property(entries, filter, (list, f) => {
          const frozen = deepFreeze(JSON.parse(JSON.stringify(list)) as CandidateListEntry[]);
          const before = JSON.stringify(frozen);
          filterCandidates(frozen, f);
          bandChoices(frozen);
          expect(JSON.stringify(frozen)).toBe(before);
          const choices = bandChoices(list);
          expect(choices.map((c) => c.id)).toEqual([...new Set(list.map((e) => e.pair.band))]);
          // A label never selects: filtering by a label text finds no band.
          expect(filterCandidates(list, { ...EMPTY_CANDIDATE_FILTER, band: 'High' })).toHaveLength(
            0,
          );
        }),
        { numRuns: 150 },
      );
    },
    TIMEOUT_MS,
  );

  it('a blank Case_Reference never matches and a redacted one matches only its placeholder', () => {
    const blank = { ...plain(''), blank: true };
    const redacted = { ...plain(PLACEHOLDER), redacted: true };
    const make = (a: SourceValue | null, b: SourceValue | null): CandidateListEntry =>
      ({
        pair: { relationship: 'Same_Batch', band: 'band_low', limitedInformation: false },
        records: [
          { recordId: recordId(1), caseReference: a, batchId: null, found: true },
          { recordId: recordId(2), caseReference: b, batchId: null, found: true },
        ],
        bandLabel: null,
        currentDisposition: null,
      }) as unknown as CandidateListEntry;
    const list = [make(blank, redacted), make(null, plain('SYN-0009'))];
    const search = (text: string) =>
      filterCandidates(list, { ...EMPTY_CANDIDATE_FILTER, search: text });
    expect(search('redacted')).toEqual([list[0]]);
    expect(search('syn-0009')).toEqual([list[1]]);
    expect(search('original value not stored')).toEqual([]);
  });
});
