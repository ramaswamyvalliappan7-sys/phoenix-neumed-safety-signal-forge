// Task 9.3: the pure part of the ReviewService, checkDispositionForm (design 2 and 7;
// ADS-10.3, ADS-10.4, ADS-10.5). Every value is invented; planted strings come from the
// privacy corpus and are checked against the unchanged screener first.
import { describe, expect, it } from 'vitest';
import { validateDispositionForm } from '../../src/core/decisions/index.ts';
import { REDACTED_PLACEHOLDER, screenValue } from '../../src/core/privacy/screen.ts';
import type { DispositionForm } from '../../src/core/types.ts';
import {
  FICTIONAL_REVIEWER_IDENTITIES,
  checkDispositionForm,
  type DispositionFormCheck,
} from '../../src/services/review-service.ts';
import { copy } from '../../src/ui/copy.ts';
import { IDENTITY_A, PLANTED, RATIONALE_OK, form } from '../support/review.ts';

const WEAK_NOTICE = 'This text matches a name-like pattern and would be stored as [REDACTED]';

function strengths(text: string): string[] {
  return [...new Set(screenValue('x', text).matches.map((m) => m.strength))].sort();
}

function deepFreeze<T extends object>(value: T): T {
  return Object.freeze(value);
}

describe('planted strings (precondition)', () => {
  it('are flagged by the unchanged screener with the expected strength', () => {
    expect(strengths(PLANTED.strongIdentity)).toEqual(['strong']);
    expect(strengths(PLANTED.strongRationale)).toEqual(['strong']);
    expect(strengths(PLANTED.strongPhone)).toEqual(['strong']);
    expect(strengths(PLANTED.weakIdentity)).toEqual(['weak']);
    expect(strengths(PLANTED.weakIdentityPair)).toEqual(['weak']);
    expect(strengths(PLANTED.weakRationale)).toEqual(['weak']);
    expect(strengths(PLANTED.strongAndWeak)).toEqual(['strong', 'weak']);
    expect(strengths(IDENTITY_A)).toEqual([]);
    expect(strengths(RATIONALE_OK)).toEqual([]);
  });
});

describe('fictional reviewer identities', () => {
  it('offers the identity of design 2 and only identities that match no pattern', () => {
    expect(FICTIONAL_REVIEWER_IDENTITIES).toContain('Reviewer A (demo), drug safety physician');
    expect(FICTIONAL_REVIEWER_IDENTITIES).toEqual([
      copy.reviewFictionalIdentityA,
      copy.reviewFictionalIdentityB,
      copy.reviewFictionalIdentityC,
    ]);
    expect(FICTIONAL_REVIEWER_IDENTITIES.length).toBeGreaterThanOrEqual(1);
    for (const identity of FICTIONAL_REVIEWER_IDENTITIES) {
      expect(screenValue('reviewerIdentity', identity)).toEqual({
        value: identity,
        redacted: false,
        matches: [],
      });
      const check = checkDispositionForm(form({ reviewerIdentity: identity }));
      expect(check).toEqual({
        kind: 'ready',
        redactions: [],
        stored: { reviewerIdentity: identity, rationale: RATIONALE_OK },
      });
    }
  });

  it('gives no exemption to other text that mentions "demo" or "fictional"', () => {
    const check = checkDispositionForm(
      form({ reviewerIdentity: 'Fictional demo reviewer reviewer.demo@example.invalid' }),
    );
    expect(check.kind).toBe('privacy-refused');
    const weak = checkDispositionForm(form({ reviewerIdentity: 'Dr Alpha (demo)' }));
    expect(weak.kind).toBe('ready');
    expect(weak.kind === 'ready' && weak.redactions.map((r) => r.field)).toEqual([
      'reviewerIdentity',
    ]);
  });
});

describe('checkDispositionForm: missing items (reuses validateDispositionForm)', () => {
  it.each<[Partial<DispositionForm>, string[], string]>([
    [{ disposition: null }, ['disposition'], 'Disposition'],
    [{ reviewerIdentity: '' }, ['reviewerIdentity'], 'Fictional reviewer identity'],
    [{ rationale: ' \t\n' }, ['rationale'], 'Rationale'],
    [
      { disposition: null, reviewerIdentity: ' ', rationale: '' },
      ['disposition', 'reviewerIdentity', 'rationale'],
      'Disposition, Fictional reviewer identity, Rationale',
    ],
  ])('form %j lists exactly %j', (extra, missing, labels) => {
    const f = form(extra);
    const check = checkDispositionForm(f);
    expect(check).toEqual({
      kind: 'incomplete',
      missing,
      message: `Nothing was saved. Complete the missing items: ${labels}.`,
    });
    const core = validateDispositionForm(f);
    expect(core.ok === false && core.missing).toEqual(missing);
  });

  it('refuses a disposition value that is not one of the three', () => {
    const f = { ...form(), disposition: 'Confirmed match' } as unknown as DispositionForm;
    expect(checkDispositionForm(f)).toMatchObject({ kind: 'incomplete', missing: ['disposition'] });
  });

  it('never fills in or changes the form', () => {
    const f = deepFreeze(form({ rationale: '' }));
    const before = JSON.stringify(f);
    checkDispositionForm(f);
    expect(JSON.stringify(f)).toBe(before);
  });
});

