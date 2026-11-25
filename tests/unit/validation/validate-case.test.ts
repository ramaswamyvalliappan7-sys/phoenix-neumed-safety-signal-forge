// Unit tests for validateCase: one or more tests per rule of design 4, plus edge
// cases (task 4.1; INT-3.3, INT-6.1 to INT-6.12). Every value is invented. Cases are
// built through the real screenRow, mapRow, and normalizeIntake steps.
import { beforeAll, describe, expect, it } from 'vitest';
import { REDACTED_PLACEHOLDER } from '../../../src/core/privacy/screen.ts';
import type {
  FindingDraft,
  Severity,
  StoredCase,
  ValidationConfig,
} from '../../../src/core/types.ts';
import { dayNumber, readDateRange } from '../../../src/core/validation/dates.ts';
import {
  DEFAULT_VALIDATION_CONFIG_FILE,
  createValidationConfig,
  validateCase,
} from '../../../src/core/validation/index.ts';
import {
  VALIDATION_TEXT,
  afterReferenceText,
  controlledValueText,
  earlierDateText,
} from '../../../src/core/validation/messages.ts';
import { createRecordingHasher } from '../../support/fakes.ts';
import { TEST_RECORD_ID, deepFreeze, storedCase } from '../../support/stored-case.ts';

const REF = '2026-11-02';
let cfg: ValidationConfig;

beforeAll(async () => {
  cfg = await createValidationConfig(DEFAULT_VALIDATION_CONFIG_FILE, createRecordingHasher());
});

function run(c: StoredCase, referenceDate = REF, config: ValidationConfig = cfg): FindingDraft[] {
  return validateCase(c, config, referenceDate);
}

/** Compact "RULE field Severity" summary of each Finding. */
function summary(findings: readonly FindingDraft[]): string[] {
  return findings.map((f) => `${f.ruleId} ${f.field} ${f.severity}`);
}

function only(findings: readonly FindingDraft[], ruleId: string): FindingDraft[] {
  return findings.filter((f) => f.ruleId === ruleId);
}

function withSeverities(change: Record<string, Severity>, profile?: string[]): ValidationConfig {
  return {
    ...cfg,
    severities: { ...cfg.severities, ...change },
    minimumInformationProfile: profile ?? [...cfg.minimumInformationProfile],
  };
}

describe('validateCase: complete baseline case', () => {
  it('records no Finding for the complete invented baseline case', () => {
    expect(run(storedCase())).toEqual([]);
  });

  it('labels every Finding as Rule output and attributes it to the record and row', () => {
    const findings = run(storedCase({ patient_age: '', outcome: '' }));
    expect(findings).toHaveLength(2);
    for (const f of findings) {
      expect(Object.keys(f).sort()).toEqual(
        [
          'caseReference',
          'field',
          'message',
          'recordId',
          'ruleId',
          'rowNumber',
          'severity',
          'source',
        ].sort(),
      );
      expect(f.source).toBe('Rule output');
      expect(f.recordId).toBe(TEST_RECORD_ID);
      expect(f.rowNumber).toBe(2);
      expect(f.caseReference).toBe('SYN-0001');
    }
  });
});

