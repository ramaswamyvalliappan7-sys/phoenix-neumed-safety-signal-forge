// @vitest-environment node
// Integration tests of the CommentService and CommentReader (task 13.3; design 2, 8.2, 12.4;
// INT-2.4, INT-2.11, INT-3.10, INT-5.5 to INT-5.10) over fake-indexeddb with the real
// runWrite, a real committed Screening_Run, and a real Decision_Entry. Every persistence
// assertion reads the stored IndexedDB items. Expected values are written out in this file
// (literal comments, field lists, and categories), not taken from the code under test.
// Every value is invented; planted strings come from the privacy corpus and are checked
// against the unchanged screener first.
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REDACTED_PLACEHOLDER, screenValue } from '../../src/core/privacy/screen.ts';
import type {
  IdGenerator,
  ReadOnlyReason,
  ReviewerComment,
  TabRole,
} from '../../src/core/types.ts';
import { createCommentReader } from '../../src/services/comment-reader.ts';
import type { CommentOutcome } from '../../src/services/comment-service.ts';
import type { OperationMarker, PnssfDatabase, WriterRole } from '../../src/storage/index.ts';
import { recId } from '../support/candidate.ts';
import {
  NAME_OK,
  PLANTED_COMMENT,
  ROLE_OK,
  TEXT_OK,
  T_COMMENT,
  commentFixture,
  commentForm,
  commentHarness,
  mustCommitComment,
} from '../support/comments.ts';
import { createSequentialIdGenerator } from '../support/fakes.ts';
import { containsText, dumpStores, serializedStores, storeRevision } from '../support/import.ts';
import { holdBeforeCommit } from '../support/review.ts';
import { withFreshIndexedDb } from '../support/storage.ts';

const fresh = withFreshIndexedDb();
const TIMEOUT_MS = 60_000;

/** Stores a comment must never change (everything except reviewerComments, meta, operations). */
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

let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];
beforeEach(() => {
  consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
    vi.spyOn(console, m).mockImplementation(() => undefined),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
});

function consoleText(): string {
  return JSON.stringify(consoleSpies.map((spy) => spy.mock.calls));
}

async function setup(options: Parameters<typeof commentHarness>[1] = {}) {
  const db = await fresh.open();
  const fx = await commentFixture(db);
  const h = commentHarness(db, options);
  return { db, fx, h };
}

async function comments(db: PnssfDatabase): Promise<ReviewerComment[]> {
  return db.getAll('reviewerComments');
}

/** Asserts that the store contents and the Store_Revision are exactly as before. */
async function expectUnchanged(db: PnssfDatabase, before: unknown, revision: number | undefined) {
  expect(JSON.stringify(await dumpStores(db))).toBe(JSON.stringify(before));
  expect(await storeRevision(db)).toBe(revision);
}

/** A writer role that a test can switch off while a write is in progress. */
function switchableWriter(): WriterRole & { lose(reason: ReadOnlyReason): void } {
  let role: TabRole = 'writer';
  let reason: ReadOnlyReason | null = null;
  return {
    role: () => role,
    readOnlyReason: () => reason,
    lose(next) {
      role = 'read-only';
      reason = next;
    },
  };
}

describe('planted strings (precondition)', () => {
  it('the unchanged screener classifies the planted and clean values as the tests expect', () => {
    for (const text of [NAME_OK, ROLE_OK, TEXT_OK]) {
      expect(screenValue('text', text).matches).toEqual([]);
    }
    for (const text of [
      PLANTED_COMMENT.strongEmail,
      PLANTED_COMMENT.strongMrn,
      PLANTED_COMMENT.strongPhone,
    ]) {
      expect(screenValue('text', text).matches.some((m) => m.strength === 'strong')).toBe(true);
    }
    for (const text of [
      PLANTED_COMMENT.weakHonorific,
      PLANTED_COMMENT.weakPair,
      PLANTED_COMMENT.weakText,
    ]) {
      const s = screenValue('text', text);
      expect(s.redacted).toBe(true);
      expect(s.matches.every((m) => m.strength === 'weak')).toBe(true);
    }
    expect(screenValue('text', PLANTED_COMMENT.strongEmail).matches[0]?.category).toBe(
      'email-like',
    );
    expect(screenValue('text', PLANTED_COMMENT.strongMrn).matches[0]?.category).toBe(
      'labelled-identifier',
    );
  });
});

