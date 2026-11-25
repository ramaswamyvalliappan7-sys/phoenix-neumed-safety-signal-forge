// Plain-language messages of the validation Findings (task 4.1; design 4;
// INT-6.4, INT-6.5, INT-6.11, INT-7.1).
//
// These texts are user-visible but live in src/core, because src/core may not
// import src/ui/copy.ts. tests/unit/validation/messages-scan.test.ts runs the
// forbidden-wording scanner over every text this module can produce.
//
// Privacy. No message contains a field value from the case, except the dates
// shown in date-sequence messages. Those dates are shown only after they have
// been read as YYYY, YYYY-MM, or YYYY-MM-DD, so they consist of digits and
// hyphens only. Redacted values are never read. The Case_Reference is never part
// of a message.
//
// Wording. No message cites a regulation, calls a field mandatory, or states a
// clinical conclusion, causality, or that data is right or wrong. Date-sequence
// messages use the neutral wording "Date sequence differs from the expected
// order" (INT-6.11).

export const VALIDATION_TEXT = Object.freeze({
  mipBlank:
    'This field is blank. It is part of the Minimum_Information_Profile, which is a demonstration completeness check only. The check does not decide whether a case is acceptable for any regulatory purpose.',
  optionalBlank:
    'This field is blank. The blank value is recorded so that a reviewer can see the gap. It is not a judgment about the case.',
  unknownStated:
    'This field states that the information is unknown or not reported. It is recorded as a stated value, not as a blank field.',
  datePartial:
    'This date is partial: it states only the year, or only the year and month. Date-order checks consider every possible day of the stated period.',
  dateFormat:
    'This value could not be read as a date. Dates must be written as YYYY, YYYY-MM, or YYYY-MM-DD and must be a real calendar date, for example 2024-02-29 but not 2025-02-29. The source value is kept unchanged.',
} as const);

/** A value outside the invented controlled-value list of its field (INT-6.12). */
export function controlledValueText(listedValues: readonly string[]): string {
  return `This value is not in the invented demonstration list for this field. Listed values: ${listedValues.join(', ')}. Values are compared ignoring letter case and surrounding spaces. The source value is kept unchanged.`;
}

const PARTIAL_NOTE =
  ' At least one of the dates is partial; the order differs for every possible day of the stated period.';
const NEUTRAL_NOTE = ' This describes the stated dates only.';

/** One date earlier than another (design 4, neutral wording). */
export function earlierDateText(
  earlierLabel: string,
  earlierDate: string,
  laterLabel: string,
  laterDate: string,
  partial: boolean,
): string {
  return `Date sequence differs from the expected order: ${earlierLabel} (${earlierDate}) is earlier than ${laterLabel} (${laterDate}).${partial ? PARTIAL_NOTE : ''}${NEUTRAL_NOTE}`;
}

/** A case date later than the Reference_Date of the validation run (INT-6.10). */
export function afterReferenceText(
  label: string,
  date: string,
  referenceDate: string,
  partial: boolean,
): string {
  return `Date sequence differs from the expected order: ${label} (${date}) is later than the reference date of this validation run (${referenceDate}).${partial ? ' The date is partial; it is later for every possible day of the stated period.' : ''}${NEUTRAL_NOTE}`;
}