describe('Minimum_Information_Profile rules (MIP-*)', () => {
  const fields: [string, string][] = [
    ['patient_age', 'MIP-PATIENT-AGE'],
    ['patient_sex', 'MIP-PATIENT-SEX'],
    ['reporter_qualification', 'MIP-REPORTER-QUALIFICATION'],
    ['reporter_country', 'MIP-REPORTER-COUNTRY'],
  ];
  for (const [field, ruleId] of fields) {
    it(`${ruleId}: a blank ${field} records an Error with the profile message`, () => {
      for (const blank of ['', '   ', '\t']) {
        const findings = run(storedCase({ [field]: blank }));
        expect(findings).toEqual([
          {
            recordId: TEST_RECORD_ID,
            rowNumber: 2,
            caseReference: 'SYN-0001',
            ruleId,
            severity: 'Error',
            field,
            message: VALIDATION_TEXT.mipBlank,
            source: 'Rule output',
          },
        ]);
      }
    });
  }

  it('uses the severity set in the Severity_Configuration', () => {
    const config = withSeverities({ 'MIP-PATIENT-SEX': 'Information' });
    expect(summary(run(storedCase({ patient_sex: '' }), REF, config))).toEqual([
      'MIP-PATIENT-SEX patient_sex Information',
    ]);
  });

  it('checks only the fields listed in the configured profile', () => {
    const config = withSeverities({}, ['patient_sex']);
    expect(run(storedCase({ patient_age: '' }), REF, config)).toEqual([]);
    expect(summary(run(storedCase({ patient_sex: '' }), REF, config))).toEqual([
      'MIP-PATIENT-SEX patient_sex Error',
    ]);
  });

  it('records UNKNOWN-STATED and no blank-field Finding for an Explicit_Unknown_Value', () => {
    expect(
      summary(run(storedCase({ patient_age: 'Unknown', patient_sex: ' NOT KNOWN ' }))),
    ).toEqual(['UNKNOWN-STATED patient_age Information', 'UNKNOWN-STATED patient_sex Information']);
  });

  it('records nothing for a redacted profile field; the redaction is recorded at import', () => {
    const c = storedCase({ reporter_qualification: 'Mrs Example' });
    expect(c.source.reporter.qualification.text).toBe(REDACTED_PLACEHOLDER);
    expect(run(c)).toEqual([]);
  });

  it('message states a demonstration completeness check and no regulatory obligation', () => {
    expect(VALIDATION_TEXT.mipBlank).toContain('demonstration completeness check only');
    expect(VALIDATION_TEXT.mipBlank).not.toMatch(/mandatory|required by|obligat|regulation\b/i);
  });
});

describe('optional blank-field rules (BLANK-*)', () => {
  const cases: [Record<string, string>, string[]][] = [
    [{ suspect_1_dose: '' }, ['BLANK-DOSE suspect_1_dose Warning']],
    [{ event_1_onset_date: '' }, ['BLANK-ONSET event_1_onset_date Warning']],
    [{ outcome: '' }, ['BLANK-OUTCOME outcome Warning']],
    [{ narrative: ' ' }, ['BLANK-NARRATIVE narrative Warning']],
    [{ concomitant_1_name: '' }, ['BLANK-CONCOMITANT concomitant_1_name Information']],
    [{ lab_1_test: '' }, ['BLANK-LAB lab_1_test Information']],
    [{ lab_1_result: '' }, ['BLANK-LAB lab_1_result Information']],
    [{ lab_1_unit: '' }, ['BLANK-LAB lab_1_unit Information']],
    [{ lab_1_date: '' }, ['BLANK-LAB lab_1_date Information']],
  ];
  for (const [overrides, expected] of cases) {
    it(`${expected[0]}`, () => {
      const findings = run(storedCase(overrides));
      expect(summary(findings)).toEqual(expected);
      expect(findings[0]?.message).toBe(VALIDATION_TEXT.optionalBlank);
    });
  }

  it('records one BLANK-LAB Finding per blank laboratory field', () => {
    const findings = run(
      storedCase({ lab_1_test: '', lab_1_result: '', lab_1_unit: '', lab_1_date: '' }),
    );
    expect(summary(findings)).toEqual([
      'BLANK-LAB lab_1_test Information',
      'BLANK-LAB lab_1_result Information',
      'BLANK-LAB lab_1_unit Information',
      'BLANK-LAB lab_1_date Information',
    ]);
  });

  it('checks every item of a numbered group, including a blank item 2 before item 3', () => {
    const findings = run(
      storedCase({
        concomitant_3_name: 'Corvamib',
        suspect_2_name: 'Nolaxitan',
        suspect_2_dose: '',
      }),
    );
    expect(summary(findings)).toEqual([
      'BLANK-DOSE suspect_2_dose Warning',
      'BLANK-CONCOMITANT concomitant_2_name Information',
    ]);
  });

  it('uses the configured severity', () => {
    const config = withSeverities({ 'BLANK-NARRATIVE': 'Information', 'BLANK-LAB': 'Warning' });
    expect(summary(run(storedCase({ narrative: '', lab_1_unit: '' }), REF, config))).toEqual([
      'BLANK-LAB lab_1_unit Warning',
      'BLANK-NARRATIVE narrative Information',
    ]);
  });

  it('records no Finding for blank fields that no rule of design 4 covers', () => {
    const findings = run(
      storedCase({
        receipt_date: '',
        report_type: '',
        seriousness: '',
        patient_age_unit: '',
        patient_weight_kg: '',
        suspect_1_name: '',
        suspect_1_dose_unit: '',
        suspect_1_route: '',
        suspect_1_start_date: '',
        suspect_1_stop_date: '',
        event_1_term: '',
      }),
    );
    expect(findings).toEqual([]);
  });

  it('records UNKNOWN-STATED, not a blank-field Finding, for an optional field stated as unknown', () => {
    expect(
      summary(
        run(
          storedCase({
            suspect_1_dose: 'not reported',
            outcome: 'Unknown',
            lab_1_date: 'not known',
          }),
        ),
      ),
    ).toEqual([
      'UNKNOWN-STATED suspect_1_dose Information',
      'UNKNOWN-STATED lab_1_date Information',
      'UNKNOWN-STATED outcome Information',
    ]);
  });
});

