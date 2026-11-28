// @vitest-environment node
// Task 9.3: ReviewService end to end against fake-indexeddb with the real runWrite, a real
// committed Screening_Run, and deterministic Clock and IdGenerator fakes (design 2, 5.12, 7,
// 8.2; ADS-10.2, ADS-10.4, ADS-10.5, ADS-10.7 to ADS-10.10, ADS-11.1, ADS-11.3, ADS-11.4,
// ADS-12.3, ADS-17.3, ADS-20.10). Every assertion about stored state reads the IndexedDB
// stores themselves. Timing is controlled with explicit promise gates, never with sleeps.
// Every value is invented. Limits: fake-indexeddb is in-memory; quota errors are simulated.
import { describe, expect, it, vi } from 'vitest';
import { REDACTED_PLACEHOLDER } from '../../src/core/privacy/screen.ts';
import type {
  DecisionEntry,
  Disposition,
  IdGenerator,
  PairKey,
  ReadOnlyReason,
  ScreeningRunId,
  StoredCandidatePair,
  TabRole,
} from '../../src/core/types.ts';
import {
  FICTIONAL_REVIEWER_IDENTITIES,
  type ReviewOutcome,
} from '../../src/services/review-service.ts';
import {
  listDecisionEntries,
  type OperationMarker,
  type PnssfDatabase,
  type WriterRole,
} from '../../src/storage/index.ts';
import { copy } from '../../src/ui/copy.ts';
import { recId } from '../support/candidate.ts';
import { createSequentialIdGenerator } from '../support/fakes.ts';
import {
  containsText,
  dumpStores,
  gate,
  serializedStores,
  storeRevision,
} from '../support/import.ts';
import {
  IDENTITY_A,
  PLANTED,
  RATIONALE_OK,
  form,
  holdBeforeCommit,
  mustCommit,
  reviewFixture,
  reviewHarness,
  type ReviewFixture,
} from '../support/review.ts';
import { screeningHarness } from '../support/screening.ts';
import { commit, runId, screeningRun, withFreshIndexedDb } from '../support/storage.ts';

const fresh = withFreshIndexedDb();
const TIMEOUT_MS = 60_000;

function markers(db: PnssfDatabase): Promise<OperationMarker[]> {
  return db.getAll('operations');
}

function entries(db: PnssfDatabase): Promise<DecisionEntry[]> {
  return db.getAll('decisionEntries');
}

/** Every store except decisionEntries, meta, and operations. */
async function otherStores(db: PnssfDatabase): Promise<Record<string, unknown[]>> {
  const all: Record<string, unknown[]> = await dumpStores(db);
  delete all.decisionEntries;
  delete all.meta;
  delete all.operations;
  return all;
}

function target(fx: ReviewFixture, i = 0): { runId: ScreeningRunId; pairKey: PairKey } {
  return { runId: fx.runId, pairKey: fx.pairKeys[i] as PairKey };
}

function pairOf(fx: ReviewFixture, i = 0): StoredCandidatePair {
  const pair = fx.pairs[i];
  if (pair === undefined) throw new Error('no pair');
  return pair;
}

/** Nothing of a refused submission exists: no marker, no entry, no revision change. */
async function expectNothingStored(
  db: PnssfDatabase,
  before: { revision: number | undefined; markers: number; entries: number },
): Promise<void> {
  expect(await storeRevision(db)).toBe(before.revision);
  expect((await markers(db)).length).toBe(before.markers);
  expect((await entries(db)).length).toBe(before.entries);
}

async function snapshot(db: PnssfDatabase) {
  return {
    revision: await storeRevision(db),
    markers: (await markers(db)).length,
    entries: (await entries(db)).length,
  };
}

function mutableWriter(): WriterRole & { set(role: TabRole, reason: ReadOnlyReason | null): void } {
  let role: TabRole = 'writer';
  let reason: ReadOnlyReason | null = null;
  return {
    role: () => role,
    readOnlyReason: () => reason,
    set(r, why) {
      role = r;
      reason = why;
    },
  };
}

