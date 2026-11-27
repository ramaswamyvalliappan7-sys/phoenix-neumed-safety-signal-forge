// Forbidden-wording scan of the Evidence_Changed_Notice templates and the disposition
// values (task 7.1; design 5.12 and 7; ADS-11.7, ADS-12.5). Uses the task 1.3 scanner
// unchanged. The registry must equal the reviewed texts below, so a template cannot be
// added or changed without this test and review noticing; every template is also scanned
// as rendered for every signal, every outcome change, and the not-listed sentence.
import { describe, expect, it } from 'vitest';
import {
  DISPOSITIONS,
  EVIDENCE_CHANGED_NOTICE_TEXT,
  evidenceChangedNotice,
} from '../../../src/core/decisions/index.ts';
import type { CandidatePairSnapshot, SignalOutcome } from '../../../src/core/types.ts';
import {
  CFG_OTHER,
  NINE_SIGNALS,
  SEVEN_OUTCOMES,
  decisionEntry,
  snapshotOf,
  withOutcome,
  withScore,
} from '../../support/decision.ts';
import {
  formatFindings,
  scanCopy,
  scanText,
  type WordingFinding,
} from '../../support/forbidden-wording.ts';

describe('Evidence_Changed_Notice template registry', () => {
  it('equals the reviewed templates exactly', () => {
    expect(EVIDENCE_CHANGED_NOTICE_TEXT).toEqual({
      intro: 'Evidence changed since this disposition: ',
      separator: '; ',
      end: '.',
      parts: {
        configuration: 'configuration {from} \u2192 {to}',
        screenerVersion: 'screener version {from} \u2192 {to}',
        normalizationVersion: 'normalization version {from} \u2192 {to}',
        score: 'score {from} \u2192 {to} points',
        signalOutcome: '{signal} outcome {from} \u2192 {to}',
      },
      notListed: 'This pair is no longer listed at the Reporting_Threshold.',
    });
    expect(Object.isFrozen(EVIDENCE_CHANGED_NOTICE_TEXT)).toBe(true);
    expect(Object.isFrozen(EVIDENCE_CHANGED_NOTICE_TEXT.parts)).toBe(true);
  });
});

describe('forbidden-wording scan (task 1.3 scanner)', () => {
  it('finds nothing in the registry or the three disposition values', () => {
    const findings = [...scanCopy(EVIDENCE_CHANGED_NOTICE_TEXT), ...scanCopy(DISPOSITIONS)];
    expect(findings, formatFindings(findings)).toEqual([]);
  });

  it('finds nothing in any rendered notice', () => {
    const entry = decisionEntry();
    const base = snapshotOf(entry);
    const findings: WordingFinding[] = [];
    let rendered = 0;
    for (const signal of NINE_SIGNALS) {
      for (const to of SEVEN_OUTCOMES) {
        for (const listed of [true, false]) {
          const text = evidenceChangedNotice(entry, { ...withOutcome(base, signal, to), listed });
          if (text === null) continue;
          rendered += 1;
          findings.push(...scanText(`${signal}.${to}.${String(listed)}`, text));
        }
      }
    }
    let all: CandidatePairSnapshot = {
      ...withScore(base, 0),
      configurationVersion: CFG_OTHER,
      listed: false,
    };
    all = { ...all, screenerVersion: 'screener-2', normalizationVersion: 'norm-2' };
    for (const signal of NINE_SIGNALS) {
      const to: SignalOutcome =
        entry.signalOutcomes[signal] === 'Conflict' ? 'Missing' : 'Conflict';
      all = { ...all, ...withOutcome(all, signal, to) };
    }
    const allText = evidenceChangedNotice(entry, all) ?? '';
    findings.push(...scanText('all', allText));
    expect(rendered).toBe(9 * 7 * 2 - 9);
    expect(findings, formatFindings(findings)).toEqual([]);
  });

  it('the scanner still rejects unsuitable notice wording (positive controls)', () => {
    for (const bad of [
      'Evidence changed since this disposition: the pair is a confirmed duplicate.',
      'This pair is no longer listed because it is the same patient.',
      'Evidence changed: probability 74.8 \u2192 70.0.',
      'Evidence changed: this screening was validated.',
    ]) {
      expect(scanText('control', bad).length, bad).toBeGreaterThan(0);
    }
  });
});