describe('UNKNOWN-STATED', () => {
  it('applies to any field, keeps the stated wording in the source, and reads nothing else', () => {
    const c = storedCase({ event_1_onset_date: '  Not Known ', reporter_country: 'UNKNOWN' });
    expect(c.source.events[0]?.onsetDate.text).toBe('  Not Known ');
    const findings = run(c);
    expect(summary(findings)).toEqual([
      'UNKNOWN-STATED reporter_country Information',
      'UNKNOWN-STATED event_1_onset_date Information',
    ]);
    expect(findings.every((f) => f.message === VALIDATION_TEXT.unknownStated)).toBe(true);
  });

  it('is not triggered by similar wording that is not an Explicit_Unknown_Value', () => {
    expect(summary(run(storedCase({ outcome: 'unknown outcome' })))).toEqual([
      'CV-OUTCOME outcome Error',
    ]);
  });
});

describe('DATE-PARTIAL', () => {
  it('records Information for a year-only or year-and-month date', () => {
    expect(summary(run(storedCase({ receipt_date: '2026-03', lab_1_date: '2026' })))).toEqual([
      'DATE-PARTIAL receipt_date Information',
      'DATE-PARTIAL lab_1_date Information',
    ]);
  });

  it('uses the partial-date message', () => {
    expect(run(storedCase({ receipt_date: '2026' }))[0]?.message).toBe(VALIDATION_TEXT.datePartial);
  });
});

describe('DATE-FORMAT', () => {
  const unreadable = [
    '2026-02-30',
    '2025-02-29',
    '1900-02-29',
    '2026-04-31',
    '2026-13',
    '2026-00',
    '0000',
    '2026-2-3',
    '04/03/2026',
    '2026/03/04',
    '20260304',
    'yesterday',
    '2026-03-04T10:00',
  ];
  for (const text of unreadable) {
    it(`records an Error for "${text}"`, () => {
      const findings = run(storedCase({ lab_1_date: text }));
      expect(summary(findings)).toEqual(['DATE-FORMAT lab_1_date Error']);
      expect(findings[0]?.message).toBe(VALIDATION_TEXT.dateFormat);
    });
  }

  it('accepts real leap days and padded dates', () => {
    expect(run(storedCase({ lab_1_date: '2024-02-29', receipt_date: ' 2026-03-04 ' }))).toEqual([]);
    expect(only(run(storedCase({ lab_1_date: '2000-02-29' })), 'DATE-FORMAT')).toEqual([]);
  });

  it('applies to every date field and takes part in no date-sequence rule', () => {
    const findings = run(
      storedCase({
        receipt_date: '2026-02-30',
        suspect_1_start_date: 'later',
        suspect_1_stop_date: '2026-02-30',
        event_1_onset_date: '31-12-2025',
      }),
    );
    expect(summary(findings)).toEqual([
      'DATE-FORMAT receipt_date Error',
      'DATE-FORMAT suspect_1_start_date Error',
      'DATE-FORMAT suspect_1_stop_date Error',
      'DATE-FORMAT event_1_onset_date Error',
    ]);
  });

  it('keeps the source text unchanged', () => {
    const c = storedCase({ lab_1_date: '2026-02-30' });
    run(c);
    expect(c.source.labs[0]?.date.text).toBe('2026-02-30');
  });
});

