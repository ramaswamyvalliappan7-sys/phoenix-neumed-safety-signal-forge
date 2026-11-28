// Unit tests for the review disposition logic (task 7.1; design 5.12 and 7; ADS-10.1,
// ADS-10.3, ADS-11.5, ADS-11.7, ADS-11.8). Every identity, case reference, and rationale is
// invented. Expected values are written out here, not computed by the code under test.
//
// Out of scope here, and not claimed: privacy screening of identity and rationale at the
// save boundary (task 9.3), add-only storage and transactions (tasks 8.1 and 8.2), the
// storage part of Property 28 (task 9.3), and Reviewer_Comments (task 13.3).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import * as decisions from '../../../src/core/decisions/index.ts';
import {
  DISPOSITIONS,
  DISPOSITION_FORM_FIELDS,
  currentDisposition,
  evidenceChanged,
  evidenceChangedNotice,
  evidenceChanges,
  historyFor,
  scoreTenthsText,
  validateDispositionForm,
} from '../../../src/core/decisions/index.ts';
import type { DecisionEntry, DispositionForm, SignalOutcome } from '../../../src/core/types.ts';
import { CFG_VERSION, recId } from '../../support/candidate.ts';
import {
  CFG_OTHER,
  NINE_SIGNALS,
  PAIR_1,
  PAIR_2,
  SIGNAL_NAMES,
  decId,
  decisionEntry,
  signalResult,
  snapshotOf,
  withOutcome,
  withScore,
} from '../../support/decision.ts';
import { deepFreeze } from '../../support/stored-case.ts';

const IDENTITY = 'Reviewer B (demo), pharmacovigilance scientist';
const RATIONALE = 'Synthetic rationale: invented values reviewed for practice only.';
const UNICODE_SPACES = [
  ' ',
  '\t',
  '\n',
  '\r',
  '\v',
  '\f',
  '\u0085',
  '\u00a0',
  '\u1680',
  '\u2000',
  '\u2007',
  '\u200a',
  '\u2028',
  '\u2029',
  '\u202f',
  '\u205f',
  '\u3000',
  '\ufeff',
];

function form(extra: Partial<Record<keyof DispositionForm, unknown>> = {}): DispositionForm {
  return {
    disposition: 'Not a duplicate',
    reviewerIdentity: IDENTITY,
    rationale: RATIONALE,
    ...extra,
  } as DispositionForm;
}

describe('module surface (task 7.1 only)', () => {
  it('exports only the approved disposition logic, with no write, edit, or delete function', () => {
    expect(Object.keys(decisions).sort()).toEqual(
      [
        'DISPOSITIONS',
        'DISPOSITION_FORM_FIELDS',
        'EVIDENCE_CHANGED_NOTICE_TEXT',
        // Read-only ordering of all entries, added by task 11.6 (same order as historyFor).
        'chronologicalEntries',
        'currentDisposition',
        'evidenceChanged',
        'evidenceChangedNotice',
        'evidenceChanges',
        'historyFor',
        'isDisposition',
        'isMissingText',
        'scoreTenthsText',
        'validateDispositionForm',
      ].sort(),
    );
  });
});

