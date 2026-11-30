// Task 20.1: export column allowlists, the pinned generated-identifier exception list, and the
// strict identifier validators. The expected lists are written out independently of the code.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SIGNAL_IDS } from '../../../src/core/config/index.ts';
import {
  EXPORT_COLUMNS,
  EXPORT_TYPES,
  GENERATED_IDENTIFIER_KINDS,
  GENERATED_IDENTIFIER_VALIDATORS,
  isRowIdentifier,
  type ExportType,
} from '../../../src/core/exports/index.ts';
import { BATCH_1, CFG_VERSION, RUN_A, recId } from '../../support/candidate.ts';
import { decId } from '../../support/decision.ts';
import { comId, valId } from '../../support/storage.ts';

const NINE = [
  'caseReference',
  'ageGroup',
  'sex',
  'suspectProducts',
  'eventTerms',
  'onsetDate',
  'otherDates',
  'reporterContext',
  'narrative',
] as const;

const EXPECTED_COLUMNS: Record<ExportType, string[]> = {
  'validation-report': [
    'record_id',
    'case_reference',
    'rule_id',
    'severity',
    'field',
    'message',
    'source',
    'reference_date',
    'generated_at',
    'severity_configuration',
  ],
  'candidate-list': [
    'pair_key',
    'lower_record_id',
    'higher_record_id',
    'case_reference_a',
    'case_reference_b',
    'batch_id_a',
    'batch_id_b',
    'pair_relationship',
    'similarity_band',
    'similarity_score',
    'pre_penalty_score',
    'evidence_coverage',
    'reporting_threshold',
    'limited_information',
    'conflict_retention',
    ...NINE.map((s) => `outcome_${s}`),
    ...NINE.map((s) => `contribution_${s}`),
    'current_disposition',
    'screening_run_id',
    'configuration_version',
    'generated_at',
  ],
  'decision-history': [
    'decision_entry_id',
    'pair_key',
    'record_id_a',
    'record_id_b',
    'case_reference_a',
    'case_reference_b',
    'disposition',
    'reviewer_identity',
    'rationale',
    'recorded_at',
    'screening_run_id',
    'similarity_band',
    'similarity_score',
    'configuration_version',
  ],
  'reviewer-comments': [
    'comment_id',
    'record_id',
    'case_reference',
    'reviewer_name',
    'role_label',
    'recorded_at',
    'comment',
    'label',
  ],
};

// The approved exception list (scientific-lead decision, task 20.1). Changing it needs lead review.
const APPROVED_IDENTIFIER_COLUMNS = [
  'candidate-list.batch_id_a:batch-id',
  'candidate-list.batch_id_b:batch-id',
  'candidate-list.configuration_version:configuration-version',
  'candidate-list.higher_record_id:record-id',
  'candidate-list.lower_record_id:record-id',
  'candidate-list.pair_key:pair-key',
  'candidate-list.screening_run_id:screening-run-id',
  'decision-history.configuration_version:configuration-version',
  'decision-history.decision_entry_id:decision-entry-id',
  'decision-history.pair_key:pair-key',
  'decision-history.record_id_a:record-id',
  'decision-history.record_id_b:record-id',
  'decision-history.screening_run_id:screening-run-id',
  'reviewer-comments.comment_id:comment-id',
  'reviewer-comments.record_id:record-id',
  'validation-report.record_id:record-id',
];

const NUMERIC_COLUMNS: Record<ExportType, string[]> = {
  'validation-report': [],
  'candidate-list': [
    'similarity_score',
    'pre_penalty_score',
    'evidence_coverage',
    'reporting_threshold',
    ...NINE.map((s) => `contribution_${s}`),
  ],
  'decision-history': ['similarity_score'],
  'reviewer-comments': [],
};

