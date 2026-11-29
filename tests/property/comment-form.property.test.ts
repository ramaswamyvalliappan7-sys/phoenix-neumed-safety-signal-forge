// @vitest-environment node
// Feature: advanced-duplicate-screening, Property 32: Disposition form validation
// (Reviewer_Comment part, task 13.3; the disposition part is in disposition-form.property.test.ts)
// Validates: Requirements INT-5.8 (with INT-5.5 for the reviewer name and role label)
//
// Two parts:
// 1. validateCommentForm (pure, 500 runs): names, role labels, and comment texts that are
//    empty, Unicode white space only, or populated (including Unicode and markup-like text)
//    give exactly the missing items, once each, in form order; complete forms are accepted.
// 2. CommentService over fake-indexeddb with the real runWrite (100 runs): any submission
//    whose comment consists only of white space stores nothing, writes no operation marker,
//    and leaves the Store_Revision and every stored item unchanged.
// Expected results come from an oracle written in this file (its own list of Unicode
// White_Space code points); they are not taken from the code under test. fast-check prints
// the seed and the shrunk counterexample of any failure, so a failure can be replayed.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateCommentForm, type CommentForm } from '../../src/core/comments/index.ts';
import { openPnssfDatabase, type PnssfDatabase } from '../../src/storage/index.ts';
import { recId } from '../support/candidate.ts';
import { NAME_OK, ROLE_OK, TEXT_OK, commentHarness } from '../support/comments.ts';
import { dumpStores, storeRevision } from '../support/import.ts';
import { demoCase, seedCases } from '../support/screening.ts';
import { deepFreeze } from '../support/stored-case.ts';

const PURE_RUNS = 500;
const DB_RUNS = 100;
const TIMEOUT_MS = 300_000;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// Unicode White_Space code points plus U+FEFF, written out independently.
const WHITE_SPACE = [
  0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0x85, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004,
  0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff,
].map((c) => String.fromCodePoint(c));
const WS_SET = new Set(WHITE_SPACE);

const whiteSpace = fc
  .array(fc.constantFrom(...WHITE_SPACE), { minLength: 1, maxLength: 8 })
  .map((a) => a.join(''));
const populated = fc
  .tuple(
    fc.oneof(fc.constant(''), whiteSpace),
    fc.oneof(
      fc.constantFrom(
        'Reviewer A (demo)',
        'Drug safety physician (demo)',
        'Synthetic note for practice.',
        '<b>not markup</b>',
        'e\u0301\u4f8b',
        'x',
        '\u200b',
      ),
      fc
        .string({ minLength: 1, maxLength: 30, unit: 'grapheme' })
        .filter((s) => [...s].some((c) => !WS_SET.has(c))),
    ),
    fc.oneof(fc.constant(''), whiteSpace),
  )
  .map(([a, b, c]) => a + b + c);
const text = fc.oneof(fc.constant(''), whiteSpace, populated);

function isBlank(s: string): boolean {
  return [...s].every((c) => WS_SET.has(c));
}

function oracle(form: CommentForm): string[] {
  const missing: string[] = [];
  if (isBlank(form.reviewerName)) missing.push('reviewerName');
  if (isBlank(form.roleLabel)) missing.push('roleLabel');
  if (isBlank(form.text)) missing.push('text');
  return missing;
}

describe('Property 32 (Reviewer_Comment part): validateCommentForm', () => {
  it(
    'lists exactly the missing items once each, in form order, and accepts only complete forms',
    () => {
      const combos = new Map<string, number>();
      fc.assert(
        fc.property(text, text, text, (reviewerName, roleLabel, commentText) => {
          const form = deepFreeze({ reviewerName, roleLabel, text: commentText });
          const before = JSON.stringify(form);
          const expected = oracle(form);
          const result = validateCommentForm(form);
          expect(result).toEqual(
            expected.length === 0 ? { ok: true } : { ok: false, missing: expected },
          );
          expect(JSON.stringify(form)).toBe(before);
          const key = expected.join('+') || 'none';
          combos.set(key, (combos.get(key) ?? 0) + 1);
        }),
        { numRuns: PURE_RUNS },
      );
      expect([...combos.keys()].sort()).toEqual(
        [
          'none',
          'reviewerName',
          'roleLabel',
          'text',
          'reviewerName+roleLabel',
          'reviewerName+text',
          'roleLabel+text',
          'reviewerName+roleLabel+text',
        ].sort(),
      );
    },
    TIMEOUT_MS,
  );

  it(
    'refuses every comment that consists only of white space, whatever the name and role',
    () => {
      fc.assert(
        fc.property(fc.oneof(fc.constant(''), whiteSpace), text, text, (blank, name, role) => {
          const result = validateCommentForm({ reviewerName: name, roleLabel: role, text: blank });
          expect(result.ok).toBe(false);
          if (!result.ok) expect(result.missing).toContain('text');
        }),
        { numRuns: PURE_RUNS },
      );
    },
    TIMEOUT_MS,
  );

  it('treats values that are not text as missing', () => {
    for (const bad of [undefined, null, 0, false, {}, []]) {
      const form = {
        reviewerName: bad,
        roleLabel: ROLE_OK,
        text: TEXT_OK,
      } as unknown as CommentForm;
      expect(validateCommentForm(form)).toEqual({ ok: false, missing: ['reviewerName'] });
    }
  });
});

async function freshDb(): Promise<PnssfDatabase> {
  vi.stubGlobal('indexedDB', new IDBFactory());
  return openPnssfDatabase();
}

describe('Property 32 (Reviewer_Comment part): nothing is stored', () => {
  it(
    'a white-space-only comment stores nothing, writes no marker, and keeps the Store_Revision',
    async () => {
      let withEarlier = 0;
      await fc.assert(
        fc.asyncProperty(
          fc.oneof(fc.constant(''), whiteSpace),
          fc.oneof(fc.constant(NAME_OK), text),
          fc.oneof(fc.constant(ROLE_OK), text),
          fc.boolean(),
          async (blank, name, role, earlierComment) => {
            const db = await freshDb();
            try {
              await seedCases(db, [demoCase(recId(1), 'SYN-0001')]);
              const h = commentHarness(db);
              if (earlierComment) {
                withEarlier += 1;
                const earlier = await h.service.submitComment({
                  recordId: recId(1),
                  form: { reviewerName: NAME_OK, roleLabel: ROLE_OK, text: TEXT_OK },
                });
                expect(earlier.kind).toBe('committed');
              }
              const before = JSON.stringify(await dumpStores(db));
              const revision = await storeRevision(db);
              const form = { reviewerName: name, roleLabel: role, text: blank };
              const out = await h.service.submitComment({
                recordId: recId(1),
                form,
                acceptedRedactions: ['reviewerName', 'roleLabel', 'text'],
              });
              expect(out.kind).toBe('incomplete');
              if (out.kind === 'incomplete') {
                expect(out.missing).toEqual(oracle(form));
                expect(out.form).toEqual(form);
              }
              expect(JSON.stringify(await dumpStores(db))).toBe(before);
              expect(await storeRevision(db)).toBe(revision);
            } finally {
              db.close();
            }
          },
        ),
        { numRuns: DB_RUNS },
      );
      expect(withEarlier).toBeGreaterThan(0);
    },
    TIMEOUT_MS,
  );
});
