// validateCase: deterministic validation of one stored synthetic case (task 4.1;
// design 4; INT-3.3, INT-6.1 to INT-6.12).
//
// Pure: the result depends only on the case, the Severity_Configuration
// (ValidationConfig), and the Reference_Date. The invented controlled-value lists
// are read from the bundled, checked configuration file. The case is read and
// never changed; normalized values are not read, so Rule_Output is computed from
// Source_Data alone and is returned separately from it.
//
// What the rules do and do not do. The rules record completeness, format,
// controlled-value, and date-order observations as Findings labelled "Rule output".
// They make no judgment about causality, expectedness, seriousness, reportability,
// or whether two records describe one patient, and they do no terminology coding.
//
// How each value is treated, in this order:
// 1. Redacted ("[REDACTED]") values are not read by any rule. The redaction itself
//    is recorded at import as PRIVACY-WEAK-REDACTED.
// 2. Blank values produce the blank-field rule of the field, if it has one
//    (MIP-* for Minimum_Information_Profile fields, BLANK-* for the optional fields
//    of INT-6.7). No other rule reads a blank value.
// 3. Explicit_Unknown_Values produce UNKNOWN-STATED and no blank-field Finding
//    (INT-6.8). No other rule reads them.
// 4. Other values: dates are read (DATE-FORMAT, DATE-PARTIAL, DATE-SEQ-*);
//    controlled-value fields are compared with their list (CV-*).
//
// Partial dates are compared over their earliest and latest possible days. A
// date-sequence Finding is recorded only when the order differs for every possible
// day (design 4).

import { findingCaseReference } from '../intake/findings.ts';
import type {
  FindingDraft,
  IsoDate,
  Severity,
  SourceValue,
  StoredCase,
  ValidationConfig,
} from '../types.ts';
import {
  CONTROLLED_FIELDS,
  DEFAULT_VALIDATION_CONFIG_FILE,
  MIP_FIELDS,
  RULE_IDS,
  SEVERITIES,
  controlledValueRuleId,
  mipRuleId,
  type ControlledField,
  type MipField,
} from './config.ts';
import { isEarlierForEveryDay, readDateRange, type DateRange } from './dates.ts';
import {
  VALIDATION_TEXT,
  afterReferenceText,
  controlledValueText,
  earlierDateText,
} from './messages.ts';

type Kind = 'text' | 'date' | 'controlled';

interface FieldEntry {
  field: string;
  value: SourceValue;
  kind: Kind;
  /** Blank-field rule of an optional field (INT-6.7), or null. */
  blankRule: string | null;
  /** Label used in date-sequence messages, for date fields. */
  label?: string;
}

const REFERENCE_DATE_PROBLEM =
  'validateCase requires a Reference_Date written as YYYY-MM-DD that is a real calendar date.';

function entry(field: string, value: SourceValue, kind: Kind, blankRule: string | null = null) {
  return { field, value, kind, blankRule };
}

function dateEntry(field: string, value: SourceValue, label: string, blankRule: string | null) {
  return { field, value, kind: 'date' as const, blankRule, label };
}

/** Every Source_Data field of the case, in documented column order. */
function fieldEntries(c: StoredCase): FieldEntry[] {
  const s = c.source;
  return [
    entry('case_reference', c.caseReference, 'text'),
    dateEntry('receipt_date', s.receiptDate, 'receipt date', null),
    entry('report_type', s.reportType, 'controlled'),
    entry('seriousness', s.seriousness, 'controlled'),
    entry('patient_age', s.patient.age, 'text'),
    entry('patient_age_unit', s.patient.ageUnit, 'controlled'),
    entry('patient_sex', s.patient.sex, 'controlled'),
    entry('patient_weight_kg', s.patient.weightKg, 'text'),
    entry('reporter_qualification', s.reporter.qualification, 'controlled'),
    entry('reporter_country', s.reporter.country, 'controlled'),
    ...s.suspects.flatMap((item, index) => {
      const n = index + 1;
      return [
        entry(`suspect_${n}_name`, item.name, 'text'),
        entry(`suspect_${n}_dose`, item.dose, 'text', RULE_IDS.blankDose),
        entry(`suspect_${n}_dose_unit`, item.doseUnit, 'text'),
        entry(`suspect_${n}_route`, item.route, 'text'),
        dateEntry(
          `suspect_${n}_start_date`,
          item.startDate,
          `suspect product ${n} start date`,
          null,
        ),
        dateEntry(`suspect_${n}_stop_date`, item.stopDate, `suspect product ${n} stop date`, null),
      ];
    }),
    ...s.events.flatMap((item, index) => {
      const n = index + 1;
      return [
        entry(`event_${n}_term`, item.term, 'text'),
        dateEntry(
          `event_${n}_onset_date`,
          item.onsetDate,
          `event ${n} onset date`,
          RULE_IDS.blankOnset,
        ),
      ];
    }),
    ...s.concomitants.map((item, index) =>
      entry(`concomitant_${index + 1}_name`, item.name, 'text', RULE_IDS.blankConcomitant),
    ),
    ...s.labs.flatMap((item, index) => {
      const n = index + 1;
      return [
        entry(`lab_${n}_test`, item.test, 'text', RULE_IDS.blankLab),
        entry(`lab_${n}_result`, item.result, 'text', RULE_IDS.blankLab),
        entry(`lab_${n}_unit`, item.unit, 'text', RULE_IDS.blankLab),
        dateEntry(`lab_${n}_date`, item.date, `laboratory result ${n} date`, RULE_IDS.blankLab),
      ];
    }),
    entry('outcome', s.outcome, 'controlled', RULE_IDS.blankOutcome),
    entry('narrative', s.narrative, 'text', RULE_IDS.blankNarrative),
  ];
}

