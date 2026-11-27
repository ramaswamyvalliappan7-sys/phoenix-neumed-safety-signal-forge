// Feature: advanced-duplicate-screening, Property 29: Evidence-changed notice compares all evidence versions
// Validates: Requirements ADS-11.7, ADS-6.8 (task 7.1; design 5.12 and 7).
//
// Generates synthetic Decision_Entries and latest results for the same Pair_Key, varying
// the score, each of the nine Signal_Outcomes, and the three versions independently (none,
// one, or several at a time), with the latest signal list in any order. The expected
// answer and the expected notice text come from an oracle written in this file from
// design 5.12; it does not call the code under test. fast-check prints the seed and the
// shrunk counterexample of any failure.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  evidenceChanged,
  evidenceChangedNotice,
  evidenceChanges,
} from '../../src/core/decisions/index.ts';
import type {
  CandidatePairSnapshot,
  ConfigurationVersion,
  DecisionEntry,
  SignalId,
  SignalOutcome,
} from '../../src/core/types.ts';
import {
  NINE_SIGNALS,
  SEVEN_OUTCOMES,
  SIGNAL_NAMES,
  decisionEntry,
  signalResult,
  snapshotOf,
  tenthsOneDecimal,
} from '../support/decision.ts';
import { deepFreeze } from '../support/stored-case.ts';

const NUM_RUNS = 500; // pure functions (design, Testing Strategy)
const TIMEOUT_MS = 120_000;

const CFGS: ConfigurationVersion[] = [
  'cfg_0123456789abcdef',
  'cfg_fedcba9876543210',
  'cfg_00000000000000aa',
];
const SCREENERS = ['screener-1', 'screener-2', 'screener-10'];
const NORMS = ['norm-1', 'norm-2'];

const outcome = fc.constantFrom(...SEVEN_OUTCOMES);
const score = fc.oneof(
  fc.constantFrom(0, 1, 700, 748, 749, 1000),
  fc.integer({ min: 0, max: 1000 }),
);
const outcomes = fc
  .tuple(...NINE_SIGNALS.map(() => outcome))
  .map(
    (list) =>
      Object.fromEntries(NINE_SIGNALS.map((s, i) => [s, list[i]])) as Record<
        SignalId,
        SignalOutcome
      >,
  );
const stored = fc
  .record({
    similarityTenths: score,
    signalOutcomes: outcomes,
    configurationVersion: fc.constantFrom(...CFGS),
    screenerVersion: fc.constantFrom(...SCREENERS),
    normalizationVersion: fc.constantFrom(...NORMS),
  })
  .map((e) => decisionEntry(e));

/** For each of the 13 dimensions: undefined (keep) or a replacement value (may be equal). */
const anyChange = fc.record({
  score: fc.option(score, { nil: undefined, freq: 2 }),
  configurationVersion: fc.option(fc.constantFrom(...CFGS), { nil: undefined, freq: 3 }),
  screenerVersion: fc.option(fc.constantFrom(...SCREENERS), { nil: undefined, freq: 3 }),
  normalizationVersion: fc.option(fc.constantFrom(...NORMS), { nil: undefined, freq: 3 }),
  outcomes: fc.tuple(...NINE_SIGNALS.map(() => fc.option(outcome, { nil: undefined, freq: 4 }))),
  listed: fc.boolean(),
});
// Unchanged evidence is rare when 13 dimensions vary freely, so it is also generated directly.
const noChange = fc.boolean().map((listed) => ({
  score: undefined,
  configurationVersion: undefined,
  screenerVersion: undefined,
  normalizationVersion: undefined,
  outcomes: NINE_SIGNALS.map(() => undefined),
  listed,
}));
// Exactly one of the 13 dimensions receives a new value (which may equal the stored one).
const oneChange = fc
  .tuple(noChange, fc.integer({ min: 0, max: 12 }), score, outcome, fc.nat())
  .map(([spec, which, tenths, newOutcome, pick]) => {
    const outcomesList: (SignalOutcome | undefined)[] = [...spec.outcomes];
    if (which < 9) outcomesList[which] = newOutcome;
    return {
      ...spec,
      outcomes: outcomesList,
      score: which === 9 ? tenths : undefined,
      configurationVersion: which === 10 ? CFGS[pick % CFGS.length] : undefined,
      screenerVersion: which === 11 ? SCREENERS[pick % SCREENERS.length] : undefined,
      normalizationVersion: which === 12 ? NORMS[pick % NORMS.length] : undefined,
    };
  });