describe('validateDispositionForm', () => {
  it('offers exactly the three documented dispositions, in order, frozen', () => {
    expect(DISPOSITIONS).toEqual([
      'Potential duplicate',
      'Not a duplicate',
      'Insufficient information',
    ]);
    expect(Object.isFrozen(DISPOSITIONS)).toBe(true);
    expect(DISPOSITION_FORM_FIELDS).toEqual(['disposition', 'reviewerIdentity', 'rationale']);
  });

  it.each(['Potential duplicate', 'Not a duplicate', 'Insufficient information'])(
    'accepts "%s" with an identity and a rationale',
    (d) => {
      expect(validateDispositionForm(form({ disposition: d }))).toEqual({ ok: true });
    },
  );

  it('reports a null or absent disposition as missing', () => {
    expect(validateDispositionForm(form({ disposition: null }))).toEqual({
      ok: false,
      missing: ['disposition'],
    });
    const absent = { reviewerIdentity: IDENTITY, rationale: RATIONALE } as DispositionForm;
    expect(validateDispositionForm(absent)).toEqual({ ok: false, missing: ['disposition'] });
  });

  it.each([
    'Duplicate',
    'Confirmed duplicate',
    'potential duplicate',
    'Potential duplicate ',
    ' Not a duplicate',
    'Insufficient Information',
    'Potential\u00a0duplicate',
    '',
    'Not yet reviewed',
  ])('refuses the invented or altered disposition %j', (d) => {
    expect(validateDispositionForm(form({ disposition: d }))).toEqual({
      ok: false,
      missing: ['disposition'],
    });
  });

  it('refuses dispositions that are not text', () => {
    for (const d of [0, 1, true, {}, ['Not a duplicate'], undefined]) {
      expect(validateDispositionForm(form({ disposition: d }))).toEqual({
        ok: false,
        missing: ['disposition'],
      });
    }
  });

  it('treats empty and Unicode white-space-only identity and rationale as missing', () => {
    expect(validateDispositionForm(form({ reviewerIdentity: '' }))).toEqual({
      ok: false,
      missing: ['reviewerIdentity'],
    });
    expect(validateDispositionForm(form({ rationale: '' }))).toEqual({
      ok: false,
      missing: ['rationale'],
    });
    for (const ws of UNICODE_SPACES) {
      expect(validateDispositionForm(form({ reviewerIdentity: ws.repeat(3) }))).toEqual({
        ok: false,
        missing: ['reviewerIdentity'],
      });
      expect(validateDispositionForm(form({ rationale: ws }))).toEqual({
        ok: false,
        missing: ['rationale'],
      });
    }
    expect(validateDispositionForm(form({ rationale: UNICODE_SPACES.join('') }))).toEqual({
      ok: false,
      missing: ['rationale'],
    });
  });

  it('counts text with any non-white-space character as present, including zero-width characters', () => {
    for (const text of ['A', '  x  ', '\u3000Reviewer C (demo)\u3000', '\u200b', '\u00b7']) {
      expect(validateDispositionForm(form({ reviewerIdentity: text, rationale: text }))).toEqual({
        ok: true,
      });
    }
  });

  it('names every missing item once, in fixed order, for every combination', () => {
    const cases: [Partial<Record<keyof DispositionForm, unknown>>, string[]][] = [
      [{ disposition: null, reviewerIdentity: ' ' }, ['disposition', 'reviewerIdentity']],
      [{ disposition: null, rationale: '\t' }, ['disposition', 'rationale']],
      [{ reviewerIdentity: '', rationale: '\n' }, ['reviewerIdentity', 'rationale']],
      [
        { disposition: 'Maybe', reviewerIdentity: '\u00a0', rationale: '' },
        ['disposition', 'reviewerIdentity', 'rationale'],
      ],
    ];
    for (const [extra, missing] of cases) {
      expect(validateDispositionForm(form(extra))).toEqual({ ok: false, missing });
    }
  });

  it('does not change or trim the form, and gives the same answer every time', () => {
    const f = deepFreeze(form({ reviewerIdentity: '  Reviewer D (demo)  ', rationale: ' r ' }));
    const before = JSON.stringify(f);
    const first = validateDispositionForm(f);
    for (let i = 0; i < 5; i += 1) expect(validateDispositionForm(f)).toEqual(first);
    expect(JSON.stringify(f)).toBe(before);
    expect(f.reviewerIdentity).toBe('  Reviewer D (demo)  ');
  });

  it('never infers a disposition: a high-scoring form without one is still refused', () => {
    const f = { disposition: null, reviewerIdentity: IDENTITY, rationale: RATIONALE, score: 1000 };
    expect(validateDispositionForm(f as DispositionForm)).toEqual({
      ok: false,
      missing: ['disposition'],
    });
  });
});

const T0 = '2026-11-02T14:05:09.123Z';
const T1 = '2026-11-02T14:05:09.124Z';
const T2 = '2026-11-03T08:00:00.000Z';