type Kind = DispositionFormCheck['kind'];
const MATRIX: [string, string, string, Kind, string[], string[]][] = [
  // name, identity, rationale, kind, strong fields, redacted fields
  ['clean / clean', IDENTITY_A, RATIONALE_OK, 'ready', [], []],
  [
    'strong / clean',
    PLANTED.strongIdentity,
    RATIONALE_OK,
    'privacy-refused',
    ['reviewerIdentity'],
    [],
  ],
  ['clean / strong', IDENTITY_A, PLANTED.strongRationale, 'privacy-refused', ['rationale'], []],
  ['weak / clean', PLANTED.weakIdentity, RATIONALE_OK, 'ready', [], ['reviewerIdentity']],
  ['clean / weak', IDENTITY_A, PLANTED.weakRationale, 'ready', [], ['rationale']],
  [
    'weak / weak',
    PLANTED.weakIdentityPair,
    PLANTED.weakRationale,
    'ready',
    [],
    ['reviewerIdentity', 'rationale'],
  ],
  [
    'strong+weak in one field',
    PLANTED.strongAndWeak,
    RATIONALE_OK,
    'privacy-refused',
    ['reviewerIdentity'],
    [],
  ],
  [
    'strong / weak',
    PLANTED.strongIdentity,
    PLANTED.weakRationale,
    'privacy-refused',
    ['reviewerIdentity'],
    [],
  ],
  [
    'weak / strong',
    PLANTED.weakIdentity,
    PLANTED.strongPhone,
    'privacy-refused',
    ['rationale'],
    [],
  ],
  [
    'strong / strong',
    PLANTED.strongIdentity,
    PLANTED.strongRationale,
    'privacy-refused',
    ['reviewerIdentity', 'rationale'],
    [],
  ],
];

describe('checkDispositionForm: privacy combinations', () => {
  it.each(MATRIX)('%s', (_name, identity, rationale, kind, strongFields, redacted) => {
    const check = checkDispositionForm(form({ reviewerIdentity: identity, rationale }));
    expect(check.kind).toBe(kind);
    const shown = JSON.stringify(check);
    for (const text of [identity, rationale]) {
      if (screenValue('x', text).redacted) expect(shown.includes(text)).toBe(false);
    }
    if (check.kind === 'privacy-refused') {
      expect([...new Set(check.matches.map((m) => m.field))]).toEqual(strongFields);
      // Only strong categories, field labels, and the mask are shown.
      for (const m of check.matches) {
        expect(
          screenValue(m.field, m.field === 'rationale' ? rationale : identity).matches,
        ).toContainEqual({
          field: m.field,
          category: m.category,
          strength: 'strong',
        });
        expect(check.message).toContain(
          `${m.label}: ${m.category} pattern (\u2022\u2022\u2022\u2022)`,
        );
      }
      expect(check.message.startsWith('Nothing from this submission was saved')).toBe(true);
      expect(Object.keys(check).sort()).toEqual(['kind', 'matches', 'message']);
    }
    if (check.kind === 'ready') {
      expect(check.redactions.map((r) => r.field)).toEqual(redacted);
      for (const r of check.redactions) expect(r.notice).toBe(WEAK_NOTICE);
      expect(check.stored.reviewerIdentity).toBe(
        redacted.includes('reviewerIdentity') ? REDACTED_PLACEHOLDER : identity,
      );
      expect(check.stored.rationale).toBe(
        redacted.includes('rationale') ? REDACTED_PLACEHOLDER : rationale,
      );
    }
  });
});

describe('review copy', () => {
  it('keeps the exact weak-match notice of design 2 and the disposition statement', () => {
    expect(copy.reviewWeakMatchNotice).toBe(WEAK_NOTICE);
    expect(copy.reviewDispositionStatement).toBe(
      'Human screening judgment. Not a final medical assessment. No records were merged or changed.',
    );
    expect(copy.reviewSaved).toContain(copy.reviewDispositionStatement);
  });
});
