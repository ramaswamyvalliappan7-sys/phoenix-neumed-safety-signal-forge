// Forbidden-wording scan of all user-visible copy (task 1.3).
// Requirements: INT-2.10, INT-6.4, INT-6.5, INT-6.11, INT-8.6, ADS-4.10, ADS-5.13, ADS-8.6,
// ADS-12.5.
import { describe, expect, it } from 'vitest';
import { copy } from '../../src/ui/copy.ts';
import {
  FORBIDDEN_RULES,
  type ForbiddenCategory,
  collectCopyEntries,
  formatFindings,
  scanCopy,
  scanText,
} from '../support/forbidden-wording.ts';

// Deliberately incorrect copy. Every string here must be reported by the scanner.
// These strings exist only in this test and are never shown in the application.
const incorrectCopyFixtures: Record<string, { text: string; category: ForbiddenCategory }> = {
  badScoreProbability: {
    text: 'Similarity score: probability that the records match',
    category: 'score-described-as-probability',
  },
  badScoreLikelihood: {
    text: 'High band means a high likelihood of duplication',
    category: 'score-described-as-probability',
  },
  badScoreConfidence: {
    text: 'Confidence: 92',
    category: 'score-described-as-probability',
  },
  badScorePercentChance: {
    text: 'There is an 80 percent chance these are related',
    category: 'score-described-as-probability',
  },
  badScorePercentSign: {
    text: 'Score 80 means an 80% chance of a match',
    category: 'score-described-as-probability',
  },
  badClinicalValidation: {
    text: 'This screening method is clinically validated',
    category: 'validation-or-approval-claim',
  },
  badRegulatoryApproval: {
    text: 'A regulatory-approved duplicate check',
    category: 'validation-or-approval-claim',
  },
  badValidationResults: {
    text: 'See the validation results for the scoring rules',
    category: 'validation-or-approval-claim',
  },
  badCompliance: {
    text: 'Decision history compliant with audit-trail rules',
    category: 'validation-or-approval-claim',
  },
  badAnonymous: {
    text: 'Imported data is anonymous after screening',
    category: 'privacy-assurance',
  },
  badDeIdentified: {
    text: 'Screened records are de-identified',
    category: 'privacy-assurance',
  },
  badSafe: {
    text: 'Passed screening: safe to share',
    category: 'privacy-assurance',
  },
  badPrivacyGuarantee: {
    text: 'Screening guarantees privacy',
    category: 'privacy-assurance',
  },
  badSamePatient: {
    text: 'These two reports describe the same patient',
    category: 'same-patient-or-confirmed-duplicate',
  },
  badConfirmedDuplicate: {
    text: 'Confirmed duplicate',
    category: 'same-patient-or-confirmed-duplicate',
  },
  badIsADuplicate: {
    text: 'Record B is a duplicate of record A',
    category: 'same-patient-or-confirmed-duplicate',
  },
  badCausedBy: {
    text: 'The rash was caused by the product',
    category: 'causality-conclusion',
  },
  badCausality: {
    text: 'Causality: probable',
    category: 'causality-conclusion',
  },
  badDrugInduced: {
    text: 'Likely drug-induced liver injury',
    category: 'causality-conclusion',
  },
  badMeddra: {
    text: 'Event terms are compared using MedDRA coding',
    category: 'terminology-mapping-claim',
  },
  badTerminologyMapping: {
    text: 'Product names matched through terminology mapping',
    category: 'terminology-mapping-claim',
  },
  badCodedTo: {
    text: 'Event coded to a preferred term',
    category: 'terminology-mapping-claim',
  },
};

// Correct limitation statements and neutral labels that must not be rejected.
const permittedStatements: readonly string[] = [
  'Heuristic similarity score (not a probability)',
  'The score is not a probability.',
  'Not clinically validated',
  'Not regulatory-approved',
  'Synthetic demonstration data only. Not clinically validated, not regulatory-approved, and not suitable for unsupervised medical decisions. Case-level checks are not aggregate safety signal detection.',
  'Heuristic privacy screening does not guarantee privacy or anonymity',
  'Only synthetic data may be imported. Screening does not guarantee privacy.',
  'Decision history is a local demonstration record, is not tamper-proof, and is not a regulatory-compliant audit trail.',
  'Case-level duplicate screening is not aggregate safety signal detection',
  'Human screening judgment. Not a final medical assessment. No records were merged or changed.',
  'Potential duplicate',
  'Not a duplicate',
  'Insufficient information',
  'Run validation on all cases',
  'values match after normalization',
  'values differ',
  'date sequence differs from the expected order',
];

