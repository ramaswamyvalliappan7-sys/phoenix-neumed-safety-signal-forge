// Property-based test for validateCase (task 4.1; design 4, Property 46). Every
// generated value is synthetic: invented vocabularies, invented identifier-like
// strings, and arbitrary Unicode text. The expected Findings are computed by an
// oracle written independently of the implementation (its own date reading with
// the Date object's full-year setter, and the design 3 lists written out here).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Severity, SourceValue, StoredCase, ValidationConfig } from '../../src/core/types.ts';
import { ALL_RULE_IDS, MIP_FIELDS, validateCase } from '../../src/core/validation/index.ts';
import { VALIDATION_TEXT } from '../../src/core/validation/messages.ts';
import { deepFreeze } from '../support/stored-case.ts';

const NUM_RUNS = 300;
const UNKNOWN_PHRASES = ['unknown', 'not reported', 'not known'];
const PLANTED = [
  'demo.person@example.invalid',
  'Mrs Example',
  'Seen by Reviewer Alpha',
  'zq-planted-text',
];

// Design 3 controlled-value lists (invented demonstration lists), written out independently.
const LISTS: Record<string, string[]> = {
  report_type: ['spontaneous', 'study', 'literature', 'other'],
  seriousness: ['serious', 'non-serious'],
  patient_age_unit: ['years', 'months', 'weeks', 'days'],
  patient_sex: ['female', 'male'],
  reporter_qualification: ['physician', 'pharmacist', 'other health professional', 'consumer'],
  reporter_country: ['xa', 'xb', 'xc', 'xd', 'zz'],
  outcome: ['recovered', 'recovering', 'not recovered', 'recovered with sequelae', 'fatal'],
};

// ---------- oracle ----------

interface OracleDate {
  text: string;
  partial: boolean;
  earliest: number;
  latest: number;
}

function utcDay(year: number, month: number, day: number): number | null {
  const d = new Date(0);
  d.setUTCFullYear(year, month - 1, day);
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    return null;
  }
  return Math.round(d.getTime() / 86_400_000);
}

function oracleDate(text: string): OracleDate | null {
  const t = text.trim();
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(t);
  if (m === null || Number(m[1]) === 0) return null;
  const year = Number(m[1]);
  if (m[2] === undefined) {
    return { text: t, partial: true, earliest: utcDay(year, 1, 1)!, latest: utcDay(year, 12, 31)! };
  }
  const month = Number(m[2]);
  const first = utcDay(year, month, 1);
  if (first === null) return null;
  if (m[3] === undefined) {
    let last = 31;
    while (utcDay(year, month, last) === null) last -= 1;
    return { text: t, partial: true, earliest: first, latest: utcDay(year, month, last)! };
  }
  const exact = utcDay(year, month, Number(m[3]));
  return exact === null ? null : { text: t, partial: false, earliest: exact, latest: exact };
}

type Field = { name: string; value: SourceValue; kind: 'text' | 'date' | 'cv'; blankRule?: string };

function oracleFields(c: StoredCase): Field[] {
  const s = c.source;
  const f = (name: string, value: SourceValue, kind: Field['kind'], blankRule?: string): Field =>
    blankRule === undefined ? { name, value, kind } : { name, value, kind, blankRule };
  return [
    f('case_reference', c.caseReference, 'text'),
    f('receipt_date', s.receiptDate, 'date'),
    f('report_type', s.reportType, 'cv'),
    f('seriousness', s.seriousness, 'cv'),
    f('patient_age', s.patient.age, 'text'),
    f('patient_age_unit', s.patient.ageUnit, 'cv'),
    f('patient_sex', s.patient.sex, 'cv'),
    f('patient_weight_kg', s.patient.weightKg, 'text'),
    f('reporter_qualification', s.reporter.qualification, 'cv'),
    f('reporter_country', s.reporter.country, 'cv'),
    ...s.suspects.flatMap((x, i) => [
      f(`suspect_${i + 1}_name`, x.name, 'text'),
      f(`suspect_${i + 1}_dose`, x.dose, 'text', 'BLANK-DOSE'),
      f(`suspect_${i + 1}_dose_unit`, x.doseUnit, 'text'),
      f(`suspect_${i + 1}_route`, x.route, 'text'),
      f(`suspect_${i + 1}_start_date`, x.startDate, 'date'),
      f(`suspect_${i + 1}_stop_date`, x.stopDate, 'date'),
    ]),
    ...s.events.flatMap((x, i) => [
      f(`event_${i + 1}_term`, x.term, 'text'),
      f(`event_${i + 1}_onset_date`, x.onsetDate, 'date', 'BLANK-ONSET'),
    ]),
    ...s.concomitants.map((x, i) =>
      f(`concomitant_${i + 1}_name`, x.name, 'text', 'BLANK-CONCOMITANT'),
    ),
    ...s.labs.flatMap((x, i) => [
      f(`lab_${i + 1}_test`, x.test, 'text', 'BLANK-LAB'),
      f(`lab_${i + 1}_result`, x.result, 'text', 'BLANK-LAB'),
      f(`lab_${i + 1}_unit`, x.unit, 'text', 'BLANK-LAB'),
      f(`lab_${i + 1}_date`, x.date, 'date', 'BLANK-LAB'),
    ]),
    f('outcome', s.outcome, 'cv', 'BLANK-OUTCOME'),
    f('narrative', s.narrative, 'text', 'BLANK-NARRATIVE'),
  ];
}