describe('ReviewService: successful save and provenance', () => {
  it(
    'appends exactly one complete Decision_Entry with the evidence of the named pair',
    async () => {
      const db = await fresh.open();
      const fx = await reviewFixture(db);
      const pair = pairOf(fx);
      const run = await db.get('screeningRuns', fx.runId);
      const before = await snapshot(db);
      const others = await otherStores(db);
      const h = reviewHarness(db);
      const out = mustCommit(
        await h.service.submitDisposition({ target: target(fx), form: form() }),
      );

      const stored = await entries(db);
      expect(stored).toHaveLength(1);
      const lower = fx.cases.find((c) => c.recordId === pair.lowerId);
      const higher = fx.cases.find((c) => c.recordId === pair.higherId);
      const outcomes = Object.fromEntries(pair.signals.map((s) => [s.signal, s.outcome]));
      const expected: DecisionEntry = {
        decisionEntryId: h.ids.issued[1] as DecisionEntry['decisionEntryId'],
        pairKey: pair.pairKey,
        recordIds: [pair.lowerId, pair.higherId],
        caseReferences: [lower?.caseReference.text ?? '', higher?.caseReference.text ?? ''],
        disposition: 'Potential duplicate',
        rationale: RATIONALE_OK,
        reviewerIdentity: IDENTITY_A,
        recordedAt: h.clock.issued[1] ?? '',
        screeningRunId: fx.runId,
        similarityTenths: pair.score.similarityTenths,
        band: pair.band,
        configurationVersion: pair.configurationVersion,
        signalOutcomes: outcomes as DecisionEntry['signalOutcomes'],
        screenerVersion: pair.screenerVersion,
        normalizationVersion: pair.normalizationVersion,
      };
      expect(stored[0]).toEqual(expected);
      expect(Object.keys(stored[0] ?? {}).sort()).toEqual(Object.keys(expected).sort());
      expect(Object.keys(expected.signalOutcomes)).toHaveLength(9);
      expect(out.entry).toEqual(expected);
      expect(h.ids.issued[0]?.startsWith('op_')).toBe(true);
      expect(h.ids.issued[1]?.startsWith('dec_')).toBe(true);
      // The versions the reviewer saw are those of the run that stored the pair.
      expect(run?.configurationVersion).toBe(expected.configurationVersion);
      expect(run?.screenerVersion).toBe(expected.screenerVersion);
      expect(run?.normalizationVersion).toBe(expected.normalizationVersion);
      // Decision_Entry_ID is not derived from the Pair_Key, Case_References, or identity.
      expect(expected.decisionEntryId.includes(pair.lowerId.slice(4))).toBe(false);

      expect(await storeRevision(db)).toBe((before.revision ?? 0) + 1);
      expect(out.revision).toBe((before.revision ?? 0) + 1);
      expect(h.notified).toEqual([out.revision]);
      expect(out.notified).toBe(true);
      expect(out.message).toBe(copy.reviewSaved);
      const ms = await markers(db);
      expect(ms).toHaveLength(before.markers + 1);
      expect(ms.find((m) => m.operationId === h.ids.issued[0])).toMatchObject({
        kind: 'review-disposition',
        status: 'committed',
      });
      expect(await otherStores(db)).toEqual(others);
    },
    TIMEOUT_MS,
  );

  it.each<Disposition>(['Potential duplicate', 'Not a duplicate', 'Insufficient information'])(
    'stores the disposition "%s" exactly as chosen',
    async (disposition) => {
      const db = await fresh.open();
      const fx = await reviewFixture(db, 2);
      const h = reviewHarness(db);
      const out = mustCommit(
        await h.service.submitDisposition({ target: target(fx), form: form({ disposition }) }),
      );
      expect(out.entry.disposition).toBe(disposition);
      expect((await entries(db)).map((e) => e.disposition)).toEqual([disposition]);
    },
    TIMEOUT_MS,
  );

  it(
    'stores a pre-checked fictional identity unchanged',
    async () => {
      const db = await fresh.open();
      const fx = await reviewFixture(db, 2);
      const h = reviewHarness(db);
      for (const identity of FICTIONAL_REVIEWER_IDENTITIES) {
        mustCommit(
          await h.service.submitDisposition({
            target: target(fx),
            form: form({ reviewerIdentity: identity }),
          }),
        );
      }
      expect((await entries(db)).map((e) => e.reviewerIdentity).sort()).toEqual(
        [...FICTIONAL_REVIEWER_IDENTITIES].sort(),
      );
    },
    TIMEOUT_MS,
  );

  it(
    'uses only decisionEntries, meta, and operations in its write transactions (T1 and T2)',
    async () => {
      const db = await fresh.open();
      const fx = await reviewFixture(db, 2);
      const logs: { stores: string[]; durability: string }[] = [];
      const original = IDBDatabase.prototype.transaction;
      vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (
        this: IDBDatabase,
        ...args: Parameters<IDBDatabase['transaction']>
      ) {
        const tx = original.apply(this, args);
        if (tx.mode === 'readwrite') {
          logs.push({ stores: Array.from(tx.objectStoreNames).sort(), durability: tx.durability });
        }
        return tx;
      });
      mustCommit(
        await reviewHarness(db).service.submitDisposition({ target: target(fx), form: form() }),
      );
      expect(logs).toEqual([
        { stores: ['meta', 'operations'], durability: 'default' },
        { stores: ['decisionEntries', 'meta', 'operations'], durability: 'strict' },
      ]);
    },
    TIMEOUT_MS,
  );
});