function readReferenceDate(referenceDate: IsoDate): DateRange {
  if (typeof referenceDate !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(referenceDate)) {
    throw new TypeError(REFERENCE_DATE_PROBLEM);
  }
  const range = readDateRange(referenceDate);
  if (range === null || range.precision !== 'day') throw new TypeError(REFERENCE_DATE_PROBLEM);
  return range;
}

function severityLookup(cfg: ValidationConfig): (ruleId: string) => Severity {
  return (ruleId) => {
    const severity = Object.hasOwn(cfg.severities, ruleId) ? cfg.severities[ruleId] : undefined;
    if (severity === undefined || !SEVERITIES.includes(severity)) {
      throw new TypeError(
        `The Severity_Configuration has no Error, Warning, or Information severity for rule ${ruleId}.`,
      );
    }
    return severity;
  };
}

function profileRules(cfg: ValidationConfig): Map<string, string> {
  const rules = new Map<string, string>();
  for (const field of cfg.minimumInformationProfile) {
    if (!(MIP_FIELDS as readonly string[]).includes(field)) {
      throw new TypeError(
        `The Minimum_Information_Profile may contain only ${MIP_FIELDS.join(', ')}.`,
      );
    }
    rules.set(field, mipRuleId(field as MipField));
  }
  return rules;
}

function isControlledField(field: string): field is ControlledField {
  return (CONTROLLED_FIELDS as readonly string[]).includes(field);
}

/**
 * Applies every validation rule of design 4 to one stored case and returns its
 * Findings, in documented field order followed by the date-sequence Findings.
 */
export function validateCase(
  c: StoredCase,
  cfg: ValidationConfig,
  referenceDate: IsoDate,
): FindingDraft[] {
  const reference = readReferenceDate(referenceDate);
  const severity = severityLookup(cfg);
  const profile = profileRules(cfg);
  const caseReference = findingCaseReference(c.caseReference);
  const findings: FindingDraft[] = [];
  const add = (ruleId: string, field: string, message: string) => {
    findings.push({
      recordId: c.recordId,
      rowNumber: c.rowNumber,
      caseReference,
      ruleId,
      severity: severity(ruleId),
      field,
      message,
      source: 'Rule output',
    });
  };

  const dates = new Map<string, DateRange>();
  const labels = new Map<string, string>();

  for (const item of fieldEntries(c)) {
    const { field, value } = item;
    if (value.redacted) continue;
    if (value.blank) {
      const mip = profile.get(field);
      if (mip !== undefined) add(mip, field, VALIDATION_TEXT.mipBlank);
      else if (item.blankRule !== null) add(item.blankRule, field, VALIDATION_TEXT.optionalBlank);
      continue;
    }
    if (value.explicitUnknown) {
      add(RULE_IDS.unknownStated, field, VALIDATION_TEXT.unknownStated);
      continue;
    }
    if (item.kind === 'date') {
      const range = readDateRange(value.text);
      if (range === null) {
        add(RULE_IDS.dateFormat, field, VALIDATION_TEXT.dateFormat);
        continue;
      }
      const partial = range.precision !== 'day';
      if (partial) add(RULE_IDS.datePartial, field, VALIDATION_TEXT.datePartial);
      const label = item.label ?? field;
      if (isEarlierForEveryDay(reference, range)) {
        add(
          RULE_IDS.afterReference,
          field,
          afterReferenceText(label, range.text, reference.text, partial),
        );
      }
      dates.set(field, range);
      labels.set(field, label);
    } else if (item.kind === 'controlled' && isControlledField(field)) {
      const listed = DEFAULT_VALIDATION_CONFIG_FILE.controlledValues[field];
      const compared = value.text.trim().toLowerCase();
      if (!listed.some((listedValue) => listedValue.toLowerCase() === compared)) {
        add(controlledValueRuleId(field), field, controlledValueText(listed));
      }
    }
  }

  const earlier = (ruleId: string, field: string, earlierField: string, laterField: string) => {
    const a = dates.get(earlierField);
    const b = dates.get(laterField);
    if (a === undefined || b === undefined || !isEarlierForEveryDay(a, b)) return;
    const partial = a.precision !== 'day' || b.precision !== 'day';
    add(
      ruleId,
      field,
      earlierDateText(
        labels.get(earlierField) ?? earlierField,
        a.text,
        labels.get(laterField) ?? laterField,
        b.text,
        partial,
      ),
    );
  };

  const suspectCount = c.source.suspects.length;
  const eventCount = c.source.events.length;
  for (let s = 1; s <= suspectCount; s += 1) {
    const stop = `suspect_${s}_stop_date`;
    earlier(RULE_IDS.stopBeforeStart, stop, stop, `suspect_${s}_start_date`);
  }
  for (let e = 1; e <= eventCount; e += 1) {
    const onset = `event_${e}_onset_date`;
    for (let s = 1; s <= suspectCount; s += 1) {
      earlier(RULE_IDS.onsetBeforeStart, onset, onset, `suspect_${s}_start_date`);
    }
  }
  for (let e = 1; e <= eventCount; e += 1) {
    earlier(RULE_IDS.receiptBeforeOnset, 'receipt_date', 'receipt_date', `event_${e}_onset_date`);
  }
  return findings;
}