/** Expected Findings as "RULE|field|Severity" entries, sorted. */
function oracle(c: StoredCase, cfg: ValidationConfig, referenceDate: string): string[] {
  const out: string[] = [];
  const add = (rule: string, field: string) => out.push(`${rule}|${field}|${cfg.severities[rule]}`);
  const reference = oracleDate(referenceDate)!;
  const dates = new Map<string, OracleDate>();
  for (const { name, value, kind, blankRule } of oracleFields(c)) {
    if (value.redacted) continue;
    if (value.blank) {
      if (cfg.minimumInformationProfile.includes(name)) {
        add(`MIP-${name.toUpperCase().replaceAll('_', '-')}`, name);
      } else if (blankRule !== undefined) add(blankRule, name);
      continue;
    }
    if (value.explicitUnknown) {
      add('UNKNOWN-STATED', name);
      continue;
    }
    if (kind === 'date') {
      const d = oracleDate(value.text);
      if (d === null) {
        add('DATE-FORMAT', name);
        continue;
      }
      if (d.partial) add('DATE-PARTIAL', name);
      if (d.earliest > reference.latest) add('DATE-SEQ-AFTER-REFERENCE', name);
      dates.set(name, d);
    }
    if (kind === 'cv' && !(LISTS[name] ?? []).includes(value.text.trim().toLowerCase())) {
      add(`CV-${name.toUpperCase().replaceAll('_', '-')}`, name);
    }
  }
  const before = (a: string, b: string) => {
    const x = dates.get(a);
    const y = dates.get(b);
    return x !== undefined && y !== undefined && x.latest < y.earliest;
  };
  const suspects = c.source.suspects.length;
  const events = c.source.events.length;
  for (let s = 1; s <= suspects; s += 1) {
    if (before(`suspect_${s}_stop_date`, `suspect_${s}_start_date`)) {
      add('DATE-SEQ-STOP-BEFORE-START', `suspect_${s}_stop_date`);
    }
  }
  for (let e = 1; e <= events; e += 1) {
    for (let s = 1; s <= suspects; s += 1) {
      if (before(`event_${e}_onset_date`, `suspect_${s}_start_date`)) {
        add('DATE-SEQ-ONSET-BEFORE-START', `event_${e}_onset_date`);
      }
    }
    if (before('receipt_date', `event_${e}_onset_date`)) {
      add('DATE-SEQ-RECEIPT-BEFORE-ONSET', 'receipt_date');
    }
  }
  return out.sort();
}

// ---------- generators ----------

const sv = (text: string, flags: Partial<SourceValue> = {}): SourceValue => ({
  text,
  blank: false,
  explicitUnknown: false,
  redacted: false,
  ...flags,
});

const randomCase = (word: string) =>
  fc
    .array(fc.boolean(), { minLength: word.length, maxLength: word.length })
    .map((flags) => [...word].map((ch, i) => (flags[i] ? ch.toUpperCase() : ch)).join(''));
const padded = (inner: fc.Arbitrary<string>) =>
  fc
    .tuple(fc.constantFrom('', ' ', '  ', '\t'), inner, fc.constantFrom('', ' ', '\u00a0'))
    .map(([a, b, c]) => a + b + c);

