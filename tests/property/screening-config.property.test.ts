// Property-based test for validateConfig and configurationVersion (task 5.1; design 6).
//
// Feature: advanced-duplicate-screening, Property 26: Configuration validation and versioning
// Validates: Requirements ADS-6.5, ADS-6.6, ADS-6.9, ADS-6.10
//
// Generated configurations are invented settings only. Valid configurations are
// built to satisfy V1 to V11 by construction (weights from cut points of 0 to 100,
// contiguous age groups from sorted boundaries, ascending bands from 0). Invalid
// configurations are made by applying one rule-breaking mutation to a valid one.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canonicalJson } from '../../src/core/canonical-json.ts';
import {
  SIGNAL_IDS,
  chooseActiveConfig,
  configurationVersion,
  validateConfig,
} from '../../src/core/config/index.ts';
import type { ScreeningConfig } from '../../src/core/types.ts';
import { createRecordingHasher } from '../support/fakes.ts';
import { deepFreeze } from '../support/stored-case.ts';

const NUM_RUNS = 300;

type Mutable = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const credit = fc.integer({ min: 1, max: 999 }).map((n) => n / 1000); // (0, 1)
const threshold = fc.integer({ min: 1, max: 1000 }).map((n) => n / 1000); // (0, 1]

const weightsArb = fc
  .array(fc.integer({ min: 0, max: 100 }), { minLength: 8, maxLength: 8 })
  .map((cuts) => {
    const points = [0, ...[...cuts].sort((a, b) => a - b), 100];
    return points.slice(1).map((point, index) => point - (points[index] ?? 0));
  });

const bandsArb = fc.uniqueArray(fc.integer({ min: 1, max: 99 }), { maxLength: 3 }).map((starts) =>
  [0, ...[...starts].sort((a, b) => a - b)].map((minScore, index) => ({
    id: `band-${index}`,
    label: `Invented band ${index}`,
    minScore,
  })),
);

const ageGroupsArb = fc
  .uniqueArray(fc.integer({ min: 1, max: 110 }), { minLength: 1, maxLength: 6 })
  .map((bounds) => {
    const edges = [0, ...[...bounds].sort((a, b) => a - b)];
    return edges.map((minYears, index) => ({
      id: `age-${index}`,
      label: `Invented age group ${index}`,
      minYears,
      maxYearsExclusive: edges[index + 1] ?? null,
    }));
  });

const validConfigArb: fc.Arbitrary<Mutable> = fc
  .record({
    weights: weightsArb,
    credits: fc.array(credit, { minLength: 6, maxLength: 6 }),
    productThreshold: threshold,
    eventThreshold: threshold,
    narrativeThreshold: threshold,
    penalties: fc.array(fc.nat(30), { minLength: 3, maxLength: 3 }),
    onsetTolerance: fc.nat(30),
    otherTolerance: fc.nat(30),
    conflictExtra: fc.option(fc.integer({ min: 1, max: 400 }), { nil: null }),
    adjacentAgeGroups: fc.constantFrom('approximate', 'no_match'),
    ageGroups: ageGroupsArb,
    bands: bandsArb,
    rules: fc.array(
      fc.record({ signal: fc.constantFrom('sex', 'ageGroup', 'onsetDate'), band: fc.nat() }),
      { maxLength: 3 },
    ),
    reportingThreshold: fc.integer({ min: 1, max: 1000 }).map((n) => n / 10),
    minEvidenceCoverage: fc.integer({ min: 0, max: 1000 }).map((n) => n / 10),
    recordLimit: fc.integer({ min: 2, max: 2000 }),
    labelNumber: fc.nat(99),
  })
  .map((g) => {
    const w = Object.fromEntries(SIGNAL_IDS.map((id, index) => [id, g.weights[index] ?? 0]));
    const [c0, c1, c2, c3, c4, c5] = g.credits as [number, number, number, number, number, number];
    const [p0, p1, p2] = g.penalties as [number, number, number];
    return {
      schemaVersion: 1,
      label: `Invented demonstration variant ${g.labelNumber} (unvalidated)`,
      signals: {
        caseReference: { weight: w.caseReference },
        ageGroup: { weight: w.ageGroup, approximateCredit: c0, conflictPenalty: p0 },
        sex: { weight: w.sex, conflictPenalty: p1 },
        suspectProducts: {
          weight: w.suspectProducts,
          approximateCredit: c1,
          approximateThreshold: g.productThreshold,
        },
        eventTerms: {
          weight: w.eventTerms,
          approximateCredit: c2,
          approximateThreshold: g.eventThreshold,
        },
        onsetDate: {
          weight: w.onsetDate,
          approximateCredit: c3,
          toleranceDays: g.onsetTolerance,
          conflictPenalty: p2,
          conflictDays: g.conflictExtra === null ? null : g.onsetTolerance + g.conflictExtra,
        },
        otherDates: {
          weight: w.otherDates,
          approximateCredit: c4,
          toleranceDays: g.otherTolerance,
        },
        reporterContext: { weight: w.reporterContext },
        narrative: { weight: w.narrative, approximateCredit: c5 },
      },
      adjacentAgeGroups: g.adjacentAgeGroups,
      ageGroups: g.ageGroups,
      narrativeThreshold: g.narrativeThreshold,
      bands: g.bands,
      reportingThreshold: g.reportingThreshold,
      criticalConflictRules: g.rules.map((rule) => ({
        signal: rule.signal,
        capBand: g.bands[rule.band % g.bands.length]?.id ?? 'band-0',
      })),
      minEvidenceCoverage: g.minEvidenceCoverage,
      recordLimit: g.recordLimit,
    };
  });

