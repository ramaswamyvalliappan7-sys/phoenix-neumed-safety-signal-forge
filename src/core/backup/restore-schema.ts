// Strict schema of the Backup_File, format version 1 (task 22.1; design 9.2 step 3; ADS-19.1).
//
// Every object is strict (no unknown keys). Identifiers use the exact validators of the backup
// gate (no new identifier forms). Timestamps are UTC ISO 8601 with milliseconds. Nothing is
// coerced, trimmed, or defaulted: the schema only says yes or no, and the parsed objects of the
// file (not zod output) are what a plan later holds.
//
// Diagnostics are built from the zod issue code and path only. A zod message, a received value,
// or the name of an unrecognised key is never used: key names in the file are untrusted.
import { z } from 'zod';
import { SIGNAL_IDS } from '../config/index.ts';
import { BACKUP_DISCLAIMER, BACKUP_FORMAT, BACKUP_ITEM_TYPES, BACKUP_NOTICE } from './format.ts';
import {
  BACKUP_COLLECTIONS,
  BACKUP_IDENTIFIER_VALIDATORS,
  TRUSTED_FIELD_NAMES,
  type BackupIdentifierKind,
} from './privacy.ts';
import type { ItemType } from '../types.ts';
import type { RestoreProblem } from './restore-types.ts';

const ISO_UTC_MS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
// Same shape as the application-version check of BackupService (src/services/backup-service.ts).
const APP_VERSION =
  /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[0-9A-Za-z.-]{1,32})?(?:\+[0-9A-Za-z.-]{1,32})?$/;
const RULE_ID = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;

/** True for an exact UTC ISO 8601 timestamp with milliseconds that is a real instant. */
export function isIsoUtcMs(value: string): boolean {
  if (!ISO_UTC_MS.test(value)) return false;
  const ms = Date.parse(value);
  return !Number.isNaN(ms) && new Date(ms).toISOString() === value;
}
function isIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00.000Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

const idOf = (kind: BackupIdentifierKind) =>
  z.string().refine((v) => BACKUP_IDENTIFIER_VALIDATORS[kind](v));
const isoUtc = z.string().refine(isIsoUtcMs);
const isoDate = z.string().refine(isIsoDate);
const token = z.string().min(1).max(64);
const count = z.number().int().min(0);
const tenths = z.number().int().min(0).max(1000);
const text = z.string();

const SIGNAL_OUTCOMES = [
  'Exact_Match',
  'Approximate_Match',
  'Conflict',
  'No_Match',
  'Missing',
  'Unknown_Stated',
  'Not_Comparable',
] as const;
const outcome = z.enum(SIGNAL_OUTCOMES);
const signalId = z.enum(SIGNAL_IDS as unknown as [string, ...string[]]);
const absentReason = z.enum(['blank', 'stated-unknown', 'redacted', 'not-comparable']);
const severity = z.enum(['Error', 'Warning', 'Information']);
const ruleId = z.string().regex(RULE_ID).max(64);
const severityMap = z.record(ruleId, severity);
const perSignal = <T extends z.ZodType>(value: T) =>
  z.strictObject(Object.fromEntries(SIGNAL_IDS.map((id) => [id, value])));

const sourceValue = z.strictObject({
  text,
  blank: z.boolean(),
  explicitUnknown: z.boolean(),
  redacted: z.boolean(),
});
const normalizedDate = z.strictObject({
  precision: z.enum(['year', 'month', 'day']),
  earliest: z.number(),
  latest: z.number(),
  text,
});

const storedCase = z.strictObject({
  recordId: idOf('record-id'),
  caseReference: sourceValue,
  batchId: idOf('batch-id').optional(),
  importedAt: isoUtc.optional(),
  rowNumber: count,
  source: z.strictObject({
    receiptDate: sourceValue,
    reportType: sourceValue,
    seriousness: sourceValue,
    patient: z.strictObject({
      age: sourceValue,
      ageUnit: sourceValue,
      sex: sourceValue,
      weightKg: sourceValue,
    }),
    reporter: z.strictObject({ qualification: sourceValue, country: sourceValue }),
    suspects: z.array(
      z.strictObject({
        name: sourceValue,
        dose: sourceValue,
        doseUnit: sourceValue,
        route: sourceValue,
        startDate: sourceValue,
        stopDate: sourceValue,
      }),
    ),
    events: z.array(z.strictObject({ term: sourceValue, onsetDate: sourceValue })),
    concomitants: z.array(z.strictObject({ name: sourceValue })),
    labs: z.array(
      z.strictObject({
        test: sourceValue,
        result: sourceValue,
        unit: sourceValue,
        date: sourceValue,
      }),
    ),
    outcome: sourceValue,
    narrative: sourceValue,
  }),
  normalizations: z.array(
    z.strictObject({
      field: text,
      sourceText: text,
      normalized: z.union([z.string(), z.number()]),
      method: text,
    }),
  ),
});

