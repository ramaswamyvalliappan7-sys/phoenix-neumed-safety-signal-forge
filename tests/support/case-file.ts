// Builders for minimal synthetic Case_Files used by the intake tests (task 3.1).
// Every value is invented. None describes a real person, product, or report.
import { requiredHeaders } from '../../src/core/intake/columns.ts';

export const REQUIRED_HEADERS: readonly string[] = requiredHeaders();

/** One invented value per required column. */
export const SYNTHETIC_ROW: Readonly<Record<string, string>> = Object.freeze({
  case_reference: 'SYN-0001',
  receipt_date: '2026-03-04',
  report_type: 'spontaneous',
  seriousness: 'non-serious',
  patient_age: '34',
  patient_age_unit: 'years',
  patient_sex: 'female',
  patient_weight_kg: '61',
  reporter_qualification: 'physician',
  reporter_country: 'ZZ',
  suspect_1_name: 'Zentravir',
  suspect_1_dose: '20',
  suspect_1_dose_unit: 'mg',
  suspect_1_route: 'oral',
  suspect_1_start_date: '2026-02-20',
  suspect_1_stop_date: '2026-02-28',
  event_1_term: 'Rash generalised',
  event_1_onset_date: '2026-02-22',
  concomitant_1_name: 'Corvamib',
  lab_1_test: 'ALT',
  lab_1_result: '40',
  lab_1_unit: 'U/L',
  lab_1_date: '2026-02-25',
  outcome: 'recovered',
  narrative: 'Patient developed a generalised rash 2 days after starting Zentravir.',
});

/** RFC 4180 quoting: always quoted, each quotation mark written twice. */
export function quote(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

/** Joins records with the given line break; values are written as given. */
export function csvText(records: readonly (readonly string[])[], lineBreak = '\r\n'): string {
  return records.map((fields) => fields.join(',')).join(lineBreak) + lineBreak;
}

/** A header plus rows whose values follow the header order, all quoted. */
export function caseFileText(
  header: readonly string[],
  rows: readonly Readonly<Record<string, string>>[],
  lineBreak = '\r\n',
): string {
  return csvText(
    [header, ...rows.map((row) => header.map((name) => quote(row[name] ?? '')))],
    lineBreak,
  );
}

export function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/** Concatenates byte arrays, for example to insert an invalid UTF-8 sequence. */
export function concatBytes(...parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function withReference(caseReference: string): Record<string, string> {
  return { ...SYNTHETIC_ROW, case_reference: caseReference };
}