describe('ReviewService: refused before any write', () => {
  it.each<[string, Partial<Parameters<typeof form>[0]>, string[]]>([
    ['no disposition', { disposition: null }, ['disposition']],
    ['no identity', { reviewerIdentity: '   ' }, ['reviewerIdentity']],
    ['no rationale', { rationale: '' }, ['rationale']],
  ])(
    '%s: nothing stored, no marker, the form values are returned',
    async (_n, extra, missing) => {
      const db = await fresh.open();
      const fx = await reviewFixture(db, 2);
      const before = await snapshot(db);
      const entered = form(extra);
      const out = await reviewHarness(db).service.submitDisposition({
        target: target(fx),
        form: entered,
      });
      expect(out).toMatchObject({ kind: 'incomplete', missing, form: entered });
      await expectNothingStored(db, before);
    },
    TIMEOUT_MS,
  );

  it(
    'refuses a disposition value outside the three options',
    async () => {
      const db = await fresh.open();
      const fx = await reviewFixture(db, 2);
      const before = await snapshot(db);
      const bad = { ...form(), disposition: 'Duplicate' } as unknown as ReturnType<typeof form>;
      const out = await reviewHarness(db).service.submitDisposition({
        target: target(fx),
        form: bad,
      });
      expect(out).toMatchObject({ kind: 'incomplete', missing: ['disposition'] });
      await expectNothingStored(db, before);
    },
    TIMEOUT_MS,
  );

  it.each<[string, string, string]>([
    ['strong identity', PLANTED.strongIdentity, RATIONALE_OK],
    ['strong rationale', IDENTITY_A, PLANTED.strongRationale],
    ['strong and weak in one field', PLANTED.strongAndWeak, RATIONALE_OK],
    ['strong identity, weak rationale', PLANTED.strongIdentity, PLANTED.weakRationale],
    ['weak identity, strong rationale', PLANTED.weakIdentity, PLANTED.strongPhone],
  ])(
    '%s: whole submission refused even with every redaction accepted; no marker',
    async (_n, reviewerIdentity, rationale) => {
      const db = await fresh.open();
      const fx = await reviewFixture(db, 2);
      const before = await snapshot(db);
      const entered = form({ reviewerIdentity, rationale });
      const out = await reviewHarness(db).service.submitDisposition({
        target: target(fx),
        form: entered,
        acceptedRedactions: ['reviewerIdentity', 'rationale'],
      });
      expect(out.kind).toBe('privacy-refused');
      if (out.kind !== 'privacy-refused') return;
      expect(out.form).toEqual(entered);
      for (const m of out.matches)
        expect(Object.keys(m).sort()).toEqual(['category', 'field', 'label']);
      for (const text of [PLANTED.strongIdentity, PLANTED.strongRationale, PLANTED.strongPhone]) {
        expect(out.message.includes(text)).toBe(false);
        expect(JSON.stringify(out.matches).includes(text)).toBe(false);
      }
      await expectNothingStored(db, before);
      const serialized = await serializedStores(db);
      expect(containsText(serialized, reviewerIdentity) && reviewerIdentity !== IDENTITY_A).toBe(
        false,
      );
      expect(containsText(serialized, rationale) && rationale !== RATIONALE_OK).toBe(false);
    },
    TIMEOUT_MS,
  );

  it(
    'refuses in a Read_Only_Tab before T1: no marker, no entry',
    async () => {
      const db = await fresh.open();
      const fx = await reviewFixture(db, 2);
      const before = await snapshot(db);
      const writer: WriterRole = {
        role: () => 'read-only',
        readOnlyReason: () => 'lock-held-elsewhere',
      };
      const entered = form();
      const out = await reviewHarness(db, { writer }).service.submitDisposition({
        target: target(fx),
        form: entered,
      });
      expect(out).toEqual({
        kind: 'refused',
        reason: 'not-writer',
        readOnlyReason: 'lock-held-elsewhere',
        message: copy.readOnlyExplanation,
        form: entered,
      });
      await expectNothingStored(db, before);
    },
    TIMEOUT_MS,
  );
});
describe('ReviewService: weak matches are shown first and stored only as [REDACTED]', () => {
  it.each<[string, string, string, ('reviewerIdentity' | 'rationale')[]]>([
    ['weak identity', PLANTED.weakIdentity, RATIONALE_OK, ['reviewerIdentity']],
    ['weak rationale', IDENTITY_A, PLANTED.weakRationale, ['rationale']],
    [
      'both weak',
      PLANTED.weakIdentityPair,
      PLANTED.weakRationale,
      ['reviewerIdentity', 'rationale'],
    ],
  ])(
    '%s: notice before saving, then only the placeholder is stored after acceptance',
    async (_n, reviewerIdentity, rationale, fields) => {
      const db = await fresh.open();
      const fx = await reviewFixture(db, 2);
      const before = await snapshot(db);
      const h = reviewHarness(db);
      const entered = form({ reviewerIdentity, rationale });

      const first = await h.service.submitDisposition({ target: target(fx), form: entered });
      expect(first.kind).toBe('redaction-not-accepted');
      if (first.kind !== 'redaction-not-accepted') return;
      expect(first.redactions.map((r) => r.field)).toEqual(fields);
      for (const r of first.redactions) {
        expect(r.notice).toBe(
          'This text matches a name-like pattern and would be stored as [REDACTED]',
        );
      }
      expect(first.form).toEqual(entered);
      await expectNothingStored(db, before);

      if (fields.length === 2) {
        const partial = await h.service.submitDisposition({
          target: target(fx),
          form: entered,
          acceptedRedactions: ['rationale'],
        });
        expect(partial.kind).toBe('redaction-not-accepted');
        await expectNothingStored(db, before);
      }

      const out = mustCommit(
        await h.service.submitDisposition({
          target: target(fx),
          form: entered,
          acceptedRedactions: fields,
        }),
      );
      expect(out.entry.reviewerIdentity).toBe(
        fields.includes('reviewerIdentity') ? REDACTED_PLACEHOLDER : reviewerIdentity,
      );
      expect(out.entry.rationale).toBe(
        fields.includes('rationale') ? REDACTED_PLACEHOLDER : rationale,
      );
      const serialized = await serializedStores(db);
      for (const text of [PLANTED.weakIdentity, PLANTED.weakIdentityPair, PLANTED.weakRationale]) {
        expect(containsText(serialized, text)).toBe(false);
        expect(JSON.stringify(out).includes(text)).toBe(false);
      }
      expect(await entries(db)).toHaveLength(1);
    },
    TIMEOUT_MS,
  );
});