describe('DATE-SEQ-ONSET-BEFORE-START', () => {
  it('records a Warning with neutral wording when onset is earlier than the start date', () => {
    const findings = run(storedCase({ event_1_onset_date: '2026-02-19' }));
    expect(summary(findings)).toEqual(['DATE-SEQ-ONSET-BEFORE-START event_1_onset_date Warning']);
    expect(findings[0]?.message).toBe(
      'Date sequence differs from the expected order: event 1 onset date (2026-02-19) is earlier than suspect product 1 start date (2026-02-20). This describes the stated dates only.',
    );
  });

  it('records nothing when onset and start fall on the same day', () => {
    expect(run(storedCase({ event_1_onset_date: '2026-02-20' }))).toEqual([]);
  });

  it('compares every event with every suspect product', () => {
    const findings = run(
      storedCase({
        suspect_2_name: 'Nolaxitan',
        suspect_2_dose: '5',
        suspect_2_start_date: '2026-02-23',
        event_2_term: 'Headache',
        event_2_onset_date: '2026-02-24',
      }),
    );
    expect(summary(findings)).toEqual(['DATE-SEQ-ONSET-BEFORE-START event_1_onset_date Warning']);
    expect(findings[0]?.message).toContain('suspect product 2 start date (2026-02-23)');
  });

  it('records a partial-date Finding only when the order differs for every possible day', () => {
    // 2026-02 may be any day from 1 to 28 February 2026, so it may be on or after 20 February.
    expect(
      only(run(storedCase({ event_1_onset_date: '2026-02' })), 'DATE-SEQ-ONSET-BEFORE-START'),
    ).toEqual([]);
    // Every day of January 2026 is earlier than 20 February 2026.
    const findings = only(
      run(storedCase({ event_1_onset_date: '2026-01' })),
      'DATE-SEQ-ONSET-BEFORE-START',
    );
    expect(findings[0]?.message).toBe(
      earlierDateText(
        'event 1 onset date',
        '2026-01',
        'suspect product 1 start date',
        '2026-02-20',
        true,
      ),
    );
    // Start stated as 2026: the latest possible onset 2025-12-31 is earlier than 2026-01-01.
    expect(
      summary(
        only(
          run(storedCase({ suspect_1_start_date: '2026', event_1_onset_date: '2025-12-31' })),
          'DATE-SEQ-ONSET-BEFORE-START',
        ),
      ),
    ).toEqual(['DATE-SEQ-ONSET-BEFORE-START event_1_onset_date Warning']);
    expect(
      only(
        run(storedCase({ suspect_1_start_date: '2026', event_1_onset_date: '2026-01-01' })),
        'DATE-SEQ-ONSET-BEFORE-START',
      ),
    ).toEqual([]);
  });
});

describe('DATE-SEQ-STOP-BEFORE-START', () => {
  it('records a Warning when the stop date is earlier than the start date of the same product', () => {
    const findings = run(storedCase({ suspect_1_stop_date: '2026-02-19' }));
    expect(summary(findings)).toEqual(['DATE-SEQ-STOP-BEFORE-START suspect_1_stop_date Warning']);
    expect(findings[0]?.message).toBe(
      'Date sequence differs from the expected order: suspect product 1 stop date (2026-02-19) is earlier than suspect product 1 start date (2026-02-20). This describes the stated dates only.',
    );
  });

  it('records nothing for the same day, or for a partial stop date that may be later', () => {
    expect(run(storedCase({ suspect_1_stop_date: '2026-02-20' }))).toEqual([]);
    expect(
      only(run(storedCase({ suspect_1_stop_date: '2026-02' })), 'DATE-SEQ-STOP-BEFORE-START'),
    ).toEqual([]);
  });

  it('does not compare the stop date of one product with the start date of another', () => {
    const findings = run(
      storedCase({
        suspect_2_name: 'Nolaxitan',
        suspect_2_dose: '5',
        suspect_2_start_date: '2026-03-01',
      }),
    );
    expect(only(findings, 'DATE-SEQ-STOP-BEFORE-START')).toEqual([]);
  });

  it('computes day order correctly for years 1 to 99 (no Date object year mapping)', () => {
    const findings = run(
      storedCase({
        receipt_date: '0050-03-04',
        suspect_1_start_date: '0050-01-02',
        suspect_1_stop_date: '0050-01-01',
        event_1_onset_date: '0050-01-03',
        lab_1_date: '0050-01-03',
      }),
    );
    expect(summary(findings)).toEqual(['DATE-SEQ-STOP-BEFORE-START suspect_1_stop_date Warning']);
  });
});