const batch = z.strictObject({
  batchId: idOf('batch-id'),
  fileName: text,
  importedAt: isoUtc,
  storedCaseCount: count,
  importReportId: idOf('import-report-id'),
});

const finding = z.strictObject({
  findingId: idOf('finding-id'),
  validationRunId: idOf('validation-run-id').nullable(),
  recordId: idOf('record-id').nullable(),
  rowNumber: count.nullable(),
  caseReference: text.nullable(),
  ruleId,
  severity,
  field: text,
  message: text,
  source: z.literal('Rule output'),
});

const importReport = z.strictObject({
  reportId: idOf('import-report-id'),
  createdAt: isoUtc,
  fileName: text,
  batchId: idOf('batch-id').nullable(),
  referenceDate: isoDate,
  severityConfigurationId: idOf('severity-configuration-id'),
  severityConfiguration: severityMap,
  structuralRejections: z.array(
    z.strictObject({
      reason: z.enum([
        'unreadable',
        'not-csv',
        'too-large',
        'too-many-rows',
        'invalid-utf8',
        'missing-required-header',
        'unrecognised-header',
        'duplicated-header',
      ]),
      message: text,
    }),
  ),
  counts: z.strictObject({
    rowsRead: count,
    casesStored: count,
    casesRejected: count,
    rowsUnparseable: count,
    findingsBySeverity: z.strictObject({ Error: count, Warning: count, Information: count }),
  }),
  rowFindings: z.array(finding),
  notice: text,
});

const validationRun = z.strictObject({
  validationRunId: idOf('validation-run-id'),
  createdAt: isoUtc,
  referenceDate: isoDate,
  severityConfigurationId: idOf('severity-configuration-id'),
  severityConfiguration: severityMap,
  recordIds: z.array(idOf('record-id')),
});

// The configuration itself is checked in full by verifyScreeningConfigEnvelope (validateConfig and
// the Configuration_Version hash). Here only the envelope shape is fixed.
const screeningConfig = z.strictObject({
  configurationVersion: idOf('configuration-version'),
  config: z.record(z.string(), z.unknown()),
});

const screeningRun = z.strictObject({
  screeningRunId: idOf('screening-run-id'),
  scopeKind: z.enum(['batch', 'full']),
  batchId: idOf('batch-id').optional(),
  recordIdsScreened: z.array(idOf('record-id')),
  newRecordIds: z.array(idOf('record-id')).optional(),
  pairsCompared: count,
  expectedPairs: count,
  candidateCount: count,
  startedAt: isoUtc,
  finishedAt: isoUtc,
  configurationVersion: idOf('configuration-version'),
  screenerVersion: token,
  normalizationVersion: token,
});

const criticalRule = z.strictObject({
  signal: z.enum(['sex', 'ageGroup', 'onsetDate']),
  capBand: token,
});
const retention = z.strictObject({
  prePenaltyTenths: z.number().int(),
  reportingThreshold: z.number(),
  similarityTenths: z.number().int(),
  conflicts: z.array(z.strictObject({ signal: signalId, penaltyPoints: z.number() })),
  text,
});
const explanationLine = z.strictObject({ signal: signalId, outcome, points: z.number(), text });
const sourceField = z.strictObject({
  field: text,
  sourceText: text,
  comparisonValue: text,
  absent: absentReason.nullable(),
  date: normalizedDate.optional(),
});
const itemPairing = z.strictObject({
  a: text.optional(),
  b: text.optional(),
  outcome: z.enum(['exact', 'approximate', 'no-counterpart']),
  similarity: z.number().optional(),
  fieldA: text.optional(),
  fieldB: text.optional(),
  sourceA: text.optional(),
  sourceB: text.optional(),
});
const itemCounts = z.strictObject({
  usableA: count,
  usableB: count,
  excludedA: count,
  excludedB: count,
  exact: count,
  approximate: count,
  unmatchedA: count,
  unmatchedB: count,
});
const signalResult: z.ZodType = z.lazy(() =>
  z.strictObject({
    signal: signalId,
    outcome,
    credit: z.number().min(0).max(1),
    absentReason: absentReason.optional(),
    method: z.enum([
      'exact',
      'levenshtein',
      'jaccard',
      'date-tolerance',
      'age-group',
      'controlled-value',
      'composite',
    ]),
    sourceA: text,
    sourceB: text,
    comparisonA: text,
    comparisonB: text,
    items: z.array(itemPairing).optional(),
    subResults: z.array(signalResult).optional(),
    field: text.optional(),
    similarity: z.number().optional(),
    sourceFieldsA: z.array(sourceField),
    sourceFieldsB: z.array(sourceField),
    itemCounts: itemCounts.optional(),
    incompleteEvidence: z.boolean().optional(),
  }),
);