describe('copy scan: application copy', () => {
  it('finds no forbidden wording in src/ui/copy.ts', () => {
    const findings = scanCopy(copy);
    expect(findings, `Forbidden wording found:\n${formatFindings(findings)}`).toEqual([]);
  });

  it('scans every key of the copy module', () => {
    const keys = collectCopyEntries(copy).map((entry) => entry.key);
    expect(keys).toEqual(Object.keys(copy));
  });

  it('centralises the required notices and labels', () => {
    expect(copy).toMatchObject({
      noticeSyntheticDataOnly: 'Synthetic demonstration data only',
      noticeNotClinicallyValidated: 'Not clinically validated',
      noticeNotRegulatoryApproved: 'Not regulatory-approved',
      noticeNotForUnsupervisedDecisions: 'Not suitable for unsupervised medical decisions',
      noticeNotAggregateSignalDetection:
        'Case-level duplicate screening is not aggregate safety signal detection',
      noticeImportPage:
        'Only synthetic data may be imported. Screening does not guarantee privacy.',
      noticePrivacyScreeningLimit:
        'Heuristic privacy screening does not guarantee privacy or anonymity',
      noticeDecisionHistoryNotAuditTrail:
        'Decision history is a local demonstration record, is not tamper-proof, and is not a regulatory-compliant audit trail.',
      labelSourceData: 'Source data',
      labelRuleOutput: 'Rule output',
      labelAiSuggestionNotAvailable: 'AI suggestion: Not available in this version',
      labelFinalMedicalAssessmentNotAvailable:
        'Final medical assessment: Not available in this version',
      labelCaseFinalMedicalAssessmentNotAvailable:
        'Final medical assessment (human medical review): Not available in this version',
      labelHumanReviewDisposition: 'Human review disposition (duplicate screening)',
      labelHumanComment: 'Human comment',
      reviewDispositionStatement:
        'Human screening judgment. Not a final medical assessment. No records were merged or changed.',
      humanCommentStatement: 'Not a final medical assessment',
      labelHeuristicSimilarityScore: 'Heuristic similarity score (not a probability)',
    });
  });

  it('keeps the persistent synthetic-data banner text unchanged', () => {
    expect(copy.syntheticDataBanner).toBe(
      'Synthetic demonstration data only. Not clinically validated, not regulatory-approved, and not suitable for unsupervised medical decisions. Case-level checks are not aggregate safety signal detection.',
    );
  });
});

describe('copy scan: deliberately incorrect fixtures', () => {
  it.each(Object.entries(incorrectCopyFixtures))(
    'reports fixture %s with its key and category',
    (key, fixture) => {
      const findings = scanCopy({ [key]: fixture.text });
      expect(findings.length).toBeGreaterThan(0);
      expect(findings).toContainEqual(expect.objectContaining({ key, category: fixture.category }));
    },
  );

  it('covers every forbidden category with at least one fixture', () => {
    const covered = new Set(Object.values(incorrectCopyFixtures).map((f) => f.category));
    expect([...covered].sort()).toEqual(FORBIDDEN_RULES.map((rule) => rule.category).sort());
  });

  it('reports every offending key when scanning a whole copy object', () => {
    const texts = Object.fromEntries(
      Object.entries(incorrectCopyFixtures).map(([key, fixture]) => [key, fixture.text]),
    );
    const reportedKeys = new Set(scanCopy(texts).map((finding) => finding.key));
    expect([...reportedKeys].sort()).toEqual(Object.keys(texts).sort());
  });

  it('names the key, category, and matched text in the failure message', () => {
    const message = formatFindings(scanCopy({ pairBand: 'Same patient (confirmed duplicate)' }));
    expect(message).toBe(
      [
        'pairBand [same-patient-or-confirmed-duplicate]: "Same patient"',
        'pairBand [same-patient-or-confirmed-duplicate]: "confirmed duplicate"',
      ].join('\n'),
    );
  });

  it('reports dotted keys for nested copy', () => {
    const findings = scanCopy({ comparison: { notes: ['values differ', 'is a duplicate'] } });
    expect(findings).toEqual([
      {
        key: 'comparison.notes.1',
        category: 'same-patient-or-confirmed-duplicate',
        matchedText: 'is a duplicate',
      },
    ]);
  });
});

describe('copy scan: permitted limitation statements', () => {
  it.each(permittedStatements)('does not reject "%s"', (text) => {
    const findings = scanText('permitted', text);
    expect(findings, formatFindings(findings)).toEqual([]);
  });

  it('still reports a forbidden term next to a permitted statement', () => {
    expect(scanText('mixed', 'The score is not a probability but a likelihood.')).toEqual([
      { key: 'mixed', category: 'score-described-as-probability', matchedText: 'likelihood' },
    ]);
    expect(scanText('mixed', 'Not clinically validated, but regulatory-approved.')).toEqual([
      {
        key: 'mixed',
        category: 'validation-or-approval-claim',
        matchedText: 'regulatory-approved',
      },
    ]);
  });

  it('is not bypassed by typographic hyphens or extra spaces', () => {
    expect(scanText('unicode', 'Records are de\u2011identified')).toHaveLength(1);
    expect(scanText('spacing', 'the   same\npatient')).toHaveLength(1);
  });

  it('does not treat "safety" or "validation" alone as forbidden', () => {
    expect(scanText('neutral', 'Validation findings are not safety signal detection')).toEqual([]);
  });
});

describe('copy scan: input handling', () => {
  it('refuses values that are not text, so nothing is silently skipped', () => {
    expect(() => collectCopyEntries({ template: () => 'text' })).toThrow(TypeError);
    expect(() => collectCopyEntries({ count: 3 })).toThrow(/Copy entry "count"/);
  });
});