describe('DATE-SEQ-AFTER-REFERENCE', () => {
  it('records a Warning for a case date later than the Reference_Date', () => {
    const findings = run(storedCase({ lab_1_date: '2026-11-03' }));
    expect(summary(findings)).toEqual(['DATE-SEQ-AFTER-REFERENCE lab_1_date Warning']);
    expect(findings[0]?.message).toBe(
      afterReferenceText('laboratory result 1 date', '2026-11-03', REF, false),
    );
    expect(findings[0]?.message).toBe(
      'Date sequence differs from the expected order: laboratory result 1 date (2026-11-03) is later than the reference date of this validation run (2026-11-02). This describes the stated dates only.',
    );
  });

  it('records nothing for a date on the Reference_Date', () => {
    expect(run(storedCase({ lab_1_date: REF }))).toEqual([]);
  });

  it('records a partial date only when every possible day is later', () => {
    expect(only(run(storedCase({ lab_1_date: '2026-11' })), 'DATE-SEQ-AFTER-REFERENCE')).toEqual(
      [],
    );
    expect(only(run(storedCase({ lab_1_date: '2026' })), 'DATE-SEQ-AFTER-REFERENCE')).toEqual([]);
    expect(
      summary(only(run(storedCase({ lab_1_date: '2026-12' })), 'DATE-SEQ-AFTER-REFERENCE')),
    ).toEqual(['DATE-SEQ-AFTER-REFERENCE lab_1_date Warning']);
    expect(
      summary(only(run(storedCase({ lab_1_date: '2027' })), 'DATE-SEQ-AFTER-REFERENCE')),
    ).toEqual(['DATE-SEQ-AFTER-REFERENCE lab_1_date Warning']);
  });

  it('applies to every date field and depends on the stated Reference_Date', () => {
    const c = storedCase();
    expect(summary(run(c, '2026-02-21'))).toEqual([
      'DATE-SEQ-AFTER-REFERENCE receipt_date Warning',
      'DATE-SEQ-AFTER-REFERENCE suspect_1_stop_date Warning',
      'DATE-SEQ-AFTER-REFERENCE event_1_onset_date Warning',
      'DATE-SEQ-AFTER-REFERENCE lab_1_date Warning',
    ]);
    expect(run(c, '2026-03-04')).toEqual([]);
  });

  it('accepts a leap-day Reference_Date', () => {
    expect(summary(run(storedCase({ lab_1_date: '2024-03-01' }), '2024-02-29'))).toContain(
      'DATE-SEQ-AFTER-REFERENCE lab_1_date Warning',
    );
  });
});

describe('DATE-SEQ-RECEIPT-BEFORE-ONSET', () => {
  it('records Information when the receipt date is earlier than an event onset date', () => {
    const findings = run(storedCase({ receipt_date: '2026-02-21' }));
    expect(summary(findings)).toEqual(['DATE-SEQ-RECEIPT-BEFORE-ONSET receipt_date Information']);
    expect(findings[0]?.message).toBe(
      'Date sequence differs from the expected order: receipt date (2026-02-21) is earlier than event 1 onset date (2026-02-22). This describes the stated dates only.',
    );
  });

  it('records nothing for the same day or a partial receipt date that may be later', () => {
    expect(run(storedCase({ receipt_date: '2026-02-22' }))).toEqual([]);
    expect(
      only(run(storedCase({ receipt_date: '2026-02' })), 'DATE-SEQ-RECEIPT-BEFORE-ONSET'),
    ).toEqual([]);
  });
});

