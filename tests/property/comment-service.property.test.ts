// @vitest-environment node
// Property-based tests for task 13.3 (design Properties 27 and 33, Reviewer_Comment parts,
// plus a supporting property for Record_ID association and append-only storage). Each
// property runs 100 generated scenarios against fake-indexeddb with the real runWrite, a real
// committed Screening_Run, a real Decision_Entry, and the real CommentService; every
// persistence assertion reads the stored IndexedDB items. fast-check prints the seed and
// shrunk counterexample of any failure, so a failure can be replayed with `{ seed, path }`.
// Every value is invented; planted strings come from tests/fixtures/privacy-corpus and are
// first checked against the unchanged screener. Expected outcomes come from the corpus
// labels and from oracles written in this file.
//
// Scope in task 13.3:
// - Property 27: the Reviewer_Comment part (Screening_Run: task 9.2; Review_Disposition:
//   task 9.3; exports: task 20.1).
// - Property 33: extended to Reviewer_Comments (reviewer name, role label, comment text);
//   exports and restore are tasks 20.1 and 22.2.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { COMMENT_FORM_FIELDS, type CommentFormField } from '../../src/core/comments/index.ts';
import { REDACTED_PLACEHOLDER, screenValue } from '../../src/core/privacy/screen.ts';
import type { RecordId, ReviewerComment } from '../../src/core/types.ts';
import {
  openPnssfDatabase,
  type OperationMarker,
  type PnssfDatabase,
  type WriterRole,
} from '../../src/storage/index.ts';
import { recId } from '../support/candidate.ts';
import { NAME_OK, ROLE_OK, TEXT_OK, commentFixture, commentHarness } from '../support/comments.ts';
import { containsText, dumpStores, serializedStores, storeRevision } from '../support/import.ts';

const TIMEOUT_MS = 300_000;
const RUNS = 100;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function withFreshDb<T>(work: (db: PnssfDatabase) => Promise<T>): Promise<T> {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const db = await openPnssfDatabase();
  try {
    return await work(db);
  } finally {
    db.close();
  }
}

// ---------------------------------------------------------------------------
// Planted and clean strings
// ---------------------------------------------------------------------------
interface CorpusItem {
  text: string;
  expectedOutcome: string;
  expectedCategories?: string[];
}
function corpus(file: string): CorpusItem[] {
  return (
    JSON.parse(readFileSync(path.join(root, 'tests/fixtures/privacy-corpus', file), 'utf8')) as {
      items: CorpusItem[];
    }
  ).items;
}
// The five strong categories of design 2, written out independently.
const STRONG_CATEGORIES = new Set([
  'email-like',
  'telephone-like',
  'national-id-like',
  'street-address-like',
  'labelled-identifier',
]);
const STRONG_ITEMS = corpus('planted-strong-patterns.json').filter(
  (i) => i.expectedOutcome === 'strong',
);
const WEAK = corpus('planted-weak-patterns.json')
  .filter((i) => i.expectedOutcome === 'weak')
  .map((i) => i.text);
const STRONG = STRONG_ITEMS.map((i) => i.text);
const strongCategoriesOf = new Map(
  STRONG_ITEMS.map((i) => [
    i.text,
    (i.expectedCategories ?? []).filter((c) => STRONG_CATEGORIES.has(c)),
  ]),
);
const FLAGGED: readonly string[] = [...STRONG, ...WEAK];

// Clean values: fictional names and roles, and synthetic comment texts with Unicode, line
// breaks, and markup-like text. The precondition test checks that none matches a pattern.
const CLEAN: Readonly<Record<CommentFormField, readonly string[]>> = {
  reviewerName: [NAME_OK, 'Reviewer B (demo)', 'Reviewer C (demo), demo team'],
  roleLabel: [ROLE_OK, 'pharmacovigilance physician (demo)', 'Demo role: case reviewer'],
  text: [
    TEXT_OK,
    'Synthetic note.\nOnset date differs by one day; product agrees.',
    'R\u00e9action cutan\u00e9e not\u00e9e (demo) \u4f8b',
    '<script>alert(1)</script> is shown as text only.',
    '  leading spaces and a trailing tab\t',
  ],
};