describe('CommentService: saving a valid synthetic comment', () => {
  it(
    'stores exactly one Reviewer_Comment attached to the Record_ID, with the Clock time and an IdGenerator Comment_ID, and changes no other data',
    async () => {
      const { db, h } = await setup({ clockStepMs: 0 });
      const before = await dumpStores(db);
      const revision = await storeRevision(db);
      const markersBefore = (before.operations as OperationMarker[]).length;

      const out = mustCommitComment(
        await h.service.submitComment({ recordId: recId(2), form: commentForm() }),
      );

      const issuedComIds = h.ids.issued.filter((id) => id.startsWith('com_'));
      expect(issuedComIds).toEqual([out.comment.commentId]);
      const expected: ReviewerComment = {
        commentId: out.comment.commentId,
        recordId: recId(2),
        reviewerName: 'Reviewer A (demo)',
        roleLabel: 'Drug safety physician (demo)',
        text: 'Synthetic note: onset date and product agree with the narrative; checked for practice.',
        redacted: false,
        recordedAt: '2026-11-06T09:30:00.000Z',
        label: 'Human comment',
      };
      expect(out.comment).toEqual(expected);
      expect(out.comment.commentId).toMatch(
        /^com_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
      expect(await comments(db)).toEqual([expected]);
      expect(await storeRevision(db)).toBe((revision ?? 0) + 1);

      const after = await dumpStores(db);
      for (const store of FIXED_STORES) {
        expect(JSON.stringify(after[store])).toBe(JSON.stringify(before[store]));
      }
      const markers = after.operations as OperationMarker[];
      expect(markers).toHaveLength(markersBefore + 1);
      expect(
        markers.filter(
          (m) =>
            !(before.operations as OperationMarker[]).some((b) => b.operationId === m.operationId),
        ),
      ).toEqual([expect.objectContaining({ kind: 'reviewer-comment', status: 'committed' })]);
    },
    TIMEOUT_MS,
  );

  it(
    'stores the texts exactly as entered, including line breaks, leading spaces, Unicode, and markup-like text',
    async () => {
      const { db, h } = await setup();
      const text =
        '  Line one of a synthetic note\n\tsecond line \u00e9\u0301 \u4f8b <b>bold</b> & "quotes"\n';
      const out = mustCommitComment(
        await h.service.submitComment({
          recordId: recId(1),
          form: commentForm({ text, roleLabel: ' Synthetic role (demo) ' }),
        }),
      );
      expect(screenValue('text', text).matches).toEqual([]);
      const [stored] = await comments(db);
      expect(stored?.text).toBe(text);
      expect(stored?.roleLabel).toBe(' Synthetic role (demo) ');
      expect(stored).toEqual(out.comment);
    },
    TIMEOUT_MS,
  );
});

describe('CommentService: required items (INT-5.5, INT-5.8)', () => {
  const cases: [string, Partial<ReturnType<typeof commentForm>>, string[]][] = [
    ['empty comment text', { text: '' }, ['text']],
    ['white-space-only comment text', { text: ' \t\n\u00a0\u2003\u3000\ufeff' }, ['text']],
    ['missing reviewer name', { reviewerName: '' }, ['reviewerName']],
    ['white-space-only role label', { roleLabel: '   ' }, ['roleLabel']],
    [
      'every item missing',
      { reviewerName: ' ', roleLabel: '', text: '\n' },
      ['reviewerName', 'roleLabel', 'text'],
    ],
  ];
  for (const [name, change, missing] of cases) {
    it(
      `refuses ${name}, stores nothing, writes no marker, and keeps the Store_Revision`,
      async () => {
        const { db, h } = await setup();
        const before = await dumpStores(db);
        const revision = await storeRevision(db);
        const form = commentForm(change);
        const out = await h.service.submitComment({ recordId: recId(1), form });
        expect(out).toEqual({ kind: 'incomplete', missing, form });
        await expectUnchanged(db, before, revision);
        // No invented reviewer details were filled in anywhere.
        expect(h.ids.issued).toEqual([]);
      },
      TIMEOUT_MS,
    );
  }

  it('does not treat a zero-width character as white space (same rule as the disposition form)', async () => {
    const { h } = await setup();
    const out = await h.service.submitComment({
      recordId: recId(1),
      form: commentForm({ text: '\u200b' }),
    });
    expect(out.kind).toBe('committed');
  });
});

describe('CommentService: privacy screening (INT-2.11, INT-5.9)', () => {
  const strongCases: [
    string,
    Partial<ReturnType<typeof commentForm>>,
    { field: string; category: string }[],
  ][] = [
    [
      'an email-like comment',
      { text: PLANTED_COMMENT.strongEmail },
      [{ field: 'text', category: 'email-like' }],
    ],
    [
      'a labelled identifier in the comment',
      { text: PLANTED_COMMENT.strongMrn },
      [{ field: 'text', category: 'labelled-identifier' }],
    ],
    [
      'a telephone-like reviewer name',
      { reviewerName: PLANTED_COMMENT.strongPhone },
      [{ field: 'reviewerName', category: 'telephone-like' }],
    ],
    [
      'an email-like role label',
      { roleLabel: PLANTED_COMMENT.strongEmail },
      [{ field: 'roleLabel', category: 'email-like' }],
    ],
  ];
  for (const [name, change, matches] of strongCases) {
    it(
      `refuses ${name}: nothing stored, only field and category reported, no flagged text anywhere`,
      async () => {
        const { db, h } = await setup();
        const before = await dumpStores(db);
        const revision = await storeRevision(db);
        const form = commentForm(change);
        const out = await h.service.submitComment({
          recordId: recId(1),
          form,
          acceptedRedactions: ['reviewerName', 'roleLabel', 'text'],
        });
        expect(out).toEqual({ kind: 'privacy-refused', matches, form });
        await expectUnchanged(db, before, revision);
        const flagged = Object.values(change).join('');
        const shown: Record<string, unknown> = { ...out };
        delete shown.form;
        expect(containsText(JSON.stringify(shown), flagged)).toBe(false);
        expect(containsText(await serializedStores(db), flagged)).toBe(false);
        expect(containsText(consoleText(), flagged)).toBe(false);
      },
      TIMEOUT_MS,
    );
  }

  it('refuses a value with a strong and a weak pattern even when its redaction was accepted', async () => {
    const { db, h } = await setup();
    const before = await dumpStores(db);
    const revision = await storeRevision(db);
    const out = await h.service.submitComment({
      recordId: recId(1),
      form: commentForm({ text: PLANTED_COMMENT.strongAndWeak }),
      acceptedRedactions: ['text'],
    });
    expect(out.kind).toBe('privacy-refused');
    if (out.kind === 'privacy-refused') {
      expect(out.matches).toEqual([{ field: 'text', category: 'email-like' }]);
    }
    await expectUnchanged(db, before, revision);
  });

  it(
    'needs the acceptance of every weak (name-like) field before saving, then stores only [REDACTED] for it',
    async () => {
      const { db, h } = await setup();
      const before = await dumpStores(db);
      const revision = await storeRevision(db);
      const form = commentForm({
        reviewerName: PLANTED_COMMENT.weakHonorific,
        text: PLANTED_COMMENT.weakText,
      });
      const first = await h.service.submitComment({ recordId: recId(3), form });
      expect(first).toEqual({
        kind: 'redaction-not-accepted',
        redactions: ['reviewerName', 'text'],
        form,
      });
      const partly = await h.service.submitComment({
        recordId: recId(3),
        form,
        acceptedRedactions: ['text'],
      });
      expect(partly.kind).toBe('redaction-not-accepted');
      await expectUnchanged(db, before, revision);

      const saved = mustCommitComment(
        await h.service.submitComment({
          recordId: recId(3),
          form,
          acceptedRedactions: ['text', 'reviewerName'],
        }),
      );
      expect(saved.comment).toMatchObject({
        recordId: recId(3),
        reviewerName: '[REDACTED]',
        roleLabel: 'Drug safety physician (demo)',
        text: '[REDACTED]',
        redacted: true,
        label: 'Human comment',
      });
      expect(REDACTED_PLACEHOLDER).toBe('[REDACTED]');
      const serialized = await serializedStores(db);
      for (const flagged of [PLANTED_COMMENT.weakHonorific, PLANTED_COMMENT.weakText]) {
        expect(containsText(serialized, flagged)).toBe(false);
        expect(containsText(JSON.stringify(saved), flagged)).toBe(false);
        expect(containsText(consoleText(), flagged)).toBe(false);
      }
    },
    TIMEOUT_MS,
  );

  it('marks a clean comment as not redacted, and an accepted acceptance list without matches changes nothing', async () => {
    const { h } = await setup();
    const out = mustCommitComment(
      await h.service.submitComment({
        recordId: recId(1),
        form: commentForm(),
        acceptedRedactions: ['text'],
      }),
    );
    expect(out.comment.redacted).toBe(false);
    expect(out.comment.text).toBe(TEXT_OK);
  });
});

describe('CommentService: Writer_Tab only (design 8.1, 8.2)', () => {
  it('refuses in a Read_Only_Tab before any marker is written', async () => {
    const db = await fresh.open();
    await commentFixture(db);
    const readOnly: WriterRole = {
      role: () => 'read-only',
      readOnlyReason: () => 'lock-held-elsewhere',
    };
    const h = commentHarness(db, { writer: readOnly });
    const before = await dumpStores(db);
    const revision = await storeRevision(db);
    const form = commentForm();
    const out = await h.service.submitComment({ recordId: recId(1), form });
    expect(out).toEqual({
      kind: 'refused',
      reason: 'not-writer',
      readOnlyReason: 'lock-held-elsewhere',
      form,
    });
    await expectUnchanged(db, before, revision);
  });

  it('fails closed when the writer role cannot be read', async () => {
    const db = await fresh.open();
    await commentFixture(db);
    const broken: WriterRole = {
      role: () => {
        throw new Error('unavailable');
      },
      readOnlyReason: () => null,
    };
    const out = await commentHarness(db, { writer: broken }).service.submitComment({
      recordId: recId(1),
      form: commentForm(),
    });
    expect(out).toMatchObject({ kind: 'refused', readOnlyReason: 'lock-request-failed' });
    expect(await comments(db)).toEqual([]);
  });

  it(
    'stores nothing when the writer role is lost after preparation, and keeps earlier comments',
    async () => {
      const db = await fresh.open();
      await commentFixture(db);
      const writer = switchableWriter();
      const earlier = mustCommitComment(
        await commentHarness(db, { writer }).service.submitComment({
          recordId: recId(1),
          form: commentForm(),
        }),
      );
      // Preparation finishes; the role is lost before T2 is reached; then the write goes on.
      let reached: () => void = () => undefined;
      const prepared = new Promise<void>((resolve) => {
        reached = resolve;
      });
      const until = prepared.then(() => {
        writer.lose('lock-held-elsewhere');
      });
      const held = commentHarness(db, {
        writer,
        idStart: 0x500000,
        wrap: holdBeforeCommit(until, reached),
      });
      const before = await dumpStores(db);
      const revision = await storeRevision(db);
      const out = await held.service.submitComment({
        recordId: recId(1),
        form: commentForm({ text: 'A second synthetic note.' }),
      });
      expect(out.kind).toBe('not-saved');
      if (out.kind === 'not-saved') expect(out.write.kind).toBe('not-writer');
      expect(await comments(db)).toEqual([earlier.comment]);
      expect(await storeRevision(db)).toBe(revision);
      const after = await dumpStores(db);
      for (const store of [...FIXED_STORES, 'reviewerComments'] as const) {
        expect(JSON.stringify(after[store])).toBe(JSON.stringify(before[store]));
      }
      // The marker of the refused operation records the failure; nothing else was added.
      const newMarkers = (after.operations as OperationMarker[]).filter(
        (m) =>
          !(before.operations as OperationMarker[]).some((b) => b.operationId === m.operationId),
      );
      expect(newMarkers.map((m) => m.status)).toEqual(['failed']);
    },
    TIMEOUT_MS,
  );
});

describe('CommentService: storage failures leave everything unchanged (design 8.2)', () => {
  it(
    'a simulated quota error stores nothing and keeps the earlier comment and the Store_Revision',
    async () => {
      const { db, h } = await setup();
      const earlier = mustCommitComment(
        await h.service.submitComment({ recordId: recId(1), form: commentForm() }),
      );
      const before = await dumpStores(db);
      const revision = await storeRevision(db);
      const original = IDBObjectStore.prototype.add;
      vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
        this: IDBObjectStore,
        ...args: Parameters<IDBObjectStore['add']>
      ) {
        const request = original.apply(this, args);
        if (this.name === 'reviewerComments') {
          (this.transaction as unknown as { _abort(name: string): void })._abort(
            'QuotaExceededError',
          );
        }
        return request;
      });
      const out = await h.service.submitComment({
        recordId: recId(1),
        form: commentForm({ text: 'Another synthetic note.' }),
      });
      expect(out).toMatchObject({ kind: 'not-saved', write: { kind: 'aborted', cause: 'quota' } });
      vi.mocked(IDBObjectStore.prototype.add).mockRestore();
      expect(await comments(db)).toEqual([earlier.comment]);
      expect(await storeRevision(db)).toBe(revision);
      const after = await dumpStores(db);
      for (const store of [...FIXED_STORES, 'reviewerComments'] as const) {
        expect(JSON.stringify(after[store])).toBe(JSON.stringify(before[store]));
      }
    },
    TIMEOUT_MS,
  );

  it(
    'a duplicate Comment_ID is refused by add() and never overwrites the earlier comment',
    async () => {
      const db = await fresh.open();
      await commentFixture(db);
      const seq = createSequentialIdGenerator(0x400000);
      let forced: string | null = null;
      const ids: IdGenerator = {
        next: <P extends string>(prefix: P) =>
          (prefix === 'com' && forced !== null ? forced : seq.next(prefix)) as `${P}_${string}`,
      };
      const h = commentHarness(db, { ids });
      const earlier = mustCommitComment(
        await h.service.submitComment({ recordId: recId(1), form: commentForm() }),
      );
      forced = earlier.comment.commentId;
      const revision = await storeRevision(db);
      const out = await h.service.submitComment({
        recordId: recId(2),
        form: commentForm({ text: 'A different synthetic note.' }),
      });
      expect(out).toMatchObject({
        kind: 'not-saved',
        write: { kind: 'aborted', cause: 'constraint' },
      });
      expect(await comments(db)).toEqual([earlier.comment]);
      expect(await storeRevision(db)).toBe(revision);
    },
    TIMEOUT_MS,
  );

  it('refuses a well-formed Record_ID that is not stored, and text that is not a Record_ID', async () => {
    const { db, h } = await setup();
    const revision = await storeRevision(db);
    const missing = await h.service.submitComment({
      recordId: recId(0xdead),
      form: commentForm(),
    });
    expect(missing.kind).toBe('case-unavailable');
    if (missing.kind === 'case-unavailable') {
      expect(missing.write?.kind).toBe('preparation-failed');
    }
    const markers = (await db.getAll('operations')).length;
    for (const recordId of ['SYN-0001', '', 'rec_1', `${recId(1)} `]) {
      const out = await h.service.submitComment({ recordId, form: commentForm() });
      expect(out).toEqual({ kind: 'case-unavailable', form: commentForm() });
    }
    expect((await db.getAll('operations')).length).toBe(markers);
    expect(await comments(db)).toEqual([]);
    expect(await storeRevision(db)).toBe(revision);
  });
});