describe('ReviewService: unavailable or inconsistent evidence is never saved', () => {
  it(
    'refuses a malformed target before any marker',
    async () => {
      const db = await fresh.open();
      const fx = await reviewFixture(db, 2);
      const before = await snapshot(db);
      const h = reviewHarness(db);
      const pair = pairOf(fx);
      const reversed = `${pair.higherId}|${pair.lowerId}` as PairKey;
      for (const t of [
        { runId: fx.runId, pairKey: reversed },
        { runId: fx.runId, pairKey: `${pair.lowerId}|${pair.lowerId}` as PairKey },
        { runId: 'run_not-an-id' as ScreeningRunId, pairKey: pair.pairKey },
        { runId: fx.runId, pairKey: 'SYN-0001|SYN-0002' as PairKey },
      ]) {
        const out = await h.service.submitDisposition({ target: t, form: form() });
        expect(out).toMatchObject({
          kind: 'evidence-unavailable',
          message: copy.reviewEvidenceUnavailable,
        });
      }
      await expectNothingStored(db, before);
    },
    TIMEOUT_MS,
  );

  it(
    'refuses a pair that is not stored, whose cases are missing, whose versions differ from its run, or with incomplete outcomes',
    async () => {
      const db = await fresh.open();
      const fx = await reviewFixture(db, 3);
      const pair = pairOf(fx);
      const run = await db.get('screeningRuns', fx.runId);
      if (run === undefined) throw new Error('no run');
      // Test harness: inconsistent rule output stored directly (the application never does).
      const otherRun = runId(0x98);
      const badRun = runId(0x99);
      const missingCases: StoredCandidatePair = {
        ...structuredClone(pair),
        pairKey: `${recId(8)}|${recId(9)}`,
        lowerId: recId(8),
        higherId: recId(9),
      };
      const eightSignals: StoredCandidatePair = {
        ...structuredClone(pair),
        runId: otherRun,
        signals: pair.signals.slice(1),
      };
      const versionMismatch: StoredCandidatePair = { ...structuredClone(pair), runId: badRun };
      await commit(db, ['screeningRuns', 'candidatePairs'], async (tx) => {
        await tx.objectStore('screeningRuns').add({ ...run, screeningRunId: otherRun });
        await tx.objectStore('screeningRuns').add({
          ...screeningRun(badRun, '2026-11-03T09:40:00.000Z', [pair.lowerId, pair.higherId]),
          screenerVersion: 'screener-other',
        });
        await tx.objectStore('candidatePairs').add(missingCases);
        await tx.objectStore('candidatePairs').add(eightSignals);
        await tx.objectStore('candidatePairs').add(versionMismatch);
      });
      const before = await snapshot(db);
      const others = await otherStores(db);
      const h = reviewHarness(db);
      const targets = [
        { runId: runId(0x97), pairKey: pair.pairKey }, // no such run or pair
        { runId: fx.runId, pairKey: missingCases.pairKey },
        { runId: otherRun, pairKey: pair.pairKey },
        { runId: badRun, pairKey: pair.pairKey },
      ];
      for (const t of targets) {
        const entered = form();
        const out = await h.service.submitDisposition({ target: t, form: entered });
        expect(out.kind).toBe('evidence-unavailable');
        if (out.kind !== 'evidence-unavailable') return;
        expect(out.form).toEqual(entered);
        expect(out.write).toMatchObject({ kind: 'preparation-failed', failureRecorded: true });
      }
      // Markers record each failure; no entry, no revision change, nothing else changed.
      expect(await storeRevision(db)).toBe(before.revision);
      expect(await entries(db)).toEqual([]);
      const ms = await markers(db);
      expect(ms).toHaveLength(before.markers + targets.length);
      expect(
        ms.filter((m) => m.kind === 'review-disposition').every((m) => m.status === 'failed'),
      ).toBe(true);
      expect(await otherStores(db)).toEqual(others);
    },
    TIMEOUT_MS,
  );
});