const changeSpec = fc.oneof(
  { weight: 3, arbitrary: anyChange },
  { weight: 1, arbitrary: noChange },
  { weight: 2, arbitrary: oneChange },
);
type ChangeSpec = typeof changeSpec extends fc.Arbitrary<infer T> ? T : never;

function apply(e: DecisionEntry, c: ChangeSpec, order: number[]): CandidatePairSnapshot {
  const base = snapshotOf(e);
  const tenths = c.score ?? e.similarityTenths;
  const results = NINE_SIGNALS.map((s, i) => signalResult(s, c.outcomes[i] ?? e.signalOutcomes[s]));
  return {
    ...base,
    score: { ...base.score, similarityTenths: tenths, prePenaltyTenths: tenths },
    signals: order.map((i) => results[i] as (typeof results)[number]),
    configurationVersion: c.configurationVersion ?? e.configurationVersion,
    screenerVersion: c.screenerVersion ?? e.screenerVersion,
    normalizationVersion: c.normalizationVersion ?? e.normalizationVersion,
    listed: c.listed,
  };
}

/** Oracle: the expected change descriptions, in design order, from first principles. */
function expectedParts(e: DecisionEntry, s: CandidatePairSnapshot): string[] {
  const parts: string[] = [];
  if (e.configurationVersion !== s.configurationVersion) {
    parts.push(`configuration ${e.configurationVersion} \u2192 ${s.configurationVersion}`);
  }
  if (e.screenerVersion !== s.screenerVersion) {
    parts.push(`screener version ${e.screenerVersion} \u2192 ${s.screenerVersion}`);
  }
  if (e.normalizationVersion !== s.normalizationVersion) {
    parts.push(`normalization version ${e.normalizationVersion} \u2192 ${s.normalizationVersion}`);
  }
  if (e.similarityTenths !== s.score.similarityTenths) {
    parts.push(
      `score ${tenthsOneDecimal(e.similarityTenths)} \u2192 ${tenthsOneDecimal(s.score.similarityTenths)} points`,
    );
  }
  for (const signal of NINE_SIGNALS) {
    const latest = s.signals.find((r) => r.signal === signal)?.outcome;
    if (latest !== e.signalOutcomes[signal]) {
      parts.push(
        `${SIGNAL_NAMES[signal]} outcome ${e.signalOutcomes[signal]} \u2192 ${String(latest)}`,
      );
    }
  }
  return parts;
}

function expectedNotice(parts: string[], listed: boolean): string | null {
  const sentences: string[] = [];
  if (parts.length > 0)
    sentences.push(`Evidence changed since this disposition: ${parts.join('; ')}.`);
  if (!listed) sentences.push('This pair is no longer listed at the Reporting_Threshold.');
  return sentences.length === 0 ? null : sentences.join(' ');
}

const order = fc.shuffledSubarray([0, 1, 2, 3, 4, 5, 6, 7, 8], { minLength: 9 });