describe('export column allowlists', () => {
  it('lists exactly the documented columns of every export, in a fixed order', () => {
    for (const type of EXPORT_TYPES) {
      expect(EXPORT_COLUMNS[type].map((c) => c.name)).toEqual(EXPECTED_COLUMNS[type]);
    }
  });

  it('declares the Numeric and Text type of every column in code', () => {
    for (const type of EXPORT_TYPES) {
      const numeric = EXPORT_COLUMNS[type]
        .filter((c) => c.handling.kind === 'numeric')
        .map((c) => c.name);
      expect(numeric).toEqual(NUMERIC_COLUMNS[type]);
    }
  });

  it('uses the nine authoritative signals in their documented order', () => {
    expect(SIGNAL_IDS).toEqual(NINE);
    expect(SIGNAL_IDS).toHaveLength(9);
    const names = EXPORT_COLUMNS['candidate-list'].map((c) => c.name);
    expect(names.filter((n) => n.startsWith('outcome_'))).toEqual(NINE.map((s) => `outcome_${s}`));
    expect(names.filter((n) => n.startsWith('contribution_'))).toEqual(
      NINE.map((s) => `contribution_${s}`),
    );
  });

  it('has no column for narratives, file names, or other Source_Data', () => {
    const forbidden =
      /narrative|file_?name|dose|product|suspect|event|patient|age_|weight|reporter/i;
    for (const type of EXPORT_TYPES) {
      for (const column of EXPORT_COLUMNS[type]) {
        // The nine outcome_/contribution_ columns carry only an outcome code or a number.
        if (/^(outcome|contribution)_/.test(column.name)) continue;
        expect(column.name).not.toMatch(forbidden);
      }
    }
  });
});

describe('generated-identifier exception list', () => {
  it('is pinned to the approved columns and no other', () => {
    const found = EXPORT_TYPES.flatMap((type) =>
      EXPORT_COLUMNS[type].flatMap((c) =>
        c.handling.kind === 'generated-id' ? [`${type}.${c.name}:${c.handling.id}`] : [],
      ),
    ).sort();
    expect(found).toEqual([...APPROVED_IDENTIFIER_COLUMNS].sort());
  });

  it('gives every column exactly one of three handlings, and screens all other text', () => {
    const screenedNames = new Set<string>();
    for (const type of EXPORT_TYPES) {
      for (const column of EXPORT_COLUMNS[type]) {
        expect(['numeric', 'screened', 'generated-id']).toContain(column.handling.kind);
        if (column.handling.kind === 'screened') screenedNames.add(column.name);
      }
    }
    // Free text, timestamps, dates, enumerations, and labels are screened, never exempt.
    for (const name of [
      'case_reference',
      'case_reference_a',
      'case_reference_b',
      'rule_id',
      'severity',
      'field',
      'message',
      'source',
      'reference_date',
      'generated_at',
      'recorded_at',
      'severity_configuration',
      'reviewer_identity',
      'reviewer_name',
      'role_label',
      'rationale',
      'comment',
      'label',
      'disposition',
      'similarity_band',
      'pair_relationship',
      'limited_information',
      'conflict_retention',
      'current_disposition',
      ...NINE.map((s) => `outcome_${s}`),
    ]) {
      expect(screenedNames, name).toContain(name);
    }
  });

  it('allows only the fixed alternate label Batch unknown, and only for Batch_IDs', () => {
    const withAlternate = EXPORT_TYPES.flatMap((type) =>
      EXPORT_COLUMNS[type].flatMap((c) =>
        c.handling.kind === 'generated-id' && c.handling.alternateScreenedText !== undefined
          ? [`${type}.${c.name}=${c.handling.alternateScreenedText}`]
          : [],
      ),
    );
    expect(withAlternate.sort()).toEqual([
      'candidate-list.batch_id_a=Batch unknown',
      'candidate-list.batch_id_b=Batch unknown',
    ]);
  });

  it('names the nine approved identifier kinds and one validator for each', () => {
    expect([...GENERATED_IDENTIFIER_KINDS]).toEqual([
      'record-id',
      'batch-id',
      'screening-run-id',
      'validation-run-id',
      'decision-entry-id',
      'comment-id',
      'pair-key',
      'configuration-version',
      'severity-configuration-id',
    ]);
    expect(Object.keys(GENERATED_IDENTIFIER_VALIDATORS).sort()).toEqual(
      [...GENERATED_IDENTIFIER_KINDS].sort(),
    );
  });
});

const VALID: Record<(typeof GENERATED_IDENTIFIER_KINDS)[number], string> = {
  'record-id': recId(1),
  'batch-id': BATCH_1,
  'screening-run-id': RUN_A,
  'validation-run-id': valId(1),
  'decision-entry-id': decId(1),
  'comment-id': comId(1),
  'pair-key': `${recId(1)}|${recId(2)}`,
  'configuration-version': CFG_VERSION,
  'severity-configuration-id': 'sev_0123456789abcdef',
};