describe('ReviewService: append-only history and Current_Disposition', () => {
  it(
    'keeps earlier entries unchanged and uses the approved ordering for the current one',
    async () => {
      const db = await fresh.open();
      const fx = await reviewFixture(db, 3);
      const h = reviewHarness(db);
      const a = mustCommit(
        await h.service.submitDisposition({
          target: target(fx, 0),
          form: form({ disposition: 'Potential duplicate' }),
        }),
      );
      const firstStored = structuredClone(await entries(db));
      const b = mustCommit(
        await h.service.submitDisposition({
          target: target(fx, 0),
          form: form({ disposition: 'Not a duplicate' }),
        }),
      );
      const other = mustCommit(
        await h.service.submitDisposition({
          target: target(fx, 1),
          form: form({ disposition: 'Insufficient information' }),
        }),
      );
      const all = await entries(db);
      expect(all).toHaveLength(3);
      expect(all).toEqual(expect.arrayContaining(firstStored));
      expect(await db.get('decisionEntries', a.entry.decisionEntryId)).toEqual(firstStored[0]);
      expect(
        (await h.service.historyForPair(fx.pairKeys[0] as PairKey)).map((e) => e.decisionEntryId),
      ).toEqual([a.entry.decisionEntryId, b.entry.decisionEntryId]);
      expect(
        (await h.service.currentDispositionForPair(fx.pairKeys[0] as PairKey))?.disposition,
      ).toBe('Not a duplicate');
      expect(
        (await h.service.currentDispositionForPair(fx.pairKeys[1] as PairKey))?.decisionEntryId,
      ).toBe(other.entry.decisionEntryId);
      expect(await h.service.currentDispositionForPair(fx.pairKeys[2] as PairKey)).toBeUndefined();
    },
    TIMEOUT_MS,
  );

  it(
    'breaks equal timestamps by the larger Decision_Entry_ID, not by storage order',
    async () => {
      const db = await fresh.open();
      const fx = await reviewFixture(db, 2);
      // A frozen clock gives every entry the same recordedAt. Identifiers are issued in
      // descending order so the later-stored entry has the smaller identifier.
      let n = 0x50;
      const ids: IdGenerator = {
        next: <P extends string>(prefix: P) => {
          n -= 1;
          return `${prefix}_00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}` as `${P}_${string}`;
        },
      };
      const h = reviewHarness(db, { ids, clockStepMs: 0 });
      const first = mustCommit(
        await h.service.submitDisposition({
          target: target(fx),
          form: form({ disposition: 'Not a duplicate' }),
        }),
      );
      const second = mustCommit(
        await h.service.submitDisposition({
          target: target(fx),
          form: form({ disposition: 'Insufficient information' }),
        }),
      );
      expect(first.entry.recordedAt).toBe(second.entry.recordedAt);
      expect(first.entry.decisionEntryId > second.entry.decisionEntryId).toBe(true);
      const current = await h.service.currentDispositionForPair(fx.pairKeys[0] as PairKey);
      expect(current?.decisionEntryId).toBe(first.entry.decisionEntryId);
    },
    TIMEOUT_MS,
  );
});