describe('Property 29: Evidence-changed notice compares all evidence versions', () => {
  it(
    'is true exactly when a defined kind of evidence differs, and the notice names exactly those',
    () => {
      const counts = { none: 0, one: 0, several: 0, notListed: 0 };
      const changedKinds = new Map<string, number>();
      fc.assert(
        fc.property(stored, changeSpec, order, (entry, change, signalOrder) => {
          const latest = apply(entry, change, signalOrder);
          deepFreeze(entry);
          deepFreeze(latest);
          const before = JSON.stringify([entry, latest]);
          const parts = expectedParts(entry, latest);
          expect(evidenceChanged(entry, latest)).toBe(parts.length > 0);
          const notice = evidenceChangedNotice(entry, latest);
          expect(notice).toBe(expectedNotice(parts, latest.listed));
          // No unchanged dimension is named; every changed one is.
          for (const signal of NINE_SIGNALS) {
            const changed =
              latest.signals.find((r) => r.signal === signal)?.outcome !==
              entry.signalOutcomes[signal];
            expect((notice ?? '').includes(`${SIGNAL_NAMES[signal]} outcome`)).toBe(changed);
            if (changed) changedKinds.set(signal, (changedKinds.get(signal) ?? 0) + 1);
          }
          for (const [kind, changed] of [
            ['configuration ', entry.configurationVersion !== latest.configurationVersion],
            ['screener version ', entry.screenerVersion !== latest.screenerVersion],
            ['normalization version ', entry.normalizationVersion !== latest.normalizationVersion],
            ['score ', entry.similarityTenths !== latest.score.similarityTenths],
          ] as const) {
            expect((notice ?? '').includes(kind)).toBe(changed);
            if (changed) changedKinds.set(kind, (changedKinds.get(kind) ?? 0) + 1);
          }
          // Deterministic, and the inputs are unchanged.
          expect(evidenceChangedNotice(entry, latest)).toBe(notice);
          expect(evidenceChanges(entry, latest)).toEqual(evidenceChanges(entry, latest));
          expect(JSON.stringify([entry, latest])).toBe(before);
          if (parts.length === 0) counts.none += 1;
          else if (parts.length === 1) counts.one += 1;
          else counts.several += 1;
          if (!latest.listed) counts.notListed += 1;
        }),
        { numRuns: NUM_RUNS },
      );
      // Every branch and every one of the 13 dimensions was exercised.
      expect(counts.none).toBeGreaterThan(0);
      expect(counts.one).toBeGreaterThan(0);
      expect(counts.several).toBeGreaterThan(0);
      expect(counts.notListed).toBeGreaterThan(0);
      expect(changedKinds.size).toBe(13);
    },
    TIMEOUT_MS,
  );

  it(
    'a change that is then restored, and any reordering of signals, gives no change',
    () => {
      fc.assert(
        fc.property(stored, changeSpec, order, (entry, change, signalOrder) => {
          const changed = apply(entry, change, signalOrder);
          // Restore every dimension to the stored value, keeping the new signal order.
          const restored: CandidatePairSnapshot = {
            ...changed,
            score: { ...changed.score, similarityTenths: entry.similarityTenths },
            signals: changed.signals.map((r) =>
              signalResult(r.signal, entry.signalOutcomes[r.signal]),
            ),
            configurationVersion: entry.configurationVersion,
            screenerVersion: entry.screenerVersion,
            normalizationVersion: entry.normalizationVersion,
            listed: true,
          };
          expect(evidenceChanged(entry, restored)).toBe(false);
          expect(evidenceChanges(entry, restored)).toEqual([]);
          expect(evidenceChangedNotice(entry, restored)).toBeNull();
        }),
        { numRuns: NUM_RUNS },
      );
    },
    TIMEOUT_MS,
  );

  it(
    'each single dimension changed alone gives true and names only that dimension',
    () => {
      fc.assert(
        fc.property(stored, fc.integer({ min: 0, max: 12 }), (entry, which) => {
          let latest = snapshotOf(entry);
          let name: string;
          if (which < 9) {
            const signal = NINE_SIGNALS[which] as SignalId;
            const from = entry.signalOutcomes[signal];
            const to = SEVEN_OUTCOMES.find((o) => o !== from) as SignalOutcome;
            latest = {
              ...latest,
              signals: latest.signals.map((r) =>
                r.signal === signal ? signalResult(signal, to) : r,
              ),
            };
            name = `${SIGNAL_NAMES[signal]} outcome ${from} \u2192 ${to}`;
          } else if (which === 9) {
            const to = entry.similarityTenths === 1000 ? 999 : entry.similarityTenths + 1;
            latest = { ...latest, score: { ...latest.score, similarityTenths: to } };
            name = `score ${tenthsOneDecimal(entry.similarityTenths)} \u2192 ${tenthsOneDecimal(to)} points`;
          } else if (which === 10) {
            const to = CFGS.find((c) => c !== entry.configurationVersion) as ConfigurationVersion;
            latest = { ...latest, configurationVersion: to };
            name = `configuration ${entry.configurationVersion} \u2192 ${to}`;
          } else if (which === 11) {
            const to = SCREENERS.find((c) => c !== entry.screenerVersion) as string;
            latest = { ...latest, screenerVersion: to };
            name = `screener version ${entry.screenerVersion} \u2192 ${to}`;
          } else {
            const to = NORMS.find((c) => c !== entry.normalizationVersion) as string;
            latest = { ...latest, normalizationVersion: to };
            name = `normalization version ${entry.normalizationVersion} \u2192 ${to}`;
          }
          expect(evidenceChanged(entry, latest)).toBe(true);
          expect(evidenceChanges(entry, latest)).toHaveLength(1);
          expect(evidenceChangedNotice(entry, latest)).toBe(
            `Evidence changed since this disposition: ${name}.`,
          );
        }),
        { numRuns: NUM_RUNS },
      );
    },
    TIMEOUT_MS,
  );
});