const blankValue = fc.constantFrom('', ' ', '\t', '   ').map((t) => sv(t, { blank: true }));
const unknownValue = fc
  .constantFrom(...UNKNOWN_PHRASES)
  .chain((p) => padded(randomCase(p)))
  .map((t) => sv(t, { explicitUnknown: true }));
const redactedValue = fc.constant(sv('[REDACTED]', { redacted: true }));
const isPlainValue = (t: string) =>
  t.trim() !== '' && !UNKNOWN_PHRASES.includes(t.trim().toLowerCase());

const special = (value: fc.Arbitrary<SourceValue>) =>
  fc.oneof(
    { weight: 1, arbitrary: blankValue },
    { weight: 1, arbitrary: unknownValue },
    { weight: 1, arbitrary: redactedValue },
    { weight: 5, arbitrary: value },
  );

const pad2 = (n: number) => String(n).padStart(2, '0');
const DAY_MS = 86_400_000;
const START_1990 = Date.UTC(1990, 0, 1);
const fullDate = fc
  .integer({ min: 0, max: 365 * 45 })
  .map((offset) => new Date(START_1990 + offset * DAY_MS).toISOString().slice(0, 10));
const dateText = fc.oneof(
  { weight: 6, arbitrary: fullDate },
  { weight: 2, arbitrary: fc.integer({ min: 1990, max: 2035 }).map(String) },
  {
    weight: 2,
    arbitrary: fc
      .tuple(fc.integer({ min: 1990, max: 2035 }), fc.integer({ min: 1, max: 12 }))
      .map(([y, m]) => `${y}-${pad2(m)}`),
  },
  {
    weight: 2,
    arbitrary: fc.constantFrom(
      '2026-02-30',
      '2025-02-29',
      '2024-02-29',
      '1900-02-29',
      '2000-02-29',
      '2026-13',
      '2026-00',
      '0000',
      '0050-01-01',
      '04/03/2026',
      '2026-2-3',
      'yesterday',
    ),
  },
  { weight: 1, arbitrary: fc.string({ maxLength: 10 }) },
  { weight: 1, arbitrary: padded(fullDate) },
);
const dateValue = special(dateText.filter(isPlainValue).map((t) => sv(t)));

const controlled = (field: string) =>
  special(
    fc
      .oneof(
        fc.constantFrom(...(LISTS[field] ?? [])).chain((v) => padded(randomCase(v))),
        fc.constantFrom('zq-invented', 'femal', 'non serious', 'x', ...PLANTED),
        fc.string({ maxLength: 8 }),
      )
      .filter(isPlainValue)
      .map((t) => sv(t)),
  );

const freeText = special(
  fc
    .oneof(fc.constantFrom(...PLANTED), fc.string({ unit: 'grapheme', maxLength: 16 }))
    .filter(isPlainValue)
    .map((t) => sv(t)),
);

const items = <T>(item: fc.Arbitrary<T>) => fc.array(item, { minLength: 1, maxLength: 3 });

const caseArb: fc.Arbitrary<StoredCase> = fc
  .record({
    caseReference: special(
      fc.constantFrom('SYN-0001', 'SYN-0124-B', 'DEMO-2026-0007').map((t) => sv(t)),
    ),
    receiptDate: dateValue,
    reportType: controlled('report_type'),
    seriousness: controlled('seriousness'),
    age: freeText,
    ageUnit: controlled('patient_age_unit'),
    sex: controlled('patient_sex'),
    weightKg: freeText,
    qualification: controlled('reporter_qualification'),
    country: controlled('reporter_country'),
    suspects: items(
      fc.record({
        name: freeText,
        dose: freeText,
        doseUnit: freeText,
        route: freeText,
        startDate: dateValue,
        stopDate: dateValue,
      }),
    ),
    events: items(fc.record({ term: freeText, onsetDate: dateValue })),
    concomitants: items(fc.record({ name: freeText })),
    labs: items(fc.record({ test: freeText, result: freeText, unit: freeText, date: dateValue })),
    outcome: controlled('outcome'),
    narrative: freeText,
    rowNumber: fc.integer({ min: 2, max: 501 }),
  })
  .map((r) => ({
    recordId: 'rec_00000000-0000-4000-8000-000000000001',
    caseReference: r.caseReference,
    batchId: 'bat_00000000-0000-4000-8000-000000000002',
    rowNumber: r.rowNumber,
    source: {
      receiptDate: r.receiptDate,
      reportType: r.reportType,
      seriousness: r.seriousness,
      patient: { age: r.age, ageUnit: r.ageUnit, sex: r.sex, weightKg: r.weightKg },
      reporter: { qualification: r.qualification, country: r.country },
      suspects: r.suspects,
      events: r.events,
      concomitants: r.concomitants,
      labs: r.labs,
      outcome: r.outcome,
      narrative: r.narrative,
    },
    normalizations: [],
  }));