describe('ReviewService: failed commits store nothing', () => {
  it(
    'Stale_Write: refused, the form keeps its values, and no entry of the operation exists',
    async () => {
      const db = await fresh.open();
      const fx = await reviewFixture(db, 3);
      const other = await fresh.open();
      const g = gate();
      const reached = gate();
      const h = reviewHarness(db, { wrap: holdBeforeCommit(g.wait, reached.open) });
      const entered = form({
        disposition: 'Not a duplicate',
        rationale: 'Synthetic rationale kept for the stale test.',
      });
      const pending = h.service.submitDisposition({ target: target(fx, 0), form: entered });
      await reached.wait;
      // An intervening, valid write from another connection changes the Store_Revision.
      const intervening = mustCommit(
        await reviewHarness(other, { idStart: 0x600000 }).service.submitDisposition({
          target: target(fx, 1),
          form: form(),
        }),
      );
      const afterOther = structuredClone(await entries(db));
      g.open();
      const out: ReviewOutcome = await pending;
      expect(out.kind).toBe('not-saved');
      if (out.kind !== 'not-saved') return;
      expect(out.write.kind).toBe('stale');
      expect(out.message).toBe(copy.writeStaleNotice);
      expect(out.form).toEqual(entered);
      expect(entered).toEqual(
        form({
          disposition: 'Not a duplicate',
          rationale: 'Synthetic rationale kept for the stale test.',
        }),
      );
      expect(await entries(db)).toEqual(afterOther);
      expect(await storeRevision(db)).toBe(intervening.revision);
      expect(h.notified).toEqual([]);
      const marker = (await markers(db)).find((m) => m.operationId === h.ids.issued[0]);
      expect(marker).toMatchObject({ status: 'failed', failureCause: 'stale' });
      const serialized = await serializedStores(db);
      expect(containsText(serialized, entered.rationale)).toBe(false);
    },
    TIMEOUT_MS,
  );

  it(
    'writer role lost after T1 and before T2: not saved, failure recorded',
    async () => {
      const db = await fresh.open();
      const fx = await reviewFixture(db, 2);
      const before = await snapshot(db);
      const writer = mutableWriter();
      const g = gate();
      const reached = gate();
      const h = reviewHarness(db, { writer, wrap: holdBeforeCommit(g.wait, reached.open) });
      const entered = form();
      const pending = h.service.submitDisposition({ target: target(fx), form: entered });
      await reached.wait;
      writer.set('read-only', 'lock-request-failed');
      g.open();
      const out = await pending;
      expect(out).toMatchObject({
        kind: 'not-saved',
        message: copy.readOnlyExplanation,
        form: entered,
        write: { kind: 'not-writer', reason: 'lock-request-failed', failureRecorded: true },
      });
      expect(await entries(db)).toEqual([]);
      expect(await storeRevision(db)).toBe(before.revision);
      expect((await markers(db)).find((m) => m.operationId === h.ids.issued[0])).toMatchObject({
        status: 'failed',
        failureCause: 'unknown',
      });
    },
    TIMEOUT_MS,
  );

  it(
    'duplicate Decision_Entry_ID: T2 rolls back and the earlier entry stays unchanged',
    async () => {
      const db = await fresh.open();
      const fx = await reviewFixture(db, 2);
      const h1 = reviewHarness(db);
      const first = mustCommit(
        await h1.service.submitDisposition({ target: target(fx), form: form() }),
      );
      const storedFirst = structuredClone(await entries(db));
      const revision = await storeRevision(db);
      const seq = createSequentialIdGenerator(0x400000);
      const ids: IdGenerator = {
        next: <P extends string>(prefix: P) =>
          (prefix === 'dec' ? first.entry.decisionEntryId : seq.next(prefix)) as `${P}_${string}`,
      };
      const h2 = reviewHarness(db, { ids });
      const out = await h2.service.submitDisposition({
        target: target(fx),
        form: form({ disposition: 'Not a duplicate', rationale: 'Synthetic second opinion text.' }),
      });
      expect(out).toMatchObject({
        kind: 'not-saved',
        message: copy.writeConstraintNotice,
        write: { kind: 'aborted', cause: 'constraint', failureRecorded: true },
      });
      expect(await entries(db)).toEqual(storedFirst);
      expect(await storeRevision(db)).toBe(revision);
      expect(h2.notified).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    'simulated quota error in T2: nothing stored, revision unchanged, no notification',
    async () => {
      const db = await fresh.open();
      const fx = await reviewFixture(db, 2);
      const before = await snapshot(db);
      const others = await otherStores(db);
      const original = IDBObjectStore.prototype.add;
      vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
        this: IDBObjectStore,
        ...args: Parameters<IDBObjectStore['add']>
      ) {
        const request = original.apply(this, args);
        if (this.name === 'decisionEntries') {
          // Simulation: fake-indexeddb's internal abort step with a browser's quota error name.
          (this.transaction as unknown as { _abort(name: string): void })._abort(
            'QuotaExceededError',
          );
        }
        return request;
      });
      const h = reviewHarness(db);
      const entered = form();
      const out = await h.service.submitDisposition({ target: target(fx), form: entered });
      expect(out).toMatchObject({
        kind: 'not-saved',
        message: copy.writeQuotaNotice,
        form: entered,
        write: { kind: 'aborted', cause: 'quota', failureRecorded: true },
      });
      expect(await entries(db)).toEqual([]);
      expect(await storeRevision(db)).toBe(before.revision);
      expect(h.notified).toEqual([]);
      expect((await markers(db)).find((m) => m.operationId === h.ids.issued[0])).toMatchObject({
        status: 'failed',
        failureCause: 'quota',
      });
      expect(await otherStores(db)).toEqual(others);
    },
    TIMEOUT_MS,
  );
});