describe('Reviewer_Comments per Record_ID (INT-5.10) and append-only history', () => {
  it(
    'keeps comments of two records that share a Case_Reference apart',
    async () => {
      const { db, fx, h } = await setup();
      const [r1, , , r4] = fx.ids;
      if (r1 === undefined || r4 === undefined) throw new Error('fixture');
      expect(fx.cases[0]?.caseReference.text).toBe('SYN-0001');
      expect(fx.cases[3]?.caseReference.text).toBe('SYN-0001');
      const a = mustCommitComment(
        await h.service.submitComment({
          recordId: r1,
          form: commentForm({ text: 'Note on record one.' }),
        }),
      );
      const b = mustCommitComment(
        await h.service.submitComment({
          recordId: r4,
          form: commentForm({ text: 'Note on record four.' }),
        }),
      );
      expect(await h.reader.commentsForRecord(r1)).toEqual([a.comment]);
      expect(await h.reader.commentsForRecord(r4)).toEqual([b.comment]);
      expect(await h.reader.commentsForRecord(recId(2))).toEqual([]);
      expect(a.comment.recordId).toBe(r1);
      expect(b.comment.recordId).toBe(r4);
      expect((await db.getAll('cases')).map((c) => c.recordId).sort()).toEqual([...fx.ids].sort());
    },
    TIMEOUT_MS,
  );

  it(
    'appends each comment, keeps every earlier comment unchanged, and lists them oldest first with Comment_ID tie-breaks',
    async () => {
      const db = await fresh.open();
      await commentFixture(db);
      // A frozen clock: every comment has the same timestamp, so Comment_ID decides the order.
      const frozen = commentHarness(db, { clockStepMs: 0 });
      const saved: ReviewerComment[] = [];
      for (const text of [
        'First synthetic note.',
        'Second synthetic note.',
        'Third synthetic note.',
      ]) {
        const before = await comments(db);
        const out = mustCommitComment(
          await frozen.service.submitComment({ recordId: recId(1), form: commentForm({ text }) }),
        );
        const after = await comments(db);
        expect(after).toHaveLength(before.length + 1);
        for (const c of before) expect(after).toContainEqual(c);
        saved.push(out.comment);
      }
      expect(saved.every((c) => c.recordedAt === T_COMMENT)).toBe(true);
      const byId = [...saved].sort((x, y) => (x.commentId < y.commentId ? -1 : 1));
      expect(await frozen.reader.commentsForRecord(recId(1))).toEqual(byId);

      // Comments stored out of order (earlier timestamp, later Comment_ID) are listed by time.
      const later = commentHarness(db, { idStart: 0x100, clockStart: '2026-11-05T08:00:00.000Z' });
      const early = mustCommitComment(
        await later.service.submitComment({
          recordId: recId(1),
          form: commentForm({ text: 'Earlier synthetic note.' }),
        }),
      );
      expect(early.comment.commentId < (byId[0]?.commentId ?? '')).toBe(true);
      const listed = await later.reader.commentsForRecord(recId(1));
      expect(listed.map((c) => c.text)).toEqual([
        'Earlier synthetic note.',
        ...byId.map((c) => c.text),
      ]);
    },
    TIMEOUT_MS,
  );

  it('the reader opens no storage for text that is not a Record_ID', async () => {
    const reader = createCommentReader({
      openDatabase: () => Promise.reject(new Error('should not open')),
    });
    for (const id of ['', 'SYN-0001', 'com_x', '<script>']) {
      expect(await reader.commentsForRecord(id)).toEqual([]);
    }
  });

  it('offers no edit, delete, merge, or overwrite function', async () => {
    const { h } = await setup();
    expect(Object.keys(h.service)).toEqual(['submitComment']);
    expect(Object.keys(h.reader)).toEqual(['commentsForRecord']);
    expect(Object.isFrozen(h.service)).toBe(true);
  });

  it('returns a copy of the committed comment, so changing it changes nothing stored', async () => {
    const { db, h } = await setup();
    const out: CommentOutcome = await h.service.submitComment({
      recordId: recId(1),
      form: commentForm(),
    });
    const committed = mustCommitComment(out);
    const stored = await comments(db);
    committed.comment.text = 'changed';
    expect(await comments(db)).toEqual(stored);
  });
});
