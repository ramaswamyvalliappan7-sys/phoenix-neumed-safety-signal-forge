// Unit tests for mapRow, screenAndMapRow, and SourceValue (task 3.2; design 3).
// Requirements: INT-2.1, INT-2.2, INT-2.3, INT-3.2, INT-3.4, INT-3.5, INT-3.6 (and
// INT-1.4, INT-2.7 for messages). Every value is invented.
import { describe, expect, it } from 'vitest';
import { MAP_ROW_PROBLEM_TEXT } from '../../../src/core/intake/findings.ts';
import {
  EXPLICIT_UNKNOWN_VALUES,
  mapRow,
  screenAndMapRow,
} from '../../../src/core/intake/map-row.ts';
import { REDACTED_PLACEHOLDER, screenRow } from '../../../src/core/privacy/screen.ts';
import type { CaseDraft, MapRowResult, SourceValue } from '../../../src/core/types.ts';
import { SYNTHETIC_ROW } from '../../support/case-file.ts';

function draftOf(result: MapRowResult): CaseDraft {
  if (result.kind !== 'case') throw new Error(`Expected a case, got ${result.kind}.`);
  return result.draft;
}

function mapValues(values: Record<string, string>, rowNumber = 2): MapRowResult {
  return mapRow(screenRow(values), rowNumber);
}

const plain = (text: string): SourceValue => ({
  text,
  blank: false,
  explicitUnknown: false,
  redacted: false,
});

describe('mapRow: Source_Data mapping', () => {
  it('maps every documented field of a row exactly as screened', () => {
    const draft = draftOf(mapValues({ ...SYNTHETIC_ROW }, 7));
    expect(draft).toEqual({
      caseReference: plain('SYN-0001'),
      rowNumber: 7,
      source: {
        receiptDate: plain('2026-03-04'),
        reportType: plain('spontaneous'),
        seriousness: plain('non-serious'),
        patient: {
          age: plain('34'),
          ageUnit: plain('years'),
          sex: plain('female'),
          weightKg: plain('61'),
        },
        reporter: { qualification: plain('physician'), country: plain('ZZ') },
        suspects: [
          {
            name: plain('Zentravir'),
            dose: plain('20'),
            doseUnit: plain('mg'),
            route: plain('oral'),
            startDate: plain('2026-02-20'),
            stopDate: plain('2026-02-28'),
          },
        ],
        events: [{ term: plain('Rash generalised'), onsetDate: plain('2026-02-22') }],
        concomitants: [{ name: plain('Corvamib') }],
        labs: [
          {
            test: plain('ALT'),
            result: plain('40'),
            unit: plain('U/L'),
            date: plain('2026-02-25'),
          },
        ],
        outcome: plain('recovered'),
        narrative: plain(SYNTHETIC_ROW.narrative ?? ''),
      },
    });
  });

  it('keeps original wording, letter case, and spaces; nothing is normalized here', () => {
    const draft = draftOf(
      mapValues({
        ...SYNTHETIC_ROW,
        report_type: ' Spontaneous ',
        patient_age: ' 034 ',
        receipt_date: '2026-03',
        outcome: 'RECOVERED WITH SEQUELAE',
      }),
    );
    expect(draft.source.reportType.text).toBe(' Spontaneous ');
    expect(draft.source.patient.age.text).toBe(' 034 ');
    expect(draft.source.receiptDate.text).toBe('2026-03');
    expect(draft.source.outcome.text).toBe('RECOVERED WITH SEQUELAE');
    expect(draft).not.toHaveProperty('normalizations');
    expect(draft).not.toHaveProperty('recordId');
    expect(draft).not.toHaveProperty('batchId');
    expect(draft).not.toHaveProperty('importedAt');
  });

  it('does not change the screened input and is deterministic', () => {
    const screened = screenRow({ ...SYNTHETIC_ROW });
    const before = structuredClone(screened);
    const first = mapRow(screened, 2);
    expect(mapRow(screened, 2)).toEqual(first);
    expect(screened).toEqual(before);
  });

  it('screenAndMapRow screens the parsed row first and gives the same result as mapRow(screenRow())', () => {
    const values = { ...SYNTHETIC_ROW, narrative: 'Seen at the clinic by Reviewer Alpha' };
    expect(screenAndMapRow({ rowNumber: 4, values })).toEqual(mapRow(screenRow(values), 4));
  });
});