const severityArb = fc.constantFrom<Severity>('Error', 'Warning', 'Information');
const configArb: fc.Arbitrary<ValidationConfig> = fc
  .tuple(
    fc.array(severityArb, { minLength: ALL_RULE_IDS.length, maxLength: ALL_RULE_IDS.length }),
    fc.subarray([...MIP_FIELDS]),
  )
  .map(([severities, profile]) => ({
    severityConfigurationId: 'sev_0000000000000000',
    severities: Object.fromEntries(ALL_RULE_IDS.map((id, i) => [id, severities[i] ?? 'Error'])),
    minimumInformationProfile: profile,
  }));

const referenceArb = fullDate;

// ---------- message checks ----------

const FIXED_MESSAGES = new Set<string>(Object.values(VALIDATION_TEXT));
const ISO = String.raw`\d{4}(?:-\d{2}(?:-\d{2})?)?`;
const LABEL = String.raw`(?:receipt date|suspect product [1-3] (?:start|stop) date|event [1-3] onset date|laboratory result [1-3] date)`;
const DATE_MESSAGE = new RegExp(
  String.raw`^Date sequence differs from the expected order: ${LABEL} \(${ISO}\) is (?:earlier than ${LABEL} \(${ISO}\)|later than the reference date of this validation run \(\d{4}-\d{2}-\d{2}\))\.(?: The date is partial; it is later for every possible day of the stated period\.| At least one of the dates is partial; the order differs for every possible day of the stated period\.)? This describes the stated dates only\.$`,
);
const CV_MESSAGE =
  /^This value is not in the invented demonstration list for this field\. Listed values: [a-zA-Z ,-]+\. Values are compared ignoring letter case and surrounding spaces\. The source value is kept unchanged\.$/;

function isPermittedMessage(message: string): boolean {
  return FIXED_MESSAGES.has(message) || DATE_MESSAGE.test(message) || CV_MESSAGE.test(message);
}

describe('validateCase properties', () => {
  // Feature: advanced-duplicate-screening, Property 46: Validation is deterministic and follows the configuration
  // Validates: Requirements INT-3.3, INT-6.2, INT-6.6, INT-6.7, INT-6.8, INT-6.9, INT-6.10, INT-6.12
  it('Property 46: Validation is deterministic and follows the configuration', () => {
    fc.assert(
      fc.property(caseArb, configArb, referenceArb, (c, cfg, referenceDate) => {
        const before = structuredClone(c);
        deepFreeze(c);
        const findings = validateCase(c, cfg, referenceDate);

        // Deterministic: identical Findings on a repeated call and on an equal copy.
        expect(validateCase(c, cfg, referenceDate)).toEqual(findings);
        expect(validateCase(structuredClone(before), cfg, referenceDate)).toEqual(findings);
        // The case is not changed.
        expect(c).toEqual(before);

        // Follows the configuration: exactly the oracle's Findings with the configured severities.
        const actual = findings.map((f) => `${f.ruleId}|${f.field}|${f.severity}`).sort();
        expect(actual).toEqual(oracle(c, cfg, referenceDate));

        // Attribution and privacy of every Finding.
        const shownReference =
          c.caseReference.redacted || c.caseReference.blank ? null : c.caseReference.text;
        for (const f of findings) {
          expect(f.source).toBe('Rule output');
          expect(f.recordId).toBe(c.recordId);
          expect(f.rowNumber).toBe(c.rowNumber);
          expect(f.caseReference).toBe(shownReference);
          expect(isPermittedMessage(f.message), f.message).toBe(true);
          for (const planted of PLANTED) expect(f.message).not.toContain(planted);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
