// Feature: advanced-duplicate-screening, Property 32: Disposition form validation
// Validates: Requirements ADS-10.3 (task 7.1, disposition part).
//
// Scope: the disposition-form part only. "Nothing is stored" is checked when the form is
// saved through ReviewService (task 9.3); the Reviewer_Comment part of Property 32
// (INT-5.8) is added in task 13.3 and is not claimed here.
//
// Generates the three dispositions, null, absent, invented and altered values, and
// identity and rationale texts that are empty, Unicode white space only, or populated
// fictional text. The expected list of missing items comes from an oracle written in this
// file; it does not call the code under test. fast-check prints the seed and the shrunk
// counterexample of any failure.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { validateDispositionForm } from '../../src/core/decisions/index.ts';
import type { DispositionForm } from '../../src/core/types.ts';
import { deepFreeze } from '../support/stored-case.ts';

const NUM_RUNS = 500; // pure function (design, Testing Strategy)
const TIMEOUT_MS = 120_000;

const THREE = ['Potential duplicate', 'Not a duplicate', 'Insufficient information'];
// Unicode White_Space code points plus U+FEFF, written out independently.
const WHITE_SPACE = [
  0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0x85, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004,
  0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff,
].map((c) => String.fromCodePoint(c));
const WS_SET = new Set(WHITE_SPACE);

const whiteSpace = fc
  .array(fc.constantFrom(...WHITE_SPACE), { minLength: 1, maxLength: 6 })
  .map((a) => a.join(''));
const populated = fc
  .tuple(
    fc.oneof(fc.constant(''), whiteSpace),
    fc.oneof(
      fc.constantFrom(
        'Reviewer A (demo), drug safety physician',
        'Reviewer B (demo)',
        'Synthetic rationale for practice.',
        'x',
        '\u200b',
      ),
      fc.string({ minLength: 1, maxLength: 20 }).filter((s) => [...s].some((c) => !WS_SET.has(c))),
    ),
    fc.oneof(fc.constant(''), whiteSpace),
  )
  .map(([a, b, c]) => a + b + c);
const text = fc.oneof(fc.constant(''), whiteSpace, populated);

const ABSENT = Symbol('absent');
const disposition = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom(...THREE) },
  { weight: 1, arbitrary: fc.constant(null) },
  { weight: 1, arbitrary: fc.constant(ABSENT) },
  {
    weight: 2,
    arbitrary: fc.constantFrom(
      'Duplicate',
      'Confirmed duplicate',
      'potential duplicate',
      'Not a duplicate ',
      'Insufficient',
      '',
      'Not yet reviewed',
    ),
  },
  { weight: 1, arbitrary: fc.string({ maxLength: 25 }) },
  { weight: 1, arbitrary: fc.oneof(fc.integer(), fc.boolean(), fc.constant(undefined)) },
);

function isBlank(s: unknown): boolean {
  return typeof s !== 'string' || [...s].every((c) => WS_SET.has(c));
}

describe('Property 32: Disposition form validation (disposition part)', () => {
  it(
    'lists exactly the missing items once each, in order, and accepts only complete forms',
    () => {
      const combos = new Map<string, number>();
      let accepted = 0;
      fc.assert(
        fc.property(disposition, text, text, (d, identity, rationale) => {
          const raw: Record<string, unknown> = { reviewerIdentity: identity, rationale };
          if (d !== ABSENT) raw.disposition = d;
          const form = deepFreeze(raw) as unknown as DispositionForm;
          const before = JSON.stringify(form);
          const expected: string[] = [];
          if (!(typeof d === 'string' && THREE.includes(d))) expected.push('disposition');
          if (isBlank(identity)) expected.push('reviewerIdentity');
          if (isBlank(rationale)) expected.push('rationale');
          const result = validateDispositionForm(form);
          expect(result).toEqual(
            expected.length === 0 ? { ok: true } : { ok: false, missing: expected },
          );
          expect(validateDispositionForm(form)).toEqual(result);
          expect(JSON.stringify(form)).toBe(before);
          expect(form.reviewerIdentity).toBe(identity);
          expect(form.rationale).toBe(rationale);
          const key = expected.join('+') || 'none';
          combos.set(key, (combos.get(key) ?? 0) + 1);
          if (expected.length === 0) accepted += 1;
        }),
        { numRuns: NUM_RUNS },
      );
      // All eight combinations of missing items occurred.
      expect([...combos.keys()].sort()).toEqual(
        [
          'none',
          'disposition',
          'reviewerIdentity',
          'rationale',
          'disposition+reviewerIdentity',
          'disposition+rationale',
          'reviewerIdentity+rationale',
          'disposition+reviewerIdentity+rationale',
        ].sort(),
      );
      expect(accepted).toBeGreaterThan(0);
    },
    TIMEOUT_MS,
  );

  it(
    'accepts each of the three dispositions whenever identity and rationale are populated',
    () => {
      fc.assert(
        fc.property(fc.constantFrom(...THREE), populated, populated, (d, identity, rationale) => {
          const form = deepFreeze({ disposition: d, reviewerIdentity: identity, rationale });
          expect(validateDispositionForm(form as DispositionForm)).toEqual({ ok: true });
        }),
        { numRuns: NUM_RUNS },
      );
    },
    TIMEOUT_MS,
  );

  it(
    'refuses every value that is not exactly one of the three dispositions',
    () => {
      fc.assert(
        fc.property(
          fc.oneof(
            fc.string(),
            fc.constantFrom(...THREE).map((s) => ` ${s}`),
            fc.constantFrom(...THREE).map((s) => s.toUpperCase()),
          ),
          (d) => {
            fc.pre(!THREE.includes(d));
            const form = {
              disposition: d,
              reviewerIdentity: 'Reviewer C (demo)',
              rationale: 'Synthetic.',
            };
            expect(validateDispositionForm(form as DispositionForm)).toEqual({
              ok: false,
              missing: ['disposition'],
            });
          },
        ),
        { numRuns: NUM_RUNS },
      );
    },
    TIMEOUT_MS,
  );
});
