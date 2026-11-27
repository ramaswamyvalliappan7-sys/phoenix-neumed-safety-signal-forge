// Property-based tests for symmetry and determinism of whole pairs and whole pure-core
// runs (task 6.6; design Properties 15 and 16; ADS-5.7, ADS-5.8).
//
// Scope note: a run here is the test harness in tests/support/candidate.ts, which chains
// enumeratePairs, comparePair, scoreOutcomes, assignBand, decideListing, explainPair,
// classifyRelationship, the listing filter, and rankCandidates. The screening worker and
// ScreeningService (task 9.2) do not exist yet, so these tests check the pure core only;
// scorePairFast (task 6.7) is checked against this detailed path by Property 30. Records come from the invented baseline row with a few
// columns changed, through the real screenRow, mapRow, normalizeIntake, and toComparable
// steps. fast-check prints the seed and the shrunk counterexample of any failure.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { BatchId, ComparableRecord, RecordId, ScreeningConfig } from '../../src/core/types.ts';
import {
  BATCH_1,
  BATCH_2,
  FINISHED_B,
  RUN_A,
  RUN_B,
  listedRanked,
  screenPair,
  withoutRunFields,
} from '../support/candidate.ts';
import { cfg, configWith, record } from '../support/compare-pair.ts';
import { deepFreeze } from '../support/stored-case.ts';

const NUM_RUNS = 500; // pure functions (design, Testing Strategy)
const TIMEOUT_MS = 180_000;

// Invented column variants; lower-case words avoid the name-like privacy rule.
const VARIANTS: Readonly<Record<string, readonly string[]>> = {
  case_reference: ['SYN-0001', 'SYN-0002', 'syn 0001'],
  patient_age: ['34', '36', '70'],
  patient_sex: ['female', 'male', ''],
  suspect_1_name: ['Zentravir', 'zentravire', 'Corvamib'],
  event_1_term: ['Rash generalised', 'rash, generalised', 'Headache'],
  event_1_onset_date: ['2026-02-22', '2026-02-24', '2026-08-30', '2026-02'],
  narrative: [
    'Patient developed a generalised rash 2 days after starting Zentravir.',
    'generalised rash after starting zentravir',
    'headache resolved without treatment',
  ],
};
const COLUMNS = Object.keys(VARIANTS);

const built = new Map<string, ComparableRecord>();
function comparableFor(choice: readonly number[]): ComparableRecord {
  const key = choice.join(',');
  let r = built.get(key);
  if (r === undefined) {
    const overrides: Record<string, string> = {};
    COLUMNS.forEach((col, i) => {
      const options = VARIANTS[col] as readonly string[];
      overrides[col] = options[(choice[i] ?? 0) % options.length] as string;
    });
    r = deepFreeze(record(overrides));
    built.set(key, r);
  }
  return r;
}

const recordContent = fc.record({
  choice: fc.array(fc.nat({ max: 11 }), { minLength: COLUMNS.length, maxLength: COLUMNS.length }),
  batch: fc.constantFrom<BatchId | null>(BATCH_1, BATCH_2, null),
});
const recordId = fc.uuid({ version: 4 }).map((u) => `rec_${u}` as RecordId);

function makeRecord(id: RecordId, content: { choice: number[]; batch: BatchId | null }) {
  return deepFreeze({ ...comparableFor(content.choice), recordId: id, batchId: content.batch });
}

const CONFIGS: readonly ScreeningConfig[] = [
  deepFreeze(structuredClone(cfg)),
  deepFreeze(configWith((c) => (c.adjacentAgeGroups = 'no_match'))),
];
const config = fc.constantFrom(...CONFIGS);

describe('Property 15: Symmetry', () => {
  // Feature: advanced-duplicate-screening, Property 15: Symmetry
  // Validates: ADS-5.7
  it(
    'P15: screening (A, B) and (B, A) gives identical outcomes, contributions, scores, band, listing, relationship, and explanation',
    () => {
      fc.assert(
        fc.property(
          fc.uniqueArray(recordId, { minLength: 2, maxLength: 2 }),
          recordContent,
          recordContent,
          config,
          ([idA, idB], ca, cb, cfgUsed) => {
            const a = makeRecord(idA as RecordId, ca);
            const b = makeRecord(idB as RecordId, cb);
            const ab = screenPair(a, b, cfgUsed);
            const ba = screenPair(b, a, cfgUsed);
            expect(JSON.stringify(ba)).toBe(JSON.stringify(ab));
            expect(ba).toEqual(ab);
          },
        ),
        { numRuns: NUM_RUNS },
      );
    },
    TIMEOUT_MS,
  );
});

describe('Property 16: Determinism', () => {
  // Feature: advanced-duplicate-screening, Property 16: Determinism
  // (pure-core run part; the worker run of task 9.2 is not built yet).
  // Validates: ADS-5.8
  it(
    'P16: two pure-core runs over the same records give identical Candidate_Pairs, apart from run identifier and time, in identical order',
    () => {
      let multiListed = 0;
      fc.assert(
        fc.property(
          fc.uniqueArray(recordId, { maxLength: 6 }),
          fc.array(recordContent, { minLength: 6, maxLength: 6 }),
          config,
          (ids, contents, cfgUsed) => {
            const records = ids.map((id, i) =>
              makeRecord(id, contents[i] as (typeof contents)[number]),
            );
            const first = listedRanked(records, cfgUsed);
            const second = listedRanked(records, cfgUsed, RUN_B, FINISHED_B);
            const reordered = listedRanked([...records].reverse(), cfgUsed, RUN_B, FINISHED_B);
            const strip = (list: typeof first) => JSON.stringify(list.map(withoutRunFields));
            expect(strip(second)).toBe(strip(first));
            expect(strip(reordered)).toBe(strip(first));
            expect(first.every((p) => p.runId === RUN_A && p.listed)).toBe(true);
            expect(second.every((p) => p.runId === RUN_B && p.runFinishedAt === FINISHED_B)).toBe(
              true,
            );
            if (first.length >= 2) multiListed += 1;
          },
        ),
        { numRuns: NUM_RUNS },
      );
      expect(multiListed).toBeGreaterThan(0); // runs with several listed pairs were generated
    },
    TIMEOUT_MS,
  );
});
