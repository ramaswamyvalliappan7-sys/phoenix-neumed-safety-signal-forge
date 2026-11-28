// @vitest-environment node
// Property-based tests for task 9.3 (design Properties 27, 28, and 33). Each property runs
// 100 generated scenarios against fake-indexeddb with the real runWrite, a real committed
// Screening_Run, and the real ReviewService; every persistence assertion reads the stored
// IndexedDB items. fast-check prints the seed and shrunk counterexample of any failure, so
// a failure can be replayed with `{ seed, path }`. Every value is invented; planted strings
// come from tests/fixtures/privacy-corpus and are first checked against the screener.
//
// Scope in task 9.3:
// - Property 27: the Review_Disposition part (the Screening_Run part is task 9.2; comments
//   and exports are tasks 13.3 and 20.1).
// - Property 28: complete for ReviewService submissions (restore is task 22.2).
// - Property 33: extended to reviewer identity and rationale (comments, exports, and
//   restore are tasks 13.3, 20.1, and 22.2).
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { currentDisposition, historyFor } from '../../src/core/decisions/index.ts';
import { REDACTED_PLACEHOLDER, screenValue } from '../../src/core/privacy/screen.ts';
import type {
  DecisionEntry,
  Disposition,
  DispositionForm,
  IdGenerator,
  PairKey,
} from '../../src/core/types.ts';
import {
  FICTIONAL_REVIEWER_IDENTITIES,
  type ReviewTextField,
} from '../../src/services/review-service.ts';
import {
  openPnssfDatabase,
  type OperationMarker,
  type PnssfDatabase,
} from '../../src/storage/index.ts';
import { copy } from '../../src/ui/copy.ts';
import { BATCH_1, recId } from '../support/candidate.ts';
import { createSequentialIdGenerator } from '../support/fakes.ts';
import { containsText, dumpStores, serializedStores, storeRevision } from '../support/import.ts';
import {
  RATIONALE_OK,
  reviewFixture,
  reviewHarness,
  type ReviewFixture,
} from '../support/review.ts';
import {
  comId,
  commit,
  finding,
  importBatch,
  importReport,
  reviewerComment,
  valId,
  validationRun,
} from '../support/storage.ts';

const TIMEOUT_MS = 300_000;
const RUNS = 100;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function freshDb(): Promise<PnssfDatabase> {
  vi.stubGlobal('indexedDB', new IDBFactory());
  return openPnssfDatabase();
}

async function withFreshDb<T>(work: (db: PnssfDatabase) => Promise<T>): Promise<T> {
  const db = await freshDb();
  try {
    return await work(db);
  } finally {
    db.close();
  }
}

const DISPOSITIONS: readonly Disposition[] = [
  'Potential duplicate',
  'Not a duplicate',
  'Insufficient information',
];
const RATIONALES: readonly string[] = [
  RATIONALE_OK,
  'Synthetic note: onset dates differ by one day; products agree.',
  'insufficient synthetic detail to judge the pair',
];

function entries(db: PnssfDatabase): Promise<DecisionEntry[]> {
  return db.getAll('decisionEntries');
}

function byId(list: readonly DecisionEntry[]): Map<string, DecisionEntry> {
  return new Map(list.map((e) => [e.decisionEntryId, e]));
}

/** Independent oracle of design 7: latest recordedAt, then larger Decision_Entry_ID. */
function oracleOrder(a: DecisionEntry, b: DecisionEntry): number {
  const ta = Date.parse(a.recordedAt);
  const tb = Date.parse(b.recordedAt);
  if (ta !== tb) return ta - tb;
  return a.decisionEntryId < b.decisionEntryId ? -1 : a.decisionEntryId > b.decisionEntryId ? 1 : 0;
}

/** Stores invented Source_Data and rule output besides the fixture's cases and run. */
async function seedOtherRecords(db: PnssfDatabase): Promise<void> {
  await commit(
    db,
    ['batches', 'importReports', 'validationRuns', 'findings', 'reviewerComments'],
    async (tx) => {
      await tx.objectStore('batches').add(importBatch(BATCH_1, '2026-11-02T14:05:09.123Z'));
      await tx
        .objectStore('importReports')
        .add(importReport('rep_demo_1', '2026-11-02T14:05:09.123Z'));
      await tx
        .objectStore('validationRuns')
        .add(validationRun(valId(1), '2026-11-02T14:05:09.123Z', [recId(1), recId(2), recId(3)]));
      await tx.objectStore('findings').add(finding('fnd_demo_1', recId(1), valId(1), 'BLANK-DOSE'));
      await tx.objectStore('findings').add(finding('fnd_demo_2', null, null, 'DUP-REF'));
      await tx.objectStore('reviewerComments').add(reviewerComment(comId(1), recId(2)));
    },
  );
}