describe('currentDisposition', () => {
  it('returns undefined for no entries and the entry itself for one', () => {
    expect(currentDisposition([])).toBeUndefined();
    const only = decisionEntry();
    expect(currentDisposition([only])).toBe(only);
  });

  it('chooses the latest recordedAt regardless of input order', () => {
    const a = decisionEntry({ decisionEntryId: decId(1), recordedAt: T0 });
    const b = decisionEntry({ decisionEntryId: decId(2), recordedAt: T1 });
    const c = decisionEntry({ decisionEntryId: decId(3), recordedAt: T2 });
    expect(currentDisposition([a, b, c])).toBe(c);
    expect(currentDisposition([c, b, a])).toBe(c);
    expect(currentDisposition([b, c, a])).toBe(c);
  });

  it('separates timestamps one millisecond apart', () => {
    const a = decisionEntry({ decisionEntryId: decId(9), recordedAt: T0 });
    const b = decisionEntry({ decisionEntryId: decId(1), recordedAt: T1 });
    expect(currentDisposition([a, b])).toBe(b);
    expect(currentDisposition([b, a])).toBe(b);
  });

  it('a newer entry with a lower Decision_Entry_ID wins over an older one with a higher ID', () => {
    const older = decisionEntry({ decisionEntryId: decId(0xfff), recordedAt: T0 });
    const newer = decisionEntry({ decisionEntryId: decId(1), recordedAt: T2 });
    expect(currentDisposition([newer, older])).toBe(newer);
  });

  it('breaks equal timestamps by the larger Decision_Entry_ID in code-unit order', () => {
    const low = decisionEntry({ decisionEntryId: decId(1), recordedAt: T0 });
    const high = decisionEntry({ decisionEntryId: decId(2), recordedAt: T0 });
    expect(currentDisposition([low, high])).toBe(high);
    expect(currentDisposition([high, low])).toBe(high);
    // Code-unit order, not numeric or locale order: "a" (0x61) > "B" (0x42) > "9" (0x39).
    const ids = ['dec_9', 'dec_B', 'dec_a', 'dec_A'] as const;
    const tied = ids.map((id) => decisionEntry({ decisionEntryId: id, recordedAt: T0 }));
    expect(currentDisposition(tied)?.decisionEntryId).toBe('dec_a');
    expect(currentDisposition([...tied].reverse())?.decisionEntryId).toBe('dec_a');
  });

  it('treats the same instant written with and without milliseconds as a tie', () => {
    const a = decisionEntry({ decisionEntryId: decId(2), recordedAt: '2026-11-02T14:05:09Z' });
    const b = decisionEntry({ decisionEntryId: decId(1), recordedAt: '2026-11-02T14:05:09.000Z' });
    expect(currentDisposition([a, b])).toBe(a);
    expect(currentDisposition([b, a])).toBe(a);
  });

  it('ignores disposition, score, and run when ordering', () => {
    const a = decisionEntry({
      decisionEntryId: decId(1),
      recordedAt: T2,
      disposition: 'Insufficient information',
      similarityTenths: 0,
    });
    const b = decisionEntry({
      decisionEntryId: decId(2),
      recordedAt: T0,
      disposition: 'Potential duplicate',
      similarityTenths: 1000,
    });
    expect(currentDisposition([b, a])).toBe(a);
  });

  it('refuses a recordedAt that is not a UTC ISO 8601 timestamp', () => {
    for (const bad of [
      '',
      '2026-11-02',
      '2026-11-02T14:05:09+01:00',
      '2026-02-30T00:00:00.000Z',
      'x',
    ]) {
      expect(() => currentDisposition([decisionEntry({ recordedAt: bad })])).toThrow(RangeError);
    }
  });

  it('works on deeply frozen entries without changing them, for every permutation', () => {
    const entries = deepFreeze([
      decisionEntry({ decisionEntryId: decId(1), recordedAt: T0 }),
      decisionEntry({ decisionEntryId: decId(2), recordedAt: T0 }),
      decisionEntry({ decisionEntryId: decId(3), recordedAt: T1 }),
      decisionEntry({ decisionEntryId: decId(4), recordedAt: T1 }),
    ]);
    const before = JSON.stringify(entries);
    fc.assert(
      fc.property(fc.shuffledSubarray([...entries], { minLength: 4 }), (order) => {
        expect(currentDisposition(order)?.decisionEntryId).toBe(decId(4));
      }),
      { numRuns: 100 },
    );
    expect(JSON.stringify(entries)).toBe(before);
  });
});