type Kind = 'clean' | 'weak' | 'strong';
const textOf = (field: CommentFormField, kind: Kind, i: number): string => {
  const list = kind === 'clean' ? CLEAN[field] : kind === 'weak' ? WEAK : STRONG;
  return list[i % list.length] ?? '';
};
const fieldPlan = fc.record({
  kind: fc.oneof(
    { weight: 2, arbitrary: fc.constant<Kind>('clean') },
    { weight: 1, arbitrary: fc.constant<Kind>('weak') },
    { weight: 1, arbitrary: fc.constant<Kind>('strong') },
  ),
  index: fc.nat(),
});
const submission = fc.record({
  record: fc.nat({ max: 3 }),
  reviewerName: fieldPlan,
  roleLabel: fieldPlan,
  text: fieldPlan,
  accept: fc.subarray<CommentFormField>(['reviewerName', 'roleLabel', 'text']),
});
type Submission = typeof submission extends fc.Arbitrary<infer T> ? T : never;

// Every field weak with all redactions accepted is rare under independent choices, so a
// fifth of the P33 scenarios are drawn from that case directly.
const p33Submission = fc.oneof(
  { weight: 4, arbitrary: submission },
  {
    weight: 1,
    arbitrary: fc.tuple(submission, fc.nat(), fc.nat(), fc.nat()).map(([s, i, j, k]) => ({
      ...s,
      reviewerName: { kind: 'weak' as const, index: i },
      roleLabel: { kind: 'weak' as const, index: j },
      text: { kind: 'weak' as const, index: k },
      accept: ['reviewerName', 'roleLabel', 'text'] as CommentFormField[],
    })),
  },
);

function formOf(s: Submission) {
  return {
    reviewerName: textOf('reviewerName', s.reviewerName.kind, s.reviewerName.index),
    roleLabel: textOf('roleLabel', s.roleLabel.kind, s.roleLabel.index),
    text: textOf('text', s.text.kind, s.text.index),
  };
}

