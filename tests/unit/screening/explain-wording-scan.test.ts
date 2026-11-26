// Forbidden-wording scan of every Pair_Explanation template (task 6.5, "Done when";
// design 5.9; ADS-8.6, ADS-12.5). Uses the scanner of task 1.3 unchanged.
//
// How every template is covered, without relying on hand-picked examples:
// 1. The template registry PAIR_EXPLANATION_TEXT must equal the reviewed list written
//    out in tests/support/explain.ts, so a template cannot be added or changed without
//    this test and review noticing.
// 2. Every registry text is scanned as written, and every line template is scanned once
//    rendered for each of the nine signal names and for positive, fractional, zero, and
//    negative points.
// 3. explainPair is run for every signal with every outcome and absent reason it can
//    have, and for every combination of Conflicts that gives a Retention_Reason; every
//    text it returns must be a rendered registry template or the task 6.4 Retention_Reason,
//    and is scanned.
import { describe, expect, it } from 'vitest';
import { SIGNAL_IDS, SIGNAL_LABELS } from '../../../src/core/config/index.ts';
import {
  CONFLICT_RETENTION_LABEL,
  EXPLANATION_SECTION_OF,
  PAIR_EXPLANATION_TEXT,
  explainPair,
} from '../../../src/core/screening/index.ts';
import type {
  AbsentReason,
  PairExplanation,
  SignalId,
  SignalOutcome,
} from '../../../src/core/types.ts';
import { cfg } from '../../support/compare-pair.ts';
import {
  NOTE_HEURISTIC,
  NOTE_MISSING,
  NOTE_SHARED,
  REVIEWED_LINES,
  allLines,
  explanationProblems,
  pairOf,
  signalResults,
} from '../../support/explain.ts';
import {
  formatFindings,
  scanCopy,
  scanText,
  type WordingFinding,
} from '../../support/forbidden-wording.ts';
import type { OutcomeSpec } from '../../support/score.ts';

const POINTS = ['+20', '+7.2', '+0.1', '0', '\u221215', '\u22120.5'];

function render(template: string, label: string, points: string): string {
  return template.replace('{signal}', label).replace('{points}', points);
}

function texts(e: PairExplanation): string[] {
  return [
    e.label,
    ...allLines(e).map((x) => x.line.text),
    ...e.notes,
    ...(e.retention ? [e.retention.text] : []),
  ];
}

/** Every (outcome, reason) each signal can have (design 5.1 and 5.3). */
function variants(id: SignalId): [SignalOutcome, AbsentReason | undefined][] {
  const list: [SignalOutcome, AbsentReason | undefined][] = [
    ['Exact_Match', undefined],
    ['No_Match', undefined],
    ['Missing', 'blank'],
    ['Unknown_Stated', 'stated-unknown'],
    ['Not_Comparable', 'redacted'],
    ['Not_Comparable', 'not-comparable'],
  ];
  if (id !== 'caseReference') list.push(['Approximate_Match', undefined]);
  if (id === 'ageGroup' || id === 'sex' || id === 'onsetDate') list.push(['Conflict', undefined]);
  return list;
}

describe('Pair_Explanation template registry', () => {
  it('equals the reviewed templates, sections, notes, and label exactly', () => {
    expect(PAIR_EXPLANATION_TEXT).toEqual({
      label: 'Rule output',
      sections: {
        supporting: 'Supporting evidence',
        conflicting: 'Conflicting evidence',
        conflicts: 'Conflicts (points subtracted)',
        differences: 'Differences (no points subtracted)',
        notCompared: 'Not compared or missing',
      },
      lines: REVIEWED_LINES,
      notes: {
        sharedReference: NOTE_SHARED,
        missingInformation: NOTE_MISSING,
        heuristicScore: NOTE_HEURISTIC,
      },
    });
    // The three notes are the exact sentences of design 5.9.
    expect([NOTE_SHARED, NOTE_MISSING, NOTE_HEURISTIC]).toEqual([
      'A shared case reference alone does not establish that two records describe the same case.',
      'Missing information neither proves nor disproves that the two records are duplicates.',
      'Heuristic similarity score (not a probability).',
    ]);
  });

  it('has one line template for each non-absent outcome and each absent reason, and nothing else', () => {
    expect(Object.keys(PAIR_EXPLANATION_TEXT.lines).sort()).toEqual(
      [
        'Approximate_Match',
        'Conflict',
        'Exact_Match',
        'No_Match',
        'blank',
        'not-comparable',
        'redacted',
        'stated-unknown',
      ].sort(),
    );
    expect(EXPLANATION_SECTION_OF).toEqual({
      Exact_Match: 'supporting',
      Approximate_Match: 'supporting',
      Conflict: 'conflicts',
      No_Match: 'differences',
      Missing: 'notCompared',
      Unknown_Stated: 'notCompared',
      Not_Comparable: 'notCompared',
    });
  });
});