describe('date sequence with unreadable, blank, unknown, or redacted dates', () => {
  it('records no date-sequence Finding when one of the two dates cannot be compared', () => {
    for (const value of ['', 'unknown', '2026-02-30']) {
      const findings = run(
        storedCase({ suspect_1_start_date: '2026-02-23', event_1_onset_date: value }),
      );
      expect(findings.filter((f) => f.ruleId.startsWith('DATE-SEQ-'))).toEqual([]);
    }
  });
});

describe('controlled-value rules (CV-*)', () => {
  const fields: [string, string, string[]][] = [
    ['report_type', 'CV-REPORT-TYPE', ['spontaneous', 'study', 'literature', 'other']],
    ['seriousness', 'CV-SERIOUSNESS', ['serious', 'non-serious']],
    ['patient_age_unit', 'CV-PATIENT-AGE-UNIT', ['years', 'months', 'weeks', 'days']],
    ['patient_sex', 'CV-PATIENT-SEX', ['female', 'male']],
    [
      'reporter_qualification',
      'CV-REPORTER-QUALIFICATION',
      ['physician', 'pharmacist', 'other health professional', 'consumer'],
    ],
    ['reporter_country', 'CV-REPORTER-COUNTRY', ['XA', 'XB', 'XC', 'XD', 'ZZ']],
    [
      'outcome',
      'CV-OUTCOME',
      ['recovered', 'recovering', 'not recovered', 'recovered with sequelae', 'fatal'],
    ],
  ];
  for (const [field, ruleId, listed] of fields) {
    it(`${ruleId}: records an Error for a value outside the list, without repeating the value`, () => {
      const findings = run(storedCase({ [field]: 'zq-invented' }));
      expect(summary(findings)).toEqual([`${ruleId} ${field} Error`]);
      expect(findings[0]?.message).toBe(controlledValueText(listed));
      expect(findings[0]?.message).not.toContain('zq-invented');
    });

    it(`${ruleId}: accepts every listed value in any letter case with surrounding spaces`, () => {
      for (const value of listed) {
        expect(run(storedCase({ [field]: ` ${value.toUpperCase()} ` }))).toEqual([]);
        expect(run(storedCase({ [field]: value.toLowerCase() }))).toEqual([]);
      }
    });
  }

  it('does not accept look-alike or near values', () => {
    for (const value of ['femal', 'non serious', 'yearss', 'z z', 'f\u0435male']) {
      expect(run(storedCase({ patient_sex: value })).map((f) => f.ruleId)).toEqual([
        'CV-PATIENT-SEX',
      ]);
    }
  });

  it('does not check a redacted, blank, or unknown controlled value', () => {
    expect(run(storedCase({ report_type: 'Seen Elsewhere Today' }))).toEqual([]);
    expect(run(storedCase({ report_type: '' }))).toEqual([]);
    expect(summary(run(storedCase({ report_type: 'not reported' })))).toEqual([
      'UNKNOWN-STATED report_type Information',
    ]);
  });
});

describe('fields without a format rule in design 4', () => {
  it('records no validateCase Finding for an unreadable age or weight (age is covered at import by NORMALIZATION-FAILED)', () => {
    const c = storedCase({ patient_age: 'thirty', patient_weight_kg: 'sixty' });
    expect(run(c)).toEqual([]);
    expect(c.source.patient.age.text).toBe('thirty');
  });
});

describe('privacy of Findings', () => {
  it('shows no Case_Reference when it was redacted or blank', () => {
    const redacted = run(storedCase({ case_reference: 'Mrs Example', outcome: '' }));
    expect(redacted[0]?.caseReference).toBeNull();
    const blank = run(storedCase({ case_reference: '', outcome: '' }));
    expect(blank[0]?.caseReference).toBeNull();
    expect(summary(blank)).toEqual(['BLANK-OUTCOME outcome Warning']);
  });

  it('never repeats free-text or controlled values in messages', () => {
    const findings = run(
      storedCase({
        outcome: 'zq-outcome-text',
        report_type: 'zq-report-text',
        lab_1_date: 'zq-date-text',
      }),
    );
    expect(findings).toHaveLength(3);
    expect(JSON.stringify(findings)).not.toMatch(/zq-/);
  });
});