describe('planted and clean strings (precondition)', () => {
  it('the unchanged screener flags every planted string and none of the clean values', () => {
    expect(STRONG.length).toBeGreaterThanOrEqual(3);
    expect(WEAK.length).toBeGreaterThanOrEqual(3);
    for (const t of STRONG) {
      const s = screenValue('text', t);
      expect(s.matches.some((m) => m.strength === 'strong')).toBe(true);
      expect(
        [
          ...new Set(s.matches.filter((m) => m.strength === 'strong').map((m) => m.category)),
        ].sort(),
      ).toEqual([...(strongCategoriesOf.get(t) ?? [])].sort());
    }
    for (const t of WEAK) {
      const s = screenValue('text', t);
      expect(s.redacted).toBe(true);
      expect(s.matches.every((m) => m.strength === 'weak')).toBe(true);
    }
    for (const field of COMMENT_FORM_FIELDS) {
      for (const t of CLEAN[field]) expect(screenValue(field, t).matches).toEqual([]);
    }
    for (const t of FLAGGED) expect(t.includes(REDACTED_PLACEHOLDER)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Property 27 (Reviewer_Comment part)
// ---------------------------------------------------------------------------
const FIXED_STORES = [
  'cases',
  'batches',
  'importReports',
  'validationRuns',
  'findings',
  'screeningConfigs',
  'screeningRuns',
  'candidatePairs',
  'decisionEntries',
  'aiSuggestions',
  'humanDecisions',
] as const;

type Step =
  | { kind: 'submit'; s: Submission }
  | { kind: 'blank' }
  | { kind: 'unknown-record' }
  | { kind: 'read-only' };
const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 6, arbitrary: submission.map((s): Step => ({ kind: 'submit', s })) },
  { weight: 1, arbitrary: fc.constant<Step>({ kind: 'blank' }) },
  { weight: 1, arbitrary: fc.constant<Step>({ kind: 'unknown-record' }) },
  { weight: 1, arbitrary: fc.constant<Step>({ kind: 'read-only' }) },
);

describe('Property 27 (Reviewer_Comment part)', () => {
  // Feature: advanced-duplicate-screening, Property 27: Screening and review never change stored cases or rule output
  // Validates: INT-5.7 (Reviewer_Comment part; with INT-3.10)
  it(
    'P27: comment submissions leave every case, Normalized_Value, Finding, run, Candidate_Pair, Decision_Entry, and earlier comment byte-for-byte unchanged and add at most one comment, one marker, and one revision',
    async () => {
      const branches = { committed: 0, refusedBeforeWrite: 0, failedInWrite: 0 };
      await fc.assert(
        fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 5 }), async (steps) => {
          await withFreshDb(async (db) => {
            const fx = await commentFixture(db);
            const writer = commentHarness(db);
            const readOnlyRole: WriterRole = {
              role: () => 'read-only',
              readOnlyReason: () => 'lock-held-elsewhere',
            };
            const readOnly = commentHarness(db, { writer: readOnlyRole, idStart: 0x600000 });
            const initial = await dumpStores(db);
            for (const st of steps) {
              const before = await dumpStores(db);
              const revision = await storeRevision(db);
              let recordId: string = fx.ids[0] ?? '';
              let form = { reviewerName: NAME_OK, roleLabel: ROLE_OK, text: TEXT_OK };
              let accept: CommentFormField[] = [];
              let service = writer.service;
              if (st.kind === 'submit') {
                recordId = fx.ids[st.s.record] ?? '';
                form = formOf(st.s);
                accept = st.s.accept;
              } else if (st.kind === 'blank') {
                form = { ...form, text: ' \n\t ' };
              } else if (st.kind === 'unknown-record') {
                recordId = recId(0xbeef);
              } else {
                service = readOnly.service;
              }
              const out = await service.submitComment({
                recordId,
                form,
                acceptedRedactions: accept,
              });
              const after = await dumpStores(db);
              for (const store of FIXED_STORES) {
                expect(JSON.stringify(after[store])).toBe(JSON.stringify(initial[store]));
              }
              expect(after.aiSuggestions).toEqual([]);
              expect(after.humanDecisions).toEqual([]);
              const beforeComments = before.reviewerComments as ReviewerComment[];
              const afterComments = after.reviewerComments as ReviewerComment[];
              for (const c of beforeComments) {
                expect(JSON.stringify(afterComments.find((x) => x.commentId === c.commentId))).toBe(
                  JSON.stringify(c),
                );
              }
              const beforeMarkers = before.operations as OperationMarker[];
              const afterMarkers = after.operations as OperationMarker[];
              for (const m of beforeMarkers) expect(afterMarkers).toContainEqual(m);
              if (out.kind === 'committed') {
                branches.committed += 1;
                expect(afterComments).toHaveLength(beforeComments.length + 1);
                expect(afterMarkers).toHaveLength(beforeMarkers.length + 1);
                expect(await storeRevision(db)).toBe((revision ?? 0) + 1);
              } else if (out.kind === 'case-unavailable' && out.write !== undefined) {
                // The unknown Record_ID is found missing inside runWrite: a failed marker only.
                branches.failedInWrite += 1;
                expect(st.kind).toBe('unknown-record');
                expect(afterComments).toEqual(beforeComments);
                expect(afterMarkers).toHaveLength(beforeMarkers.length + 1);
                expect(await storeRevision(db)).toBe(revision);
              } else {
                branches.refusedBeforeWrite += 1;
                expect(out.kind).not.toBe('not-saved');
                expect(afterComments).toEqual(beforeComments);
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
      expect(branches.failedInWrite).toBeGreaterThan(0);
    },
    TIMEOUT_MS,
  );
});

// ---------------------------------------------------------------------------
// Property 33 (Reviewer_Comments)
// ---------------------------------------------------------------------------
describe('Property 33 (Reviewer_Comments)', () => {
  // Feature: advanced-duplicate-screening, Property 33: Flagged values are never persisted or shown
  // (Reviewer_Comment part; import rows and file names: task 9.1; reviewer identity and
  // rationale: task 9.3; exports and restore: tasks 20.1 and 22.2).
  // Validates: INT-2.4, INT-2.5, INT-2.7, INT-2.11, INT-5.9
  it(
    'P33: strong matches store nothing and report only field and category; weak matches are stored only as [REDACTED] after acceptance; flagged text never appears in a store, an outcome, or the console',
    async () => {
      const branches = { strong: 0, weakNotAccepted: 0, weakSaved: 0, clean: 0, allWeak: 0 };
      await fc.assert(
        fc.asyncProperty(p33Submission, async (s) => {
          await withFreshDb(async (db) => {
            const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
              vi.spyOn(console, m).mockImplementation(() => undefined),
            );
            const fx = await commentFixture(db);
            const h = commentHarness(db);
            const recordId = fx.ids[s.record] as RecordId;
            // One earlier committed comment that must stay unchanged.
            const earlier = await h.service.submitComment({
              recordId,
              form: { reviewerName: NAME_OK, roleLabel: ROLE_OK, text: TEXT_OK },
            });
            expect(earlier.kind).toBe('committed');
            const before = await dumpStores(db);
            const revision = await storeRevision(db);
            const entered = formOf(s);
            const out = await h.service.submitComment({
              recordId,
              form: entered,
              acceptedRedactions: s.accept,
            });
            const kinds: Record<CommentFormField, Kind> = {
              reviewerName: s.reviewerName.kind,
              roleLabel: s.roleLabel.kind,
              text: s.text.kind,
            };
            const strongFields = COMMENT_FORM_FIELDS.filter((f) => kinds[f] === 'strong');
            const weakFields = COMMENT_FORM_FIELDS.filter((f) => kinds[f] === 'weak');
            const after = await dumpStores(db);
            if (strongFields.length > 0) {
              branches.strong += 1;
              expect(out.kind).toBe('privacy-refused');
              if (out.kind === 'privacy-refused') {
                const expected = strongFields.flatMap((f) =>
                  (strongCategoriesOf.get(entered[f]) ?? []).map((category) => `${f}:${category}`),
                );
                expect(out.matches.map((m) => `${m.field}:${m.category}`).sort()).toEqual(
                  [...expected].sort(),
                );
                for (const m of out.matches)
                  expect(Object.keys(m).sort()).toEqual(['category', 'field']);
              }
              expect(after).toEqual(before);
            } else if (weakFields.some((f) => !s.accept.includes(f))) {
              branches.weakNotAccepted += 1;
              expect(out.kind).toBe('redaction-not-accepted');
              if (out.kind === 'redaction-not-accepted') expect(out.redactions).toEqual(weakFields);
              expect(after).toEqual(before);
            } else {
              expect(out.kind).toBe('committed');
              if (out.kind !== 'committed') return;
              if (weakFields.length > 0) branches.weakSaved += 1;
              else branches.clean += 1;
              if (weakFields.length === 3) branches.allWeak += 1;
              for (const f of COMMENT_FORM_FIELDS) {
                expect(out.comment[f]).toBe(
                  kinds[f] === 'weak' ? REDACTED_PLACEHOLDER : entered[f],
                );
              }
              expect(out.comment.redacted).toBe(weakFields.length > 0);
              expect(out.comment.recordId).toBe(recordId);
              expect(out.comment.label).toBe('Human comment');
              expect((after.reviewerComments as ReviewerComment[]).length).toBe(
                (before.reviewerComments as ReviewerComment[]).length + 1,
              );
              expect(await storeRevision(db)).toBe((revision ?? 0) + 1);
            }
            // The earlier comment is unchanged.
            if (earlier.kind === 'committed') {
              expect(await db.get('reviewerComments', earlier.comment.commentId)).toEqual(
                earlier.comment,
              );
            }
            // Flagged text is in no store (comments, markers, meta), no outcome field other than
            // the transient `form`, and no console call.
            const serialized = await serializedStores(db);
            const shown: Record<string, unknown> = { ...out };
            delete shown.form;
            const shownText = JSON.stringify(shown);
            const consoleText = JSON.stringify(consoleSpies.map((spy) => spy.mock.calls));
            for (const t of FLAGGED) {
              expect(containsText(serialized, t)).toBe(false);
              expect(containsText(shownText, t)).toBe(false);
              expect(containsText(consoleText, t)).toBe(false);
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
      expect(branches.allWeak).toBeGreaterThan(0);
    },
    TIMEOUT_MS,
  );
});

// ---------------------------------------------------------------------------
// Supporting property: Record_ID association and append-only comments
// ---------------------------------------------------------------------------
/** Independent oracle: earlier recordedAt first, equal times by Comment_ID. */
function oracleOrder(a: ReviewerComment, b: ReviewerComment): number {
  const ta = Date.parse(a.recordedAt);
  const tb = Date.parse(b.recordedAt);
  if (ta !== tb) return ta - tb;
  return a.commentId < b.commentId ? -1 : a.commentId > b.commentId ? 1 : 0;
}

describe('Supporting property: comments stay attached to their Record_ID and are append-only', () => {
  // Validates: INT-5.5, INT-5.10, INT-3.10 (supports Properties 27 and 33)
  it(
    'every committed comment is listed under exactly its own Record_ID, records sharing a Case_Reference never share comments, and earlier comments never change',
    async () => {
      const branches = { sharedReference: 0, ties: 0 };
      await fc.assert(
        fc.asyncProperty(
          fc.array(fc.record({ record: fc.nat({ max: 3 }), text: fc.nat() }), {
            minLength: 1,
            maxLength: 8,
          }),
          fc.constantFrom(0, 1000),
          async (plan, clockStepMs) => {
            await withFreshDb(async (db) => {
              const fx = await commentFixture(db);
              const h = commentHarness(db, { clockStepMs });
              const model: ReviewerComment[] = [];
              for (const p of plan) {
                const recordId = fx.ids[p.record] as RecordId;
                const text = CLEAN.text[p.text % CLEAN.text.length] ?? TEXT_OK;
                const out = await h.service.submitComment({
                  recordId,
                  form: { reviewerName: NAME_OK, roleLabel: ROLE_OK, text },
                });
                expect(out.kind).toBe('committed');
                if (out.kind !== 'committed') return;
                expect(out.comment.recordId).toBe(recordId);
                expect(out.comment.text).toBe(text);
                expect(h.clock.issued).toContain(out.comment.recordedAt);
                expect(h.ids.issued).toContain(out.comment.commentId);
                model.push(out.comment);
                const stored = await db.getAll('reviewerComments');
                expect([...stored].sort(oracleOrder)).toEqual([...model].sort(oracleOrder));
              }
              expect(new Set(model.map((c) => c.commentId)).size).toBe(model.length);
              for (const recordId of fx.ids) {
                const expected = model.filter((c) => c.recordId === recordId).sort(oracleOrder);
                expect(await h.reader.commentsForRecord(recordId)).toEqual(expected);
                if (new Set(expected.map((c) => c.recordedAt)).size < expected.length) {
                  branches.ties += 1;
                }
              }
              // Records 1 and 4 share the Case_Reference "SYN-0001".
              const [r1, , , r4] = fx.ids;
              if (model.some((c) => c.recordId === r1) && model.some((c) => c.recordId === r4)) {
                branches.sharedReference += 1;
                const one = await h.reader.commentsForRecord(r1 as RecordId);
                const four = await h.reader.commentsForRecord(r4 as RecordId);
                expect(one.every((c) => c.recordId === r1)).toBe(true);
                expect(four.every((c) => c.recordId === r4)).toBe(true);
              }
            });
          },
        ),
        { numRuns: RUNS },
      );
      expect(branches.sharedReference).toBeGreaterThan(0);
      expect(branches.ties).toBeGreaterThan(0);
    },
    TIMEOUT_MS,
  );
});