describe('forbidden-wording scan of every explanation template (task 1.3 scanner)', () => {
  it('finds nothing in the registry texts as written', () => {
    const findings = scanCopy(PAIR_EXPLANATION_TEXT);
    expect(findings, formatFindings(findings)).toEqual([]);
  });

  it('finds nothing in the nine signal names', () => {
    const findings = scanCopy(SIGNAL_LABELS);
    expect(findings, formatFindings(findings)).toEqual([]);
  });

  it('finds nothing in any line template rendered for every signal and every kind of points', () => {
    const findings: WordingFinding[] = [];
    let rendered = 0;
    for (const [key, template] of Object.entries(PAIR_EXPLANATION_TEXT.lines)) {
      for (const id of SIGNAL_IDS) {
        for (const points of POINTS) {
          findings.push(
            ...scanText(`${key}.${id}.${points}`, render(template, SIGNAL_LABELS[id], points)),
          );
          rendered += 1;
        }
      }
    }
    expect(rendered).toBe(8 * 9 * POINTS.length);
    expect(findings, formatFindings(findings)).toEqual([]);
  });

  it('every text explainPair returns, for every signal outcome and absent reason, is a scanned template', () => {
    const allowedLines = new Set<string>();
    for (const template of Object.values(PAIR_EXPLANATION_TEXT.lines)) {
      for (const id of SIGNAL_IDS) {
        allowedLines.add(template.replace('{signal}', SIGNAL_LABELS[id]));
      }
    }
    const allowedNotes = new Set<string>(Object.values(PAIR_EXPLANATION_TEXT.notes));
    const findings: WordingFinding[] = [];
    const usedTemplates = new Set<string>();
    let explanations = 0;
    for (const id of SIGNAL_IDS) {
      for (const [outcome, reason] of variants(id)) {
        for (const rest of ['Exact_Match', 'No_Match', 'Missing'] as const) {
          const spec: OutcomeSpec =
            outcome === 'Approximate_Match' ? ['Approximate_Match', 0.6] : outcome;
          const pair = pairOf(signalResults({ [id]: spec }, rest, reason ? { [id]: reason } : {}));
          const e = explainPair(pair, cfg);
          expect(explanationProblems(pair, e)).toEqual([]);
          explanations += 1;
          for (const { line } of allLines(e)) {
            const withoutPoints = line.text.replace(
              /\((?:\+|\u2212)?\d+(?:\.\d)? points\)$/,
              '({points} points)',
            );
            expect(allowedLines.has(withoutPoints), line.text).toBe(true);
            if (line.signal === id) usedTemplates.add(reason ?? outcome);
          }
          for (const note of e.notes) expect(allowedNotes.has(note), note).toBe(true);
          findings.push(
            ...texts(e).flatMap((text) =>
              scanText(`${id}.${outcome}.${reason ?? ''}.${rest}`, text),
            ),
          );
        }
      }
    }
    expect(explanations).toBeGreaterThan(150);
    expect([...usedTemplates].sort()).toEqual(Object.keys(PAIR_EXPLANATION_TEXT.lines).sort());
    expect(findings, formatFindings(findings)).toEqual([]);
  });

  it('finds nothing in the Retention_Reason for every combination of Conflicts', () => {
    const conflictSets: SignalId[][] = [
      ['ageGroup'],
      ['sex'],
      ['onsetDate'],
      ['ageGroup', 'sex'],
      ['ageGroup', 'onsetDate'],
      ['sex', 'onsetDate'],
      ['ageGroup', 'sex', 'onsetDate'],
    ];
    const findings: WordingFinding[] = [];
    let retained = 0;
    for (const conflicts of conflictSets) {
      for (const support of [
        { suspectProducts: 'Exact_Match', eventTerms: 'Exact_Match' },
        {
          suspectProducts: 'Exact_Match',
          eventTerms: ['Approximate_Match', 0.6],
          narrative: ['Approximate_Match', 0.6],
          otherDates: 'Exact_Match',
        },
      ] as Partial<Record<SignalId, OutcomeSpec>>[]) {
        const named: Partial<Record<SignalId, OutcomeSpec>> = { ...support };
        for (const id of conflicts) named[id] = 'Conflict';
        const pair = pairOf(signalResults(named, 'No_Match'));
        const e = explainPair(pair, cfg);
        expect(explanationProblems(pair, e)).toEqual([]);
        if (e.retention) {
          retained += 1;
          expect(
            e.retention.text.startsWith(
              `${CONFLICT_RETENTION_LABEL}. Score before conflict penalties: `,
            ),
          ).toBe(true);
        }
        findings.push(...texts(e).flatMap((text) => scanText(conflicts.join('+'), text)));
      }
    }
    expect(retained).toBe(conflictSets.length * 2);
    expect(findings, formatFindings(findings)).toEqual([]);
  });

  it('caps are structured rule references with no generated sentence', () => {
    const e = explainPair(
      pairOf(signalResults({ sex: 'Conflict', ageGroup: 'Conflict' }, 'Exact_Match')),
      cfg,
    );
    expect(e.caps).toEqual([
      { signal: 'sex', capBand: 'moderate' },
      { signal: 'ageGroup', capBand: 'moderate' },
    ]);
    for (const cap of e.caps) expect(Object.keys(cap).sort()).toEqual(['capBand', 'signal']);
  });

  it('the scanner still rejects unsuitable wording (positive controls)', () => {
    for (const bad of [
      'Suspect products: confirmed duplicate (+20 points)',
      'Patient sex: values show the same patient (+10 points)',
      'Heuristic similarity score (a probability).',
      'Event terms: rash caused by the product (+20 points)',
      'Event terms: values mapped to MedDRA (+20 points)',
    ]) {
      expect(scanText('control', bad).length, bad).toBeGreaterThan(0);
    }
  });
});