const candidatePair = z.strictObject({
  runId: idOf('screening-run-id'),
  pairKey: idOf('pair-key'),
  lowerId: idOf('record-id'),
  higherId: idOf('record-id'),
  relationship: z.enum(['Same_Batch', 'Cross_Import', 'Batch_Unknown']),
  signals: z.array(signalResult),
  score: z.strictObject({
    contributionsTenths: perSignal(z.number().int()),
    similarityTenths: tenths,
    prePenaltyTenths: tenths,
    coverage: z.number().min(0).max(100),
    limitedInformation: z.boolean(),
  }),
  band: token,
  uncappedBand: token,
  appliedCaps: z.array(criticalRule),
  limitedInformation: z.boolean(),
  listed: z.boolean(),
  conflictRetention: z.boolean(),
  sharedReference: z.boolean(),
  retentionReason: retention.optional(),
  explanation: z.strictObject({
    label: z.literal('Rule output'),
    supporting: z.array(explanationLine),
    conflicting: z.strictObject({
      conflicts: z.array(explanationLine),
      differences: z.array(explanationLine),
    }),
    notCompared: z.array(explanationLine),
    notes: z.array(text),
    retention: retention.optional(),
    caps: z.array(criticalRule),
  }),
  configurationVersion: idOf('configuration-version'),
  screenerVersion: token,
  normalizationVersion: token,
  runFinishedAt: isoUtc,
  kind: z.enum(['candidate', 'decision-snapshot']),
});

const reviewerComment = z.strictObject({
  commentId: idOf('comment-id'),
  recordId: idOf('record-id'),
  reviewerName: text,
  roleLabel: text,
  text,
  redacted: z.boolean(),
  recordedAt: isoUtc,
  label: z.literal('Human comment'),
});

const decisionEntry = z.strictObject({
  decisionEntryId: idOf('decision-entry-id'),
  pairKey: idOf('pair-key'),
  recordIds: z.tuple([idOf('record-id'), idOf('record-id')]),
  caseReferences: z.tuple([text, text]),
  disposition: z.enum(['Potential duplicate', 'Not a duplicate', 'Insufficient information']),
  rationale: text,
  reviewerIdentity: text,
  recordedAt: isoUtc,
  screeningRunId: idOf('screening-run-id'),
  similarityTenths: tenths,
  band: token,
  configurationVersion: idOf('configuration-version'),
  signalOutcomes: perSignal(outcome),
  screenerVersion: token,
  normalizationVersion: token,
});

const reservedEmpty = z.array(z.never()).max(0);

export const BACKUP_FILE_SCHEMA = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  // Any positive integer passes here so that an unsupported version is reported by the version stage.
  formatVersion: z.number().int().min(1),
  appVersion: z.string().max(64).regex(APP_VERSION),
  exportedAt: isoUtc,
  notice: z.literal(BACKUP_NOTICE),
  disclaimer: z.literal(BACKUP_DISCLAIMER),
  counts: z.strictObject(
    Object.fromEntries(BACKUP_ITEM_TYPES.map((type) => [type, count])) as Record<
      ItemType,
      typeof count
    >,
  ),
  checksum: z.strictObject({
    algorithm: z.literal('SHA-256'),
    value: z.string().regex(SHA256_HEX),
  }),
  sections: z.strictObject({
    sourceData: z.strictObject({ batches: z.array(batch), cases: z.array(storedCase) }),
    ruleOutput: z.strictObject({
      importReports: z.array(importReport),
      validationRuns: z.array(validationRun),
      findings: z.array(finding),
      screeningConfigs: z.array(screeningConfig),
      screeningRuns: z.array(screeningRun),
      candidatePairs: z.array(candidatePair),
    }),
    humanComments: z.strictObject({ reviewerComments: z.array(reviewerComment) }),
    reviewDispositions: z.strictObject({ decisionEntries: z.array(decisionEntry) }),
    aiSuggestions: reservedEmpty,
    humanDecisions: reservedEmpty,
  }),
});