describe('determinism, purity, and inputs', () => {
  it('returns identical Findings on repeated calls and leaves a frozen case unchanged', () => {
    const c = storedCase({
      outcome: '',
      receipt_date: '2026-02',
      lab_1_date: '2026-02-30',
      patient_sex: 'x',
    });
    const before = structuredClone(c);
    deepFreeze(c);
    const first = run(c);
    expect(run(c)).toEqual(first);
    expect(run(structuredClone(before))).toEqual(first);
    expect(c).toEqual(before);
  });

  it('does not read normalized values', () => {
    const c = storedCase({ outcome: 'zq-invented' });
    const changed: StoredCase = {
      ...c,
      normalizations: [
        { field: 'outcome', sourceText: 'zq-invented', normalized: 'recovered', method: 'x' },
      ],
    };
    expect(run(changed)).toEqual(run(c));
  });

  it('follows the configured severity for every rule', () => {
    const allInformation = Object.fromEntries(
      Object.keys(cfg.severities).map((id) => [id, 'Information' as const]),
    );
    const config = withSeverities(allInformation);
    const findings = run(
      storedCase({ patient_age: '', lab_1_date: '2026-02-30', outcome: 'x' }),
      REF,
      config,
    );
    expect(findings.length).toBe(3);
    expect(findings.every((f) => f.severity === 'Information')).toBe(true);
  });

  it('refuses a Reference_Date that is not a real YYYY-MM-DD date, without repeating it', () => {
    for (const bad of [
      '2026-02-30',
      '2026-11',
      '2026',
      '',
      ' 2026-11-02',
      '02/11/2026',
      '0000-01-01',
    ]) {
      expect(() => run(storedCase(), bad)).toThrow(
        'validateCase requires a Reference_Date written as YYYY-MM-DD that is a real calendar date.',
      );
    }
  });

  it('refuses a Severity_Configuration without a valid severity for a rule it applies', () => {
    const { 'BLANK-OUTCOME': _removed, ...rest } = cfg.severities;
    void _removed;
    const config = { ...cfg, severities: rest };
    expect(() => run(storedCase({ outcome: '' }), REF, config)).toThrow(
      'The Severity_Configuration has no Error, Warning, or Information severity for rule BLANK-OUTCOME.',
    );
    const wrong = withSeverities({ 'BLANK-OUTCOME': 'Critical' as Severity });
    expect(() => run(storedCase({ outcome: '' }), REF, wrong)).toThrow(TypeError);
  });

  it('refuses a Minimum_Information_Profile field without a MIP rule', () => {
    expect(() => run(storedCase(), REF, withSeverities({}, ['narrative']))).toThrow(
      'The Minimum_Information_Profile may contain only patient_age, patient_sex, reporter_qualification, reporter_country.',
    );
  });
});

describe('date helpers', () => {
  it('counts days from 1970-01-01 in the proleptic Gregorian calendar', () => {
    expect(dayNumber(1970, 1, 1)).toBe(0);
    expect(dayNumber(2000, 3, 1)).toBe(11017);
    expect(dayNumber(1969, 12, 31)).toBe(-1);
    expect(dayNumber(1, 1, 1)).toBe(-719162);
    expect(dayNumber(2024, 3, 1) - dayNumber(2024, 2, 28)).toBe(2);
    expect(dayNumber(2025, 3, 1) - dayNumber(2025, 2, 28)).toBe(1);
  });

  it('gives the earliest and latest possible day of partial dates', () => {
    expect(readDateRange('2024-02')).toEqual({
      text: '2024-02',
      precision: 'month',
      earliest: dayNumber(2024, 2, 1),
      latest: dayNumber(2024, 2, 29),
    });
    expect(readDateRange('2023-02')?.latest).toBe(dayNumber(2023, 2, 28));
    expect(readDateRange('2026')?.latest).toBe(dayNumber(2026, 12, 31));
    expect(readDateRange('2026-02-30')).toBeNull();
  });
});