// ---------------------------------------------------------------------------
// Property 28
// ---------------------------------------------------------------------------
type Failure = 'none' | 'quota' | 'duplicate-id';
const step = fc.record({
  pair: fc.nat({ max: 2 }),
  disposition: fc.constantFrom(...DISPOSITIONS),
  identity: fc.constantFrom(...FICTIONAL_REVIEWER_IDENTITIES),
  rationale: fc.constantFrom(...RATIONALES),
  failure: fc.oneof(
    { weight: 4, arbitrary: fc.constant<Failure>('none') },
    { weight: 1, arbitrary: fc.constantFrom<Failure>('quota', 'duplicate-id') },
  ),
});

describe('Property 28', () => {
  // Feature: advanced-duplicate-screening, Property 28: Decision history is append-only and current disposition is well defined
  // Validates: ADS-10.2, ADS-11.3, ADS-11.4, ADS-11.5, ADS-11.6, ADS-11.8
  it(
    'P28: each successful save appends exactly one entry, earlier entries never change, and the current disposition follows the documented order',
    async () => {
      const branches = { committed: 0, quota: 0, duplicate: 0, ties: 0, repeated: 0 };
      await fc.assert(
        fc.asyncProperty(
          fc.array(step, { minLength: 1, maxLength: 7 }),
          fc.constantFrom(0, 1000),
          fc.nat(),
          async (steps, clockStepMs, shuffleSeed) => {
            await withFreshDb(async (db) => {
              const fx: ReviewFixture = await reviewFixture(db, 3);
              const seq = createSequentialIdGenerator(0x200000);
              let forceDec: string | null = null;
              const ids: IdGenerator = {
                next: <P extends string>(prefix: P) =>
                  (prefix === 'dec' && forceDec !== null
                    ? forceDec
                    : seq.next(prefix)) as `${P}_${string}`,
              };
              let quota = false;
              const original = IDBObjectStore.prototype.add;
              const spy = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
                this: IDBObjectStore,
                ...args: Parameters<IDBObjectStore['add']>
              ) {
                const request = original.apply(this, args);
                if (quota && this.name === 'decisionEntries') {
                  (this.transaction as unknown as { _abort(name: string): void })._abort(
                    'QuotaExceededError',
                  );
                }
                return request;
              });
              const h = reviewHarness(db, { ids, clockStepMs });
              const model: DecisionEntry[] = [];
              for (const s of steps) {
                const before = await entries(db);
                const revision = await storeRevision(db);
                const existing = model[0];
                const failure: Failure =
                  s.failure === 'duplicate-id' && existing === undefined ? 'none' : s.failure;
                quota = failure === 'quota';
                forceDec =
                  failure === 'duplicate-id' && existing !== undefined
                    ? existing.decisionEntryId
                    : null;
                const pairKey = fx.pairKeys[s.pair % fx.pairKeys.length] as PairKey;
                const out = await h.service.submitDisposition({
                  target: { runId: fx.runId, pairKey },
                  form: {
                    disposition: s.disposition,
                    reviewerIdentity: s.identity,
                    rationale: s.rationale,
                  },
                });
                quota = false;
                forceDec = null;
                const after = await entries(db);
                const afterById = byId(after);
                // Every earlier entry is still present and unchanged.
                for (const e of before) expect(afterById.get(e.decisionEntryId)).toEqual(e);
                if (failure === 'none') {
                  expect(out.kind).toBe('committed');
                  if (out.kind !== 'committed') return;
                  branches.committed += 1;
                  if (model.some((m) => m.pairKey === pairKey)) branches.repeated += 1;
                  expect(after).toHaveLength(before.length + 1);
                  expect(afterById.get(out.entry.decisionEntryId)).toEqual(out.entry);
                  expect(out.entry.pairKey).toBe(pairKey);
                  expect(out.entry.disposition).toBe(s.disposition);
                  expect(await storeRevision(db)).toBe((revision ?? 0) + 1);
                  model.push(out.entry);
                } else {
                  if (failure === 'quota') branches.quota += 1;
                  else branches.duplicate += 1;
                  expect(out).toMatchObject({
                    kind: 'not-saved',
                    write: { kind: 'aborted', cause: failure === 'quota' ? 'quota' : 'constraint' },
                  });
                  expect(after).toEqual(before);
                  expect(await storeRevision(db)).toBe(revision);
                }
              }
              spy.mockRestore();
              const stored = await entries(db);
              expect(stored).toHaveLength(model.length);
              // History reconstruction does not depend on enumeration order.
              const shuffled =
                fc.sample(fc.shuffledSubarray(stored, { minLength: stored.length }), {
                  seed: shuffleSeed,
                  numRuns: 1,
                })[0] ?? stored;
              for (const pairKey of fx.pairKeys) {
                const expected = model.filter((e) => e.pairKey === pairKey).sort(oracleOrder);
                const history = await h.service.historyForPair(pairKey);
                expect(history).toEqual(expected);
                expect(historyFor(pairKey, shuffled)).toEqual(expected);
                expect(historyFor(pairKey, [...stored].reverse())).toEqual(expected);
                const current = await h.service.currentDispositionForPair(pairKey);
                expect(current).toEqual(expected[expected.length - 1]);
                expect(currentDisposition(historyFor(pairKey, shuffled))).toEqual(current);
                if (new Set(expected.map((e) => e.recordedAt)).size < expected.length)
                  branches.ties += 1;
              }
            });
          },
        ),
        { numRuns: RUNS },
      );
      expect(branches.committed).toBeGreaterThan(0);
      expect(branches.quota).toBeGreaterThan(0);
      expect(branches.duplicate).toBeGreaterThan(0);
      expect(branches.ties).toBeGreaterThan(0);
      expect(branches.repeated).toBeGreaterThan(0);
    },
    TIMEOUT_MS,
  );
});
// ---------------------------------------------------------------------------
// Planted strings (Property 27 and 33)
// ---------------------------------------------------------------------------
interface CorpusItem {
  text: string;
  expectedOutcome: string;
}
function corpusTexts(file: string, outcome: 'strong' | 'weak'): string[] {
  const raw = JSON.parse(
    readFileSync(path.join(root, 'tests/fixtures/privacy-corpus', file), 'utf8'),
  ) as { items: CorpusItem[] };
  return raw.items.filter((i) => i.expectedOutcome === outcome).map((i) => i.text);
}
const STRONG = corpusTexts('planted-strong-patterns.json', 'strong').filter((t) =>
  screenValue('rationale', t).matches.some((m) => m.strength === 'strong'),
);
const WEAK = corpusTexts('planted-weak-patterns.json', 'weak').filter((t) => {
  const s = screenValue('rationale', t);
  return s.redacted && s.matches.every((m) => m.strength === 'weak');
});
const FLAGGED: readonly string[] = [...STRONG, ...WEAK];