describe('mapRow: numbered column groups', () => {
  const group2And3 = {
    suspect_2_name: 'Nolaxitan',
    suspect_2_dose: '10',
    suspect_2_dose_unit: 'mg',
    suspect_2_route: 'oral',
    suspect_2_start_date: '2026-02-21',
    suspect_2_stop_date: '',
    suspect_3_name: 'Corvamib',
    suspect_3_dose: '',
    suspect_3_dose_unit: '',
    suspect_3_route: '',
    suspect_3_start_date: '',
    suspect_3_stop_date: '',
    event_2_term: 'Pruritus',
    event_2_onset_date: '2026-02',
    event_3_term: 'Headache',
    event_3_onset_date: '2026',
    concomitant_2_name: 'Zelvorin',
    concomitant_3_name: 'Tamivex',
    lab_2_test: 'AST',
    lab_2_result: '38',
    lab_2_unit: 'U/L',
    lab_2_date: '2026-02-26',
    lab_3_test: 'Bilirubin',
    lab_3_result: '12',
    lab_3_unit: 'umol/L',
    lab_3_date: '2026-02-27',
  };

  it('maps up to three items of each group, in column-group order', () => {
    const draft = draftOf(mapValues({ ...SYNTHETIC_ROW, ...group2And3 }));
    expect(draft.source.suspects.map((s) => s.name.text)).toEqual([
      'Zentravir',
      'Nolaxitan',
      'Corvamib',
    ]);
    expect(draft.source.suspects[1]?.doseUnit.text).toBe('mg');
    expect(draft.source.suspects[1]?.stopDate.blank).toBe(true);
    expect(draft.source.events.map((e) => [e.term.text, e.onsetDate.text])).toEqual([
      ['Rash generalised', '2026-02-22'],
      ['Pruritus', '2026-02'],
      ['Headache', '2026'],
    ]);
    expect(draft.source.concomitants.map((c) => c.name.text)).toEqual([
      'Corvamib',
      'Zelvorin',
      'Tamivex',
    ]);
    expect(
      draft.source.labs.map((l) => [l.test.text, l.result.text, l.unit.text, l.date.text]),
    ).toEqual([
      ['ALT', '40', 'U/L', '2026-02-25'],
      ['AST', '38', 'U/L', '2026-02-26'],
      ['Bilirubin', '12', 'umol/L', '2026-02-27'],
    ]);
  });

  it('includes only item 1 when the optional group columns are absent', () => {
    const draft = draftOf(mapValues({ ...SYNTHETIC_ROW }));
    expect(draft.source.suspects).toHaveLength(1);
    expect(draft.source.events).toHaveLength(1);
    expect(draft.source.concomitants).toHaveLength(1);
    expect(draft.source.labs).toHaveLength(1);
  });

  it('includes only item 1 when the optional group columns are present but all blank', () => {
    const blanks = Object.fromEntries(Object.keys(group2And3).map((k) => [k, '']));
    const draft = draftOf(mapValues({ ...SYNTHETIC_ROW, ...blanks }));
    expect(draft.source.suspects).toHaveLength(1);
    expect(draft.source.events).toHaveLength(1);
    expect(draft.source.concomitants).toHaveLength(1);
    expect(draft.source.labs).toHaveLength(1);
  });

  it('keeps a blank item 2 when item 3 has content, so item N stays column group N', () => {
    const draft = draftOf(
      mapValues({ ...SYNTHETIC_ROW, concomitant_2_name: '', concomitant_3_name: 'Tamivex' }),
    );
    expect(draft.source.concomitants.map((c) => c.name)).toEqual([
      plain('Corvamib'),
      { text: '', blank: true, explicitUnknown: false, redacted: false },
      plain('Tamivex'),
    ]);
  });

  it('treats an absent optional column of an included item as blank', () => {
    const draft = draftOf(mapValues({ ...SYNTHETIC_ROW, suspect_2_name: 'Nolaxitan' }));
    expect(draft.source.suspects).toHaveLength(2);
    const second = draft.source.suspects[1];
    expect(second?.name).toEqual(plain('Nolaxitan'));
    expect(second?.dose).toEqual({
      text: '',
      blank: true,
      explicitUnknown: false,
      redacted: false,
    });
  });

  it('counts an explicit unknown or a redacted value as content of an item', () => {
    const unknown = draftOf(mapValues({ ...SYNTHETIC_ROW, event_2_term: 'Not known' }));
    expect(unknown.source.events).toHaveLength(2);
    const redacted = draftOf(mapValues({ ...SYNTHETIC_ROW, event_2_term: 'Mrs Example' }));
    expect(redacted.source.events[1]?.term.redacted).toBe(true);
  });
});