describe('strict identifier validators', () => {
  it('accept valid synthetic identifiers', () => {
    for (const kind of GENERATED_IDENTIFIER_KINDS) {
      expect(GENERATED_IDENTIFIER_VALIDATORS[kind](VALID[kind]), kind).toBe(true);
    }
  });

  it('reject extra prefixes, suffixes, whitespace, embedded text, case changes, and look-alikes', () => {
    for (const kind of GENERATED_IDENTIFIER_KINDS) {
      const ok = VALID[kind];
      const bad = [
        ` ${ok}`,
        `${ok} `,
        `${ok}\n`,
        `\n${ok}`,
        `${ok}\t`,
        `x${ok}`,
        `${ok}x`,
        `${ok} reviewer.demo@example.invalid`,
        `reviewer.demo@example.invalid ${ok}`,
        ok.toUpperCase(),
        ok.replace(/[0-9]/, '\uFF10'), // fullwidth digit
        ok.replace(/[a-f]/, '\u0430'), // Cyrillic a (only when the value has a hex letter)
        ok.replace(/_/, '\uFF3F'), // fullwidth low line
        '',
        ' ',
        '[REDACTED]',
      ].filter((value) => value !== ok);
      for (const value of bad) {
        expect(
          GENERATED_IDENTIFIER_VALIDATORS[kind](value),
          `${kind}: ${JSON.stringify(value)}`,
        ).toBe(false);
      }
      expect(GENERATED_IDENTIFIER_VALIDATORS[kind](undefined)).toBe(false);
      expect(GENERATED_IDENTIFIER_VALIDATORS[kind](42)).toBe(false);
    }
  });

  it('checks the identifier prefix of each kind', () => {
    expect(GENERATED_IDENTIFIER_VALIDATORS['record-id'](BATCH_1)).toBe(false);
    expect(GENERATED_IDENTIFIER_VALIDATORS['batch-id'](recId(1))).toBe(false);
    expect(GENERATED_IDENTIFIER_VALIDATORS['screening-run-id'](valId(1))).toBe(false);
    expect(GENERATED_IDENTIFIER_VALIDATORS['validation-run-id'](RUN_A)).toBe(false);
    expect(GENERATED_IDENTIFIER_VALIDATORS['decision-entry-id'](comId(1))).toBe(false);
    expect(GENERATED_IDENTIFIER_VALIDATORS['comment-id'](decId(1))).toBe(false);
    expect(GENERATED_IDENTIFIER_VALIDATORS['configuration-version']('sev_0123456789abcdef')).toBe(
      false,
    );
    expect(GENERATED_IDENTIFIER_VALIDATORS['severity-configuration-id'](CFG_VERSION)).toBe(false);
    expect(GENERATED_IDENTIFIER_VALIDATORS['configuration-version']('cfg_0123456789abcde')).toBe(
      false,
    );
  });

  it('requires a Pair_Key of two different valid Record_IDs with the lower one first', () => {
    const pair = GENERATED_IDENTIFIER_VALIDATORS['pair-key'];
    expect(pair(`${recId(1)}|${recId(2)}`)).toBe(true);
    expect(pair(`${recId(2)}|${recId(1)}`)).toBe(false);
    expect(pair(`${recId(1)}|${recId(1)}`)).toBe(false);
    expect(pair(`${recId(1)}|${recId(2)}|${recId(3)}`)).toBe(false);
    expect(pair(`${recId(1)}|`)).toBe(false);
    expect(pair(`${recId(1)}|${BATCH_1}`)).toBe(false);
    expect(pair(`${recId(1)} |${recId(2)}`)).toBe(false);
  });

  it('accepts as a refusal row label only an identifier or Pair_Key in exact format', () => {
    expect(isRowIdentifier(recId(1))).toBe(true);
    expect(isRowIdentifier(`${recId(1)}|${recId(2)}`)).toBe(true);
    expect(isRowIdentifier('reviewer.demo@example.invalid')).toBe(false);
    expect(isRowIdentifier(`${recId(1)} `)).toBe(false);
    expect(isRowIdentifier(null)).toBe(false);
  });

  it('property: any added prefix or suffix, or any changed character, is rejected', () => {
    const kindArb = fc.constantFrom(...GENERATED_IDENTIFIER_KINDS);
    fc.assert(
      fc.property(
        kindArb,
        fc.string({ minLength: 1, maxLength: 12 }),
        fc.nat(200),
        fc.constantFrom('!', ' ', 'G', 'Z', '\u0430', '\uFF10', '\n', '"', '@'),
        (kind, extra, position, replacement) => {
          const ok = VALID[kind];
          const validate = GENERATED_IDENTIFIER_VALIDATORS[kind];
          expect(validate(`${extra}${ok}`)).toBe(false);
          expect(validate(`${ok}${extra}`)).toBe(false);
          const at = position % ok.length;
          const changed = `${ok.slice(0, at)}${replacement}${ok.slice(at + 1)}`;
          expect(validate(changed)).toBe(false);
        },
      ),
      { numRuns: 300 },
    );
  });
});