interface Mutation {
  readonly rule: string;
  readonly apply: (cfg: Mutable, pick: number) => void;
}

const TOP_KEYS = [
  'schemaVersion',
  'label',
  'signals',
  'adjacentAgeGroups',
  'ageGroups',
  'narrativeThreshold',
  'bands',
  'reportingThreshold',
  'criticalConflictRules',
  'minEvidenceCoverage',
  'recordLimit',
];
const EXCLUSION_KEYS = ['exclude', 'suppress', 'hide', 'removeFromList'];
const at = <T>(list: readonly T[], pick: number): T => list[pick % list.length] as T;
const signalAt = (pick: number): string => at(SIGNAL_IDS, pick);

const MUTATIONS: readonly Mutation[] = [
  { rule: 'V1', apply: (cfg, pick) => delete cfg[at(TOP_KEYS, pick)] },
  { rule: 'V1', apply: (cfg, pick) => delete cfg.signals[signalAt(pick)].weight },
  { rule: 'V1', apply: (cfg, pick) => (cfg[at(EXCLUSION_KEYS, pick)] = true) },
  {
    rule: 'V1',
    apply: (cfg, pick) => (cfg.signals[signalAt(pick)][at(EXCLUSION_KEYS, pick)] = 1),
  },
  { rule: 'V2', apply: (cfg, pick) => (cfg.signals[signalAt(pick)].weight = -1) },
  { rule: 'V2', apply: (cfg, pick) => (cfg.signals[signalAt(pick)].weight += 0.5) },
  { rule: 'V3', apply: (cfg, pick) => (cfg.signals[signalAt(pick)].weight += 1 + (pick % 5)) },
  {
    rule: 'V4',
    apply: (cfg, pick) =>
      (cfg.signals[at(['ageGroup', 'sex', 'onsetDate'], pick)].conflictPenalty =
        pick % 2 ? -1 : 0.5),
  },
  {
    rule: 'V5',
    apply: (cfg, pick) =>
      (cfg.signals[
        at(
          ['ageGroup', 'suspectProducts', 'eventTerms', 'onsetDate', 'otherDates', 'narrative'],
          pick,
        )
      ].approximateCredit = at([0, 1, -0.2, 1.3], pick)),
  },
  { rule: 'V6', apply: (cfg, pick) => (cfg.narrativeThreshold = at([0, 1.01, -1], pick)) },
  {
    rule: 'V6',
    apply: (cfg, pick) =>
      (cfg.signals[at(['suspectProducts', 'eventTerms'], pick)].approximateThreshold = at(
        [0, 1.5],
        pick,
      )),
  },
  {
    rule: 'V6',
    apply: (cfg, pick) =>
      (cfg.signals[at(['onsetDate', 'otherDates'], pick)].toleranceDays = pick % 2 ? -1 : 0.5),
  },
  {
    rule: 'V6',
    apply: (cfg) => (cfg.signals.onsetDate.conflictDays = cfg.signals.onsetDate.toleranceDays),
  },
  { rule: 'V7', apply: (cfg, pick) => (cfg.reportingThreshold = at([0, -1, 100.5], pick)) },
  {
    rule: 'V8',
    apply: (cfg) => {
      cfg.bands = [];
      cfg.criticalConflictRules = [];
    },
  },
  { rule: 'V8', apply: (cfg) => (cfg.bands[0].minScore = 1) },
  { rule: 'V8', apply: (cfg) => cfg.bands.push({ id: 'band-top', label: 'Top', minScore: 101 }) },
  {
    rule: 'V8',
    apply: (cfg) => cfg.bands.push({ id: cfg.bands[0].id, label: 'Again', minScore: 100 }),
  },
  {
    rule: 'V8',
    apply: (cfg) =>
      cfg.bands.push({ id: 'band-same', label: 'Same', minScore: cfg.bands.at(-1).minScore }),
  },
  {
    rule: 'V9',
    apply: (cfg, pick) =>
      cfg.criticalConflictRules.push({
        signal: at(['narrative', 'caseReference', 'eventTerms'], pick),
        capBand: cfg.bands[0].id,
      }),
  },
  {
    rule: 'V9',
    apply: (cfg) => cfg.criticalConflictRules.push({ signal: 'sex', capBand: 'no-such-band' }),
  },
  {
    rule: 'V10',
    apply: (cfg) => {
      cfg.ageGroups = [];
    },
  },
  { rule: 'V10', apply: (cfg) => (cfg.ageGroups[0].minYears = 0.5) },
  { rule: 'V10', apply: (cfg) => (cfg.ageGroups.at(-1).maxYearsExclusive = 200) },
  { rule: 'V10', apply: (cfg, pick) => (cfg.ageGroups[1].minYears += pick % 2 ? 0.5 : -0.5) },
  { rule: 'V10', apply: (cfg) => (cfg.ageGroups[0].maxYearsExclusive = null) },
  { rule: 'V11', apply: (cfg, pick) => (cfg.minEvidenceCoverage = at([-0.1, 100.1], pick)) },
  { rule: 'V11', apply: (cfg, pick) => (cfg.recordLimit = at([1, 2001, 2.5, 0], pick)) },
];