describe('SourceValue: blank versus explicit unknown', () => {
  const mapNarrative = (text: string) =>
    draftOf(mapValues({ ...SYNTHETIC_ROW, narrative: text })).source.narrative;

  it('the Explicit_Unknown_Values are exactly the three documented phrases', () => {
    expect([...EXPLICIT_UNKNOWN_VALUES]).toEqual(['unknown', 'not reported', 'not known']);
  });

  it('marks an empty value as blank, not unknown', () => {
    expect(mapNarrative('')).toEqual({
      text: '',
      blank: true,
      explicitUnknown: false,
      redacted: false,
    });
  });

  it('marks a value of only spaces as blank and keeps its text', () => {
    expect(mapNarrative('   ')).toEqual({
      text: '   ',
      blank: true,
      explicitUnknown: false,
      redacted: false,
    });
  });

  it.each([
    'unknown',
    'Unknown',
    'UNKNOWN',
    ' not reported ',
    'Not Reported',
    'not known',
    'NOT KNOWN',
  ])('marks %j as an Explicit_Unknown_Value and keeps the original wording', (text) => {
    expect(mapNarrative(text)).toEqual({
      text,
      blank: false,
      explicitUnknown: true,
      redacted: false,
    });
  });

  it.each(['unk', 'n/a', 'none', 'not  known', 'unknown.', 'unknown date'])(
    'does not read %j as an Explicit_Unknown_Value',
    (text) => {
      const value = mapNarrative(text);
      expect(value.explicitUnknown).toBe(false);
      expect(value.blank).toBe(false);
      expect(value.text).toBe(text);
    },
  );

  it('does not read look-alike letters as an Explicit_Unknown_Value', () => {
    // U+212A KELVIN SIGN lower-cases to "k".
    expect(mapNarrative('UN\u212aNOWN').explicitUnknown).toBe(false);
  });
});