describe('historyFor', () => {
  it('returns an empty history for an unknown Pair_Key or no entries', () => {
    expect(historyFor(PAIR_1, [])).toEqual([]);
    expect(historyFor(PAIR_2, [decisionEntry()])).toEqual([]);
  });

  it('returns a single entry', () => {
    const e = decisionEntry();
    expect(historyFor(PAIR_1, [e])).toEqual([e]);
  });

  it('keeps every entry, including changes of opinion and repeats, oldest first', () => {
    const e1 = decisionEntry({ decisionEntryId: decId(5), recordedAt: T0 });
    const e2 = decisionEntry({
      decisionEntryId: decId(4),
      recordedAt: T1,
      disposition: 'Not a duplicate',
    });
    const e3 = decisionEntry({ decisionEntryId: decId(3), recordedAt: T2 });
    const e4 = decisionEntry({ decisionEntryId: decId(2), recordedAt: T2 });
    const history = historyFor(PAIR_1, [e3, e1, e4, e2]);
    expect(history.map((e) => e.decisionEntryId)).toEqual([decId(5), decId(4), decId(2), decId(3)]);
    expect(history.map((e) => e.disposition)).toEqual([
      'Potential duplicate',
      'Not a duplicate',
      'Potential duplicate',
      'Potential duplicate',
    ]);
    expect(history.at(-1)).toBe(currentDisposition(history));
  });

  it('keeps pairs with the same Case_References completely separate', () => {
    const refs: [string, string] = ['DEMO-0100', 'DEMO-0200'];
    const p1 = [1, 2].map((n) =>
      decisionEntry({ decisionEntryId: decId(n), pairKey: PAIR_1, caseReferences: refs }),
    );
    const p2 = [3].map((n) =>
      decisionEntry({
        decisionEntryId: decId(n),
        pairKey: PAIR_2,
        recordIds: [recId(3), recId(4)],
        caseReferences: refs,
        recordedAt: T2,
      }),
    );
    const all = [p2[0] as DecisionEntry, ...p1];
    expect(historyFor(PAIR_1, all).map((e) => e.decisionEntryId)).toEqual([decId(1), decId(2)]);
    expect(historyFor(PAIR_2, all).map((e) => e.decisionEntryId)).toEqual([decId(3)]);
    expect(currentDisposition(historyFor(PAIR_1, all))?.decisionEntryId).toBe(decId(2));
  });

  it('does not match on one Record_ID only or on a reversed key', () => {
    const shared = decisionEntry({ pairKey: `${recId(1)}|${recId(9)}` });
    expect(historyFor(PAIR_1, [shared])).toEqual([]);
    const reversed = `${recId(2)}|${recId(1)}` as typeof PAIR_1;
    expect(historyFor(reversed, [decisionEntry()])).toEqual([]);
  });

  it('returns a new array of the unchanged entries and leaves the input untouched', () => {
    const input = deepFreeze([
      decisionEntry({ decisionEntryId: decId(2), recordedAt: T1 }),
      decisionEntry({ decisionEntryId: decId(1), recordedAt: T0 }),
    ]);
    const before = JSON.stringify(input);
    const history = historyFor(PAIR_1, input);
    expect(history).not.toBe(input);
    expect(history[0]).toBe(input[1]);
    history.pop();
    expect(input).toHaveLength(2);
    expect(JSON.stringify(input)).toBe(before);
    expect(historyFor(PAIR_1, input)).toEqual(historyFor(PAIR_1, input));
  });
});