/** The same settings with every object's keys in reverse order. */
function reorder(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reorder);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .reverse()
        .map(([key, child]) => [key, reorder(child)]),
    );
  }
  return value;
}

function accepted(input: unknown): ScreeningConfig {
  const result = validateConfig(input);
  if (!result.ok) throw new Error(`expected a valid configuration: ${result.problems.join(' ')}`);
  return result.config;
}

describe('Property 26: Configuration validation and versioning', () => {
  it('accepts valid configurations, refuses rule-breaking ones, and versions by canonical JSON', async () => {
    await fc.assert(
      fc.asyncProperty(
        validConfigArb,
        fc.nat(MUTATIONS.length - 1),
        fc.nat(),
        validConfigArb,
        async (valid, mutationIndex, pick, other) => {
          // Every valid configuration is accepted, unchanged in content.
          const previous = accepted(deepFreeze(valid));
          expect(previous).toEqual(valid);

          // A rule-breaking mutation is refused with at least one problem for that
          // rule, every problem is labelled with a rule, and the previously valid
          // configuration stays in use, unchanged.
          const mutation = MUTATIONS[mutationIndex] as Mutation;
          const broken = structuredClone(valid);
          mutation.apply(broken, pick);
          const snapshot = structuredClone(broken);
          const before = structuredClone(previous);
          const choice = chooseActiveConfig(deepFreeze(broken), previous);
          expect(choice.status).toBe('last-valid-kept');
          expect(choice.config).toBe(previous);
          expect(previous).toEqual(before);
          expect(broken).toEqual(snapshot);
          expect(choice.problems.length).toBeGreaterThan(0);
          expect(choice.problems.every((problem) => /^V(?:[1-9]|1[01]): /.test(problem))).toBe(
            true,
          );
          expect(choice.problems.some((problem) => problem.startsWith(`${mutation.rule}: `))).toBe(
            true,
          );

          // Versions are equal exactly when the canonical JSON is equal.
          const hasher = createRecordingHasher();
          const second = accepted(other);
          const same = accepted(reorder(valid));
          const vA = await configurationVersion(previous, hasher);
          const vSame = await configurationVersion(same, hasher);
          const vOther = await configurationVersion(second, hasher);
          expect(vA).toMatch(/^cfg_[0-9a-f]{16}$/);
          expect(vSame).toBe(vA);
          expect(vOther === vA).toBe(canonicalJson(second) === canonicalJson(previous));
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