describe('mapRow: privacy screening comes first', () => {
  const EMAIL = 'demo.person@example.invalid';

  it('rejects a row with a strong match and returns no value of it', () => {
    const result = mapValues({ ...SYNTHETIC_ROW, narrative: `contact ${EMAIL}` }, 5);
    expect(result).toEqual({
      kind: 'privacy-rejected',
      rowNumber: 5,
      matches: [{ field: 'narrative', category: 'email-like', strength: 'strong' }],
    });
    const serialised = JSON.stringify(result);
    expect(serialised).not.toContain(EMAIL);
    expect(serialised).not.toContain('SYN-0001');
    expect(serialised).not.toContain('Zentravir');
  });

  it('rejects the row when the strong match is in the Case_Reference', () => {
    const result = mapValues({ ...SYNTHETIC_ROW, case_reference: 'DOB: 1900-01-01' });
    expect(result.kind).toBe('privacy-rejected');
    expect(JSON.stringify(result)).not.toContain('1900-01-01');
  });

  it('redacts only the value with a weak-only match and keeps the rest of the case', () => {
    const draft = draftOf(
      mapValues({ ...SYNTHETIC_ROW, narrative: 'Seen at the clinic by Reviewer Alpha' }),
    );
    expect(draft.source.narrative).toEqual({
      text: REDACTED_PLACEHOLDER,
      blank: false,
      explicitUnknown: false,
      redacted: true,
    });
    expect(draft.source.suspects[0]?.name).toEqual(plain('Zentravir'));
    expect(JSON.stringify(draft)).not.toContain('Reviewer Alpha');
  });

  it('a redacted Case_Reference is stored only as the placeholder', () => {
    const draft = draftOf(mapValues({ ...SYNTHETIC_ROW, case_reference: 'Mrs Example' }));
    expect(draft.caseReference.text).toBe(REDACTED_PLACEHOLDER);
    expect(draft.caseReference.redacted).toBe(true);
    expect(JSON.stringify(draft)).not.toContain('Example');
  });

  it('refuses a hand-built accepted result that holds an unscreened value, without echoing it', () => {
    const screened = screenRow({ ...SYNTHETIC_ROW });
    const forged = {
      ...screened,
      values: { ...screened.values, narrative: { value: EMAIL, redacted: false, matches: [] } },
    };
    let message = '';
    expect(() => {
      try {
        mapRow(forged, 2);
      } catch (error) {
        message = (error as Error).message;
        throw error;
      }
    }).toThrow(TypeError);
    expect(message).not.toContain(EMAIL);
    expect(message).not.toContain('example');
  });

  it('refuses an "accepted" result that carries a strong match', () => {
    const rejected = screenRow({ ...SYNTHETIC_ROW, narrative: EMAIL });
    expect(() => mapRow({ ...rejected, status: 'accepted' }, 2)).toThrow(TypeError);
  });

  it('refuses a redacted value whose text is not the placeholder', () => {
    const screened = screenRow({ ...SYNTHETIC_ROW });
    const forged = {
      ...screened,
      values: {
        ...screened.values,
        narrative: {
          value: 'Mrs Example',
          redacted: true,
          matches: [
            {
              field: 'narrative',
              category: 'personal-name-like' as const,
              strength: 'weak' as const,
            },
          ],
        },
      },
    };
    expect(() => mapRow(forged, 2)).toThrow(TypeError);
  });

  it('refuses input that is not a screening result', () => {
    expect(() => mapRow({ ...SYNTHETIC_ROW } as never, 2)).toThrow(TypeError);
    expect(() => mapRow(null as never, 2)).toThrow(TypeError);
  });

  it('refuses a row number that is not a positive whole number', () => {
    const screened = screenRow({ ...SYNTHETIC_ROW });
    for (const bad of [0, -1, 1.5, Number.NaN]) {
      expect(() => mapRow(screened, bad)).toThrow(TypeError);
    }
  });
});

describe('mapRow: row errors', () => {
  it('reports a column outside the documented set without naming it', () => {
    const result = mapValues({ ...SYNTHETIC_ROW, suspect_4_name: 'Zentravir' }, 9);
    expect(result).toEqual({
      kind: 'row-error',
      error: { rowNumber: 9, reason: MAP_ROW_PROBLEM_TEXT['unrecognised-column'] },
    });
  });

  it('reports a missing required column without naming it', () => {
    const values: Record<string, string> = { ...SYNTHETIC_ROW };
    delete values.lab_1_unit;
    const result = mapValues(values, 3);
    expect(result).toEqual({
      kind: 'row-error',
      error: { rowNumber: 3, reason: MAP_ROW_PROBLEM_TEXT['missing-column'] },
    });
    expect(JSON.stringify(result)).not.toContain('lab_1_unit');
  });
});