describe('evidenceChanged and evidenceChanges', () => {
  const entry = deepFreeze(decisionEntry());
  const same = deepFreeze(snapshotOf(entry));

  it('is false when all five kinds of evidence agree, including with reordered signals', () => {
    expect(evidenceChanged(entry, same)).toBe(false);
    expect(evidenceChanges(entry, same)).toEqual([]);
    const reordered = { ...same, signals: [...same.signals].reverse() };
    expect(evidenceChanged(entry, reordered)).toBe(false);
  });

  it('ignores run ID, band, coverage, contributions, and Case_References', () => {
    const s = {
      ...same,
      runId: 'run_00000000-0000-4000-8000-0000000000ff' as const,
      band: 'moderate',
      score: { ...same.score, coverage: 10, prePenaltyTenths: 999, limitedInformation: true },
    };
    const e = { ...entry, caseReferences: ['DEMO-9999', 'DEMO-8888'] as [string, string] };
    expect(evidenceChanged(e, s)).toBe(false);
  });

  it('detects a changed score with the same outcomes, with no tolerance', () => {
    expect(evidenceChanged(entry, withScore(same, 749))).toBe(true);
    expect(evidenceChanges(entry, withScore(same, 747))).toEqual([
      { kind: 'score', fromTenths: 748, toTenths: 747 },
    ]);
  });

  it('detects each of the nine Signal_Outcomes changing alone, with the same score', () => {
    for (const signal of NINE_SIGNALS) {
      const to: SignalOutcome =
        entry.signalOutcomes[signal] === 'Conflict' ? 'No_Match' : 'Conflict';
      const s = withOutcome(same, signal, to);
      expect(s.score.similarityTenths).toBe(748);
      expect(evidenceChanges(entry, s)).toEqual([
        { kind: 'signalOutcome', signal, from: entry.signalOutcomes[signal], to },
      ]);
    }
  });

  it('detects a change between two outcomes that both give zero points', () => {
    const s = withOutcome(same, 'otherDates', 'Unknown_Stated');
    expect(evidenceChanges(entry, s)).toEqual([
      { kind: 'signalOutcome', signal: 'otherDates', from: 'Missing', to: 'Unknown_Stated' },
    ]);
  });

  it('detects a change of configuration, screener version, or normalization version alone', () => {
    expect(evidenceChanges(entry, { ...same, configurationVersion: CFG_OTHER })).toEqual([
      { kind: 'configuration', from: CFG_VERSION, to: CFG_OTHER },
    ]);
    expect(evidenceChanges(entry, { ...same, screenerVersion: 'screener-2' })).toEqual([
      { kind: 'screenerVersion', from: 'screener-1', to: 'screener-2' },
    ]);
    expect(evidenceChanges(entry, { ...same, normalizationVersion: 'norm-2' })).toEqual([
      { kind: 'normalizationVersion', from: 'norm-1', to: 'norm-2' },
    ]);
  });

  it('reports several changes in the fixed order', () => {
    let s = withOutcome(withOutcome(same, 'narrative', 'Exact_Match'), 'sex', 'Conflict');
    s = { ...withScore(s, 700), configurationVersion: CFG_OTHER, normalizationVersion: 'norm-2' };
    expect(evidenceChanges(entry, s).map((c) => c.kind)).toEqual([
      'configuration',
      'normalizationVersion',
      'score',
      'signalOutcome',
      'signalOutcome',
    ]);
    expect(
      evidenceChanges(entry, s).flatMap((c) => (c.kind === 'signalOutcome' ? [c.signal] : [])),
    ).toEqual(['sex', 'narrative']);
  });

  it('refuses a snapshot of a different Pair_Key instead of comparing it', () => {
    expect(() => evidenceChanged(entry, { ...same, pairKey: PAIR_2 })).toThrow(RangeError);
    expect(() => evidenceChangedNotice(entry, { ...same, pairKey: PAIR_2 })).toThrow(RangeError);
  });

  it('refuses malformed signal lists and scores', () => {
    const missing = { ...same, signals: same.signals.slice(1) };
    const repeated = { ...same, signals: [...same.signals, signalResult('sex', 'Exact_Match')] };
    const unknown = {
      ...same,
      signals: [...same.signals.slice(1), signalResult('x' as never, 'Exact_Match')],
    };
    const badOutcome = withOutcome(same, 'sex', 'Probable' as never);
    for (const s of [
      missing,
      repeated,
      unknown,
      badOutcome,
      withScore(same, 74.8),
      withScore(same, 1001),
    ]) {
      expect(() => evidenceChanged(entry, s)).toThrow(RangeError);
    }
    const partial = { ...entry, signalOutcomes: { ...entry.signalOutcomes, narrative: undefined } };
    expect(() => evidenceChanged(partial as never, same)).toThrow(RangeError);
  });

  it('does not change frozen inputs and is deterministic', () => {
    const s = deepFreeze(withScore(same, 100));
    const before = JSON.stringify([entry, s]);
    const first = evidenceChangedNotice(entry, s);
    for (let i = 0; i < 5; i += 1) {
      expect(evidenceChangedNotice(entry, s)).toBe(first);
      expect(evidenceChanged(entry, s)).toBe(true);
    }
    expect(JSON.stringify([entry, s])).toBe(before);
  });
});