describe('ReviewService: no disposition is required for other actions (ADS-10.10)', () => {
  it(
    'cases can be read and screened again with and without dispositions; nothing else changes',
    async () => {
      const db = await fresh.open();
      const fx = await reviewFixture(db, 3);
      const fetchSpy = vi.fn(() => Promise.reject(new Error('network not allowed in tests')));
      vi.stubGlobal('fetch', fetchSpy);
      // Screening again with no disposition recorded.
      const again = await screeningHarness(db, {
        idStart: 0x700000,
      }).service.startFullScreeningRun();
      expect(again.kind).toBe('committed');
      expect(await db.getAll('cases')).toEqual(fx.cases);
      const h = reviewHarness(db);
      const saved = mustCommit(
        await h.service.submitDisposition({ target: target(fx), form: form() }),
      );
      const afterReview = structuredClone(await listDecisionEntries(db));
      // Screening again after a disposition: the entry is unchanged and still current.
      const third = await screeningHarness(db, {
        idStart: 0x800000,
      }).service.startFullScreeningRun();
      expect(third.kind).toBe('committed');
      expect(await listDecisionEntries(db)).toEqual(afterReview);
      expect(await h.service.currentDispositionForPair(saved.entry.pairKey)).toEqual(saved.entry);
      expect(await db.getAll('cases')).toEqual(fx.cases);
      expect(await db.getAll('aiSuggestions')).toEqual([]);
      expect(await db.getAll('humanDecisions')).toEqual([]);
      expect(fetchSpy).not.toHaveBeenCalled();
      // Two Record_IDs stay two separate records after "Potential duplicate".
      expect((await db.getAll('cases')).map((c) => c.recordId)).toEqual(
        fx.cases.map((c) => c.recordId),
      );
    },
    TIMEOUT_MS,
  );
});