// ---------------------------------------------------------------------------
// Public diagnostics
// ---------------------------------------------------------------------------

const ITEM_LABEL: Readonly<Record<ItemType, string>> = Object.freeze({
  batch: 'Import batch',
  case: 'Case',
  importReport: 'Import report',
  validationRun: 'Validation run',
  finding: 'Finding',
  screeningConfig: 'Screening configuration',
  screeningRun: 'Screening run',
  candidatePair: 'Candidate pair',
  reviewerComment: 'Reviewer comment',
  decisionEntry: 'Decision entry',
});
export function itemLabel(type: ItemType): string {
  return ITEM_LABEL[type];
}

/** Names that may be shown in a path outside an item (header, sections, collections, counts). */
const FILE_LEVEL_NAMES: ReadonlySet<string> = new Set([
  'format',
  'formatVersion',
  'appVersion',
  'exportedAt',
  'notice',
  'disclaimer',
  'counts',
  'checksum',
  'algorithm',
  'value',
  'sections',
  'sourceData',
  'ruleOutput',
  'humanComments',
  'reviewDispositions',
  'aiSuggestions',
  'humanDecisions',
  'batches',
  'cases',
  'importReports',
  'validationRuns',
  'findings',
  'screeningConfigs',
  'screeningRuns',
  'candidatePairs',
  'reviewerComments',
  'decisionEntries',
  ...BACKUP_ITEM_TYPES,
]);

function pathText(segments: readonly PropertyKey[]): string {
  let out = '';
  for (const segment of segments) {
    if (typeof segment === 'number') {
      out += '[]';
    } else {
      const name =
        typeof segment === 'string' &&
        (TRUSTED_FIELD_NAMES.has(segment) || FILE_LEVEL_NAMES.has(segment))
          ? segment
          : '{key}';
      out += out === '' ? name : `.${name}`;
    }
  }
  return out;
}

function reasonText(code: string): string {
  switch (code) {
    case 'invalid_type':
      return 'is missing or has the wrong type';
    case 'unrecognized_keys':
      return 'contains a field that is not part of the backup format';
    case 'invalid_value':
      return 'has a value that is not allowed';
    case 'too_small':
    case 'too_big':
      return 'is outside the allowed range or length';
    case 'invalid_format':
      return 'does not have the required format';
    case 'invalid_key':
      return 'has a name that is not allowed';
    case 'custom':
      return 'does not have the required format';
    default:
      return 'is not valid';
  }
}

/** One safe problem per distinct (item type, position, path, reason). Never uses zod messages. */
export function describeSchemaIssues(issues: readonly z.core.$ZodIssue[]): RestoreProblem[] {
  const seen = new Set<string>();
  const result: RestoreProblem[] = [];
  for (const issue of issues) {
    const path = issue.path;
    let itemType: ItemType | undefined;
    let position: number | undefined;
    let rest: readonly PropertyKey[] = path;
    if (path[0] === 'sections' && typeof path[1] === 'string' && typeof path[2] === 'string') {
      const collection = BACKUP_COLLECTIONS.find(
        (c) => c.path === `${path[1] as string}.${path[2] as string}`,
      );
      if (collection !== undefined && typeof path[3] === 'number') {
        itemType = collection.type;
        position = path[3];
        rest = path.slice(4);
      }
    }
    const field = pathText(rest);
    const reason = reasonText(issue.code);
    const where =
      itemType === undefined || position === undefined
        ? field === ''
          ? 'The file'
          : `Field ${field}`
        : `${ITEM_LABEL[itemType]} ${position + 1}${field === '' ? '' : `, field ${field}`}`;
    const key = `${itemType ?? ''}|${position ?? ''}|${field}|${reason}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const problem: RestoreProblem = { code: 'schema', message: `${where} ${reason}.` };
    if (itemType !== undefined) problem.itemType = itemType;
    if (position !== undefined) problem.position = position;
    if (field !== '') problem.field = field;
    result.push(problem);
  }
  return result;
}