describe('evidenceChangedNotice', () => {
  const entry = deepFreeze(decisionEntry());
  const same = deepFreeze(snapshotOf(entry));

  it('is null when nothing changed and the pair is still listed', () => {
    expect(evidenceChangedNotice(entry, same)).toBeNull();
  });

  it('formats scores in points with one decimal from integer tenths', () => {
    expect([0, 1, 9, 10, 700, 748, 1000].map(scoreTenthsText)).toEqual([
      '0.0',
      '0.1',
      '0.9',
      '1.0',
      '70.0',
      '74.8',
      '100.0',
    ]);
    expect(() => scoreTenthsText(-1)).toThrow(RangeError);
  });

  it('names each changed kind of evidence with its earlier and latest value', () => {
    expect(evidenceChangedNotice(entry, withScore(same, 700))).toBe(
      'Evidence changed since this disposition: score 74.8 \u2192 70.0 points.',
    );
    expect(evidenceChangedNotice(entry, { ...same, configurationVersion: CFG_OTHER })).toBe(
      `Evidence changed since this disposition: configuration ${CFG_VERSION} \u2192 ${CFG_OTHER}.`,
    );
    expect(evidenceChangedNotice(entry, { ...same, screenerVersion: 'screener-2' })).toBe(
      'Evidence changed since this disposition: screener version screener-1 \u2192 screener-2.',
    );
    expect(evidenceChangedNotice(entry, { ...same, normalizationVersion: 'norm-2' })).toBe(
      'Evidence changed since this disposition: normalization version norm-1 \u2192 norm-2.',
    );
    expect(evidenceChangedNotice(entry, withOutcome(same, 'sex', 'Conflict'))).toBe(
      'Evidence changed since this disposition: Patient sex outcome Exact_Match \u2192 Conflict.',
    );
  });

  it('names every change, in the fixed order, matching the design example', () => {
    const s = { ...withScore(same, 700), configurationVersion: CFG_OTHER };
    expect(evidenceChangedNotice(entry, s)).toBe(
      `Evidence changed since this disposition: configuration ${CFG_VERSION} \u2192 ${CFG_OTHER}; score 74.8 \u2192 70.0 points.`,
    );
  });

  it('adds the separate not-listed sentence and keeps it apart from evidence changes', () => {
    const notListed = { ...same, listed: false };
    expect(evidenceChanged(entry, notListed)).toBe(false);
    expect(evidenceChangedNotice(entry, notListed)).toBe(
      'This pair is no longer listed at the Reporting_Threshold.',
    );
    const changed = { ...withScore(same, 150), listed: false };
    expect(evidenceChanged(entry, changed)).toBe(true);
    expect(evidenceChangedNotice(entry, changed)).toBe(
      'Evidence changed since this disposition: score 74.8 \u2192 15.0 points. This pair is no longer listed at the Reporting_Threshold.',
    );
    for (const text of [
      evidenceChangedNotice(entry, notListed),
      evidenceChangedNotice(entry, changed),
    ]) {
      expect(text).not.toMatch(/deleted|erased|removed|suppressed|not a duplicate|confirmed/i);
    }
  });

  it('copies no Case_Reference, rationale, identity, or redacted text into the notice', () => {
    const e = decisionEntry({
      caseReferences: ['DEMO-ZQX-17', 'DEMO-ZQX-18'],
      rationale: 'Invented rationale marker qwertyuiop [REDACTED]',
      reviewerIdentity: 'Reviewer Z (demo) marker asdfghjkl',
    });
    let s = snapshotOf(e, { listed: false, configurationVersion: CFG_OTHER });
    for (const signal of NINE_SIGNALS) s = withOutcome(s, signal, 'Not_Comparable');
    s = withScore(s, 0);
    const text = evidenceChangedNotice(e, s) ?? '';
    for (const forbidden of [
      'DEMO-ZQX',
      'qwertyuiop',
      'asdfghjkl',
      '[REDACTED]',
      'Reviewer Z',
      'rec_',
    ]) {
      expect(text).not.toContain(forbidden);
    }
    for (const signal of NINE_SIGNALS) {
      if (e.signalOutcomes[signal] !== 'Not_Comparable')
        expect(text).toContain(SIGNAL_NAMES[signal]);
    }
  });

  it('inserts version identifiers literally, without replacement patterns', () => {
    const text = evidenceChangedNotice(entry, { ...same, screenerVersion: "$& $' $1 {to}" });
    expect(text).toBe(
      "Evidence changed since this disposition: screener version screener-1 \u2192 $& $' $1 {to}.",
    );
  });
});