type Kind = 'clean' | 'weak' | 'strong';
const textOf = (kind: Kind, clean: readonly string[], i: number): string => {
  const list = kind === 'clean' ? clean : kind === 'weak' ? WEAK : STRONG;
  return list[i % list.length] ?? '';
};
const fieldPlan = fc.record({
  kind: fc.constantFrom<Kind>('clean', 'weak', 'strong'),
  index: fc.nat(),
});
const submission = fc.record({
  pair: fc.nat({ max: 2 }),
  disposition: fc.oneof(
    { weight: 6, arbitrary: fc.constantFrom<Disposition | null>(...DISPOSITIONS) },
    { weight: 1, arbitrary: fc.constant<Disposition | null>(null) },
  ),
  identity: fieldPlan,
  rationale: fieldPlan,
  accept: fc.subarray<ReviewTextField>(['reviewerIdentity', 'rationale']),
});

// Both fields weak with both redactions accepted is rare under uniform choices (1 in 36),
// so a fifth of the P33 scenarios are drawn from that case directly.
const p33Submission = fc.oneof(
  { weight: 4, arbitrary: submission },
  {
    weight: 1,
    arbitrary: fc.tuple(submission, fc.nat(), fc.nat()).map(([s, i, j]) => ({
      ...s,
      identity: { kind: 'weak' as const, index: i },
      rationale: { kind: 'weak' as const, index: j },
      accept: ['reviewerIdentity', 'rationale'] as ReviewTextField[],
    })),
  },
);
describe('planted strings (precondition)', () => {
  it('the corpus supplies strong and weak strings that the unchanged screener flags', () => {
    expect(STRONG.length).toBeGreaterThanOrEqual(3);
    expect(WEAK.length).toBeGreaterThanOrEqual(3);
    expect(STRONG).toEqual(corpusTexts('planted-strong-patterns.json', 'strong'));
    expect(WEAK).toEqual(corpusTexts('planted-weak-patterns.json', 'weak'));
    for (const t of FLAGGED) expect(t.includes(REDACTED_PLACEHOLDER)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Property 27 (Review_Disposition part)
// ---------------------------------------------------------------------------
describe('Property 27 (Review_Disposition part)', () => {
  // Feature: advanced-duplicate-screening, Property 27: Screening and review never change stored cases or rule output
  // Validates: ADS-4.2, ADS-10.7, ADS-10.8, ADS-10.9, ADS-12.1
  it(
    'P27: review submissions leave every case, batch, run, pair, finding, validation run, comment, and earlier entry byte-for-byte unchanged and add at most one entry, one marker, and one revision',
    async () => {
      const branches = { committed: 0, refusedBeforeWrite: 0 };
      await fc.assert(
        fc.asyncProperty(fc.array(submission, { minLength: 1, maxLength: 5 }), async (subs) => {
          await withFreshDb(async (db) => {
            const fx = await reviewFixture(db, 3);
            await seedOtherRecords(db);
            const h = reviewHarness(db);
            const initial = await dumpStores(db);
            const fixedStores = [
              'cases',
              'batches',
              'importReports',
              'validationRuns',
              'findings',
              'reviewerComments',
              'screeningConfigs',
              'screeningRuns',
              'candidatePairs',
              'aiSuggestions',
              'humanDecisions',
            ] as const;
            for (const s of subs) {
              const before = await dumpStores(db);
              const revision = await storeRevision(db);
              const out = await h.service.submitDisposition({
                target: {
                  runId: fx.runId,
                  pairKey: fx.pairKeys[s.pair % fx.pairKeys.length] as PairKey,
                },
                form: {
                  disposition: s.disposition,
                  reviewerIdentity: textOf(
                    s.identity.kind,
                    FICTIONAL_REVIEWER_IDENTITIES,
                    s.identity.index,
                  ),
                  rationale: textOf(s.rationale.kind, RATIONALES, s.rationale.index),
                },
                acceptedRedactions: s.accept,
              });
              const after = await dumpStores(db);
              for (const store of fixedStores) {
                expect(JSON.stringify(after[store])).toBe(JSON.stringify(initial[store]));
              }
              expect(after.aiSuggestions).toEqual([]);
              expect(after.humanDecisions).toEqual([]);
              const beforeEntries = before.decisionEntries as DecisionEntry[];
              const afterEntries = after.decisionEntries as DecisionEntry[];
              const afterMap = byId(afterEntries);
              for (const e of beforeEntries) {
                expect(JSON.stringify(afterMap.get(e.decisionEntryId))).toBe(JSON.stringify(e));
              }
              const beforeMarkers = before.operations as OperationMarker[];
              const afterMarkers = after.operations as OperationMarker[];
              for (const m of beforeMarkers) expect(afterMarkers).toContainEqual(m);
              if (out.kind === 'committed') {
                branches.committed += 1;
                expect(afterEntries).toHaveLength(beforeEntries.length + 1);
                expect(afterMarkers).toHaveLength(beforeMarkers.length + 1);
                expect(await storeRevision(db)).toBe((revision ?? 0) + 1);
              } else {
                branches.refusedBeforeWrite += 1;
                expect(out.kind).not.toBe('not-saved');
                expect(afterEntries).toEqual(beforeEntries);
                // Refusals of form, privacy, and redaction happen before any marker.
                expect(afterMarkers).toEqual(beforeMarkers);
                expect(await storeRevision(db)).toBe(revision);
              }
            }
          });
        }),
        { numRuns: RUNS },
      );
      expect(branches.committed).toBeGreaterThan(0);
      expect(branches.refusedBeforeWrite).toBeGreaterThan(0);
    },
    TIMEOUT_MS,
  );
});

// ---------------------------------------------------------------------------
// Property 33 (reviewer identity and rationale)
// ---------------------------------------------------------------------------
describe('Property 33 (reviewer identity and rationale)', () => {
  // Feature: advanced-duplicate-screening, Property 33: Flagged values are never persisted or shown
  // (reviewer identity and rationale; import rows and file names are task 9.1; extended in
  // tasks 13.3, 20.1, and 22.2).
  // Validates: ADS-10.4, ADS-10.5
  it(
    'P33: strong matches store nothing and cannot be accepted; weak matches are stored only as [REDACTED] after acceptance; flagged text never appears in a store, a message, or the console',
    async () => {
      const branches = { strong: 0, weakNotAccepted: 0, weakSaved: 0, clean: 0, bothWeak: 0 };
      await fc.assert(
        fc.asyncProperty(p33Submission, async (s) => {
          await withFreshDb(async (db) => {
            const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
              vi.spyOn(console, m).mockImplementation(() => undefined),
            );
            const fx = await reviewFixture(db, 3);
            const h = reviewHarness(db);
            // One earlier committed decision that must stay unchanged.
            const earlier = await h.service.submitDisposition({
              target: { runId: fx.runId, pairKey: fx.pairKeys[0] as PairKey },
              form: {
                disposition: 'Not a duplicate',
                reviewerIdentity: copy.reviewFictionalIdentityA,
                rationale: RATIONALE_OK,
              },
            });
            expect(earlier.kind).toBe('committed');
            const before = await dumpStores(db);
            const identity = textOf(
              s.identity.kind,
              FICTIONAL_REVIEWER_IDENTITIES,
              s.identity.index,
            );
            const rationale = textOf(s.rationale.kind, RATIONALES, s.rationale.index);
            const entered: DispositionForm = {
              disposition: s.disposition ?? 'Potential duplicate',
              reviewerIdentity: identity,
              rationale,
            };
            const out = await h.service.submitDisposition({
              target: {
                runId: fx.runId,
                pairKey: fx.pairKeys[s.pair % fx.pairKeys.length] as PairKey,
              },
              form: entered,
              acceptedRedactions: s.accept,
            });
            const kinds = [s.identity.kind, s.rationale.kind];
            const weakFields = (['reviewerIdentity', 'rationale'] as const).filter(
              (_f, i) => kinds[i] === 'weak',
            );
            const after = await dumpStores(db);
            if (kinds.includes('strong')) {
              branches.strong += 1;
              expect(out.kind).toBe('privacy-refused');
              expect(after).toEqual(before);
            } else if (weakFields.some((f) => !s.accept.includes(f))) {
              branches.weakNotAccepted += 1;
              expect(out.kind).toBe('redaction-not-accepted');
              if (out.kind === 'redaction-not-accepted') {
                expect(out.redactions.map((r) => r.field)).toEqual(weakFields);
                for (const r of out.redactions) {
                  expect(r.notice).toBe(
                    'This text matches a name-like pattern and would be stored as [REDACTED]',
                  );
                }
              }
              expect(after).toEqual(before);
            } else {
              expect(out.kind).toBe('committed');
              if (out.kind !== 'committed') return;
              if (weakFields.length > 0) branches.weakSaved += 1;
              else branches.clean += 1;
              if (weakFields.length === 2) branches.bothWeak += 1;
              expect(out.entry.reviewerIdentity).toBe(
                kinds[0] === 'weak' ? REDACTED_PLACEHOLDER : identity,
              );
              expect(out.entry.rationale).toBe(
                kinds[1] === 'weak' ? REDACTED_PLACEHOLDER : rationale,
              );
              expect((after.decisionEntries as DecisionEntry[]).length).toBe(
                (before.decisionEntries as DecisionEntry[]).length + 1,
              );
            }
            // The earlier decision is unchanged.
            expect(
              await db.get(
                'decisionEntries',
                earlier.kind === 'committed' ? earlier.entry.decisionEntryId : 'dec_x',
              ),
            ).toEqual(earlier.kind === 'committed' ? earlier.entry : undefined);
            // Flagged text is in no store (entries, markers, meta), no message or match list,
            // and no console call. Only the transient `form` returned to the form holds it.
            const serialized = await serializedStores(db);
            const shown: Record<string, unknown> = { ...out };
            delete shown.form;
            const shownText = JSON.stringify(shown);
            const consoleText = JSON.stringify(consoleSpies.map((spy) => spy.mock.calls));
            for (const text of FLAGGED) {
              expect(containsText(serialized, text)).toBe(false);
              expect(containsText(shownText, text)).toBe(false);
              expect(containsText(consoleText, text)).toBe(false);
            }
            if (out.kind !== 'committed') expect(out.form).toEqual(entered);
          });
        }),
        { numRuns: RUNS },
      );
      expect(branches.strong).toBeGreaterThan(0);
      expect(branches.weakNotAccepted).toBeGreaterThan(0);
      expect(branches.weakSaved).toBeGreaterThan(0);
      expect(branches.clean).toBeGreaterThan(0);
      expect(branches.bothWeak).toBeGreaterThan(0);
    },
    TIMEOUT_MS,
  );
});
