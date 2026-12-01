// Privacy and identifier gate for a Backup_File (task 21.1; design 2 and 9.1; ADS-18.6, ADS-18.7).
//
// The gate walks EVERY leaf of every stored item in the six sections. Nothing is skipped by
// design: a string leaf is either at a documented identifier path (strict format check) or it goes
// through the Privacy_Screener. Every object key is screened as well. A strong OR a weak match
// refuses the whole backup. Nothing is ever redacted, rewritten, or removed here, so the file keeps
// the stored content exactly (restore must be able to compare content, risk R8).
//
// DOCUMENTED DEVIATION FROM LITERAL ADS-18.6 (scientific-lead decision, tasks 20.1 and 21.1).
// ADS-18.6 asks for every text value to be screened. The screener gives false strong matches on
// machine-generated identifiers, so the identifier kinds below are checked by exact, fully
// anchored format instead. These are the nine kinds approved in task 20.1 plus `rep_<UUIDv4>`
// (import report) and `fnd_<UUIDv4>` (finding), approved for task 21.1, and they apply ONLY at the
// field paths listed in COLLECTIONS. No free-text field has an exception.
//
// What a refusal may carry (ADS-18.7). Only:
// - `field`: a path of trusted schema property names (TRUSTED_FIELD_NAMES). Array positions are
//   "[]". Any other key, however harmless it looks, is shown as "{key}". Keys are still screened.
// - `itemId`: a verified Record_ID or Decision_Entry_ID of the item, or null. A Batch_ID, report,
//   finding, run, configuration, comment, or Pair_Key identifier is never shown, even when it is
//   well formed. See PUBLIC_ID for the identifier chosen for each collection.
// - a privacy category and strength, or an identifier reason.
// `itemType` and `position` (the item's place in its section) are internal diagnostics for tests
// and are not part of any message. No value, substring, key, count of matches, or file name is
// ever carried.
//
// Pure: no storage, clock, or browser API.
import { SIGNAL_IDS } from '../config/index.ts';
import {
  GENERATED_IDENTIFIER_VALIDATORS,
  type GeneratedIdentifierKind,
} from '../exports/columns.ts';
import { screenValue, type PrivacyCategory, type PrivacyStrength } from '../privacy/screen.ts';
import type { ItemType } from '../types.ts';
import type { BackupSections } from './format.ts';

export type BackupIdentifierKind = GeneratedIdentifierKind | 'import-report-id' | 'finding-id';

const UUID_V4_TAIL = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const IMPORT_REPORT_ID = new RegExp(`^rep_${UUID_V4_TAIL}$`);
const FINDING_ID = new RegExp(`^fnd_${UUID_V4_TAIL}$`);

/** Exact, fully anchored format checks. None of them inspects or accepts free text. */
export const BACKUP_IDENTIFIER_VALIDATORS: Readonly<
  Record<BackupIdentifierKind, (value: unknown) => boolean>
> = Object.freeze({
  ...GENERATED_IDENTIFIER_VALIDATORS,
  'import-report-id': (v) => typeof v === 'string' && IMPORT_REPORT_ID.test(v),
  'finding-id': (v) => typeof v === 'string' && FINDING_ID.test(v),
});

export type BackupGateFailure =
  | {
      kind: 'privacy';
      field: string;
      itemId: string | null;
      itemType: ItemType;
      position: number;
      category: PrivacyCategory;
      strength: PrivacyStrength;
    }
  | {
      kind: 'identifier';
      field: string;
      itemId: string | null;
      itemType: ItemType;
      position: number;
      reason: 'format' | 'missing' | 'relationship' | 'malformed';
    };

/** A property name of the stored models, as it may appear in a refusal path. */
const TRUSTED_NAMES: readonly string[] = [
  // NormalizedDate (inside SourceFieldInput.date)
  'precision',
  'earliest',
  'latest',
  // StoredCase, SourceValue, Normalization
  'recordId',
  'caseReference',
  'batchId',
  'importedAt',
  'rowNumber',
  'source',
  'receiptDate',
  'reportType',
  'seriousness',
  'patient',
  'age',
  'ageUnit',
  'sex',
  'weightKg',
  'reporter',
  'qualification',
  'country',
  'suspects',
  'name',
  'dose',
  'doseUnit',
  'route',
  'startDate',
  'stopDate',
  'events',
  'term',
  'onsetDate',
  'concomitants',
  'labs',
  'test',
  'result',
  'unit',
  'date',
  'outcome',
  'narrative',
  'normalizations',
  'text',
  'blank',
  'explicitUnknown',
  'redacted',
  'field',
  'sourceText',
  'normalized',
  'method',
  // ImportBatch, ImportReport, Finding
  'fileName',
  'storedCaseCount',
  'importReportId',
  'reportId',
  'createdAt',
  'referenceDate',
  'severityConfigurationId',
  'severityConfiguration',
  'structuralRejections',
  'reason',
  'message',
  'counts',
  'rowsRead',
  'casesStored',
  'casesRejected',
  'rowsUnparseable',
  'findingsBySeverity',
  'rowFindings',
  'notice',
  'findingId',
  'validationRunId',
  'ruleId',
  'severity',
  // ValidationRun, ReviewerComment
  'recordIds',
  'commentId',
  'reviewerName',
  'roleLabel',
  'recordedAt',
  'label',
  // ScreeningRun, StoredScreeningConfig, ScreeningConfig
  'screeningRunId',
  'scopeKind',
  'recordIdsScreened',
  'newRecordIds',
  'pairsCompared',
  'expectedPairs',
  'candidateCount',
  'startedAt',
  'finishedAt',
  'configurationVersion',
  'screenerVersion',
  'normalizationVersion',
  'config',
  'schemaVersion',
  'signals',
  'weight',
  'approximateCredit',
  'approximateThreshold',
  'conflictPenalty',
  'toleranceDays',
  'conflictDays',
  'adjacentAgeGroups',
  'ageGroups',
  'id',
  'minYears',
  'maxYearsExclusive',
  'narrativeThreshold',
  'bands',
  'minScore',
  'reportingThreshold',
  'criticalConflictRules',
  'signal',
  'capBand',
  'minEvidenceCoverage',
  'recordLimit',
  // StoredCandidatePair, SignalResult, ItemPairing, ItemCounts, SourceFieldInput, AgeDerivation
  'kind',
  'runId',
  'pairKey',
  'lowerId',
  'higherId',
  'relationship',
  'score',
  'band',
  'uncappedBand',
  'appliedCaps',
  'limitedInformation',
  'listed',
  'conflictRetention',
  'sharedReference',
  'retentionReason',
  'explanation',
  'runFinishedAt',
  'credit',
  'absentReason',
  'absent',
  'sourceA',
  'sourceB',
  'comparisonA',
  'comparisonB',
  'comparisonValue',
  'items',
  'subResults',
  'similarity',
  'sourceFieldsA',
  'sourceFieldsB',
  'itemCounts',
  'incompleteEvidence',
  'a',
  'b',
  'fieldA',
  'fieldB',
  'usableA',
  'usableB',
  'excludedA',
  'excludedB',
  'exact',
  'approximate',
  'unmatchedA',
  'unmatchedB',
  'unit',
  'conversion',
  'ageYears',
  'groupId',
  'groupLabel',
  // ScoreBreakdown, RetentionReason, PairExplanation, ExplanationLine
  'contributionsTenths',
  'similarityTenths',
  'prePenaltyTenths',
  'coverage',
  'conflicts',
  'penaltyPoints',
  'supporting',
  'conflicting',
  'differences',
  'notCompared',
  'notes',
  'retention',
  'caps',
  'points',
  // DecisionEntry
  'decisionEntryId',
  'caseReferences',
  'disposition',
  'rationale',
  'reviewerIdentity',
  'signalOutcomes',
  // Severity keys of findingsBySeverity
  'Error',
  'Warning',
  'Information',
];

/**
 * The only property names that may appear in a public refusal path: the names of the stored
 * models, plus the nine Signal_IDs that key several maps. A name that is not in this set (a rule
 * identifier such as a severityConfiguration key, or any unexpected key) is shown as "{key}".
 */
export const TRUSTED_FIELD_NAMES: ReadonlySet<string> = new Set([...TRUSTED_NAMES, ...SIGNAL_IDS]);

interface IdRule {
  kind: BackupIdentifierKind;
  /** The key must be present; its value may be null (never replaced by a missing key). */
  nullable?: true;
  /** The key may be absent (a legitimately optional field). When present it must be valid. */
  optional?: true;
}

/** The identifier that may be shown for an item: a Record_ID or a Decision_Entry_ID only. */
interface PublicId {
  path: string;
  kind: 'record-id' | 'decision-entry-id';
}

interface Collection {
  type: ItemType;
  /** Section path of the collection, for example "sourceData.cases". */
  path: string;
  items: (sections: BackupSections) => readonly unknown[];
  /** Path of the primary identifier inside an item (also its sort key). */
  primary: string;
  /** Further fields that order the collection and must be non-empty strings. */
  sortStrings: readonly string[];
  /** The only paths inside an item that are checked by identifier format. */
  ids: Readonly<Record<string, IdRule>>;
  /** The refusal identifier, or null when no Record_ID or Decision_Entry_ID belongs to the item. */
  publicId: PublicId | null;
}

const rec: IdRule = { kind: 'record-id' };
const bat: IdRule = { kind: 'batch-id' };
const cfg: IdRule = { kind: 'configuration-version' };
const sev: IdRule = { kind: 'severity-configuration-id' };
const runId: IdRule = { kind: 'screening-run-id' };

// Required, optional, and nullable follow the stored models in src/core/types.ts:
// ImportReport.batchId, Finding.validationRunId and Finding.recordId are `T | null` (key required);
// StoredCase.batchId, ScreeningRun.batchId and ScreeningRun.newRecordIds are optional; every other
// listed field is required.
export const BACKUP_COLLECTIONS: readonly Collection[] = [
  {
    type: 'batch',
    path: 'sourceData.batches',
    items: (s) => s.sourceData.batches,
    primary: 'batchId',
    sortStrings: [],
    ids: { batchId: bat, importReportId: { kind: 'import-report-id' } },
    publicId: null,
  },
  {
    type: 'case',
    path: 'sourceData.cases',
    items: (s) => s.sourceData.cases,
    primary: 'recordId',
    sortStrings: [],
    ids: { recordId: rec, batchId: { kind: 'batch-id', optional: true } },
    publicId: { path: 'recordId', kind: 'record-id' },
  },
  {
    type: 'importReport',
    path: 'ruleOutput.importReports',
    items: (s) => s.ruleOutput.importReports,
    primary: 'reportId',
    sortStrings: [],
    ids: {
      reportId: { kind: 'import-report-id' },
      batchId: { kind: 'batch-id', nullable: true },
      severityConfigurationId: sev,
      'rowFindings[].findingId': { kind: 'finding-id' },
      'rowFindings[].validationRunId': { kind: 'validation-run-id', nullable: true },
      'rowFindings[].recordId': { kind: 'record-id', nullable: true },
    },
    publicId: null,
  },
  {
    type: 'validationRun',
    path: 'ruleOutput.validationRuns',
    items: (s) => s.ruleOutput.validationRuns,
    primary: 'validationRunId',
    sortStrings: [],
    ids: {
      validationRunId: { kind: 'validation-run-id' },
      severityConfigurationId: sev,
      'recordIds[]': rec,
    },
    publicId: null,
  },
  {
    type: 'finding',
    path: 'ruleOutput.findings',
    items: (s) => s.ruleOutput.findings,
    primary: 'findingId',
    sortStrings: [],
    ids: {
      findingId: { kind: 'finding-id' },
      validationRunId: { kind: 'validation-run-id', nullable: true },
      recordId: { kind: 'record-id', nullable: true },
    },
    publicId: { path: 'recordId', kind: 'record-id' },
  },
  {
    type: 'screeningConfig',
    path: 'ruleOutput.screeningConfigs',
    items: (s) => s.ruleOutput.screeningConfigs,
    primary: 'configurationVersion',
    sortStrings: [],
    ids: { configurationVersion: cfg },
    publicId: null,
  },
  {
    type: 'screeningRun',
    path: 'ruleOutput.screeningRuns',
    items: (s) => s.ruleOutput.screeningRuns,
    primary: 'screeningRunId',
    sortStrings: [],
    ids: {
      screeningRunId: runId,
      batchId: { kind: 'batch-id', optional: true },
      'recordIdsScreened[]': rec,
      'newRecordIds[]': { kind: 'record-id', optional: true },
      configurationVersion: cfg,
    },
    publicId: null,
  },
  {
    type: 'candidatePair',
    path: 'ruleOutput.candidatePairs',
    items: (s) => s.ruleOutput.candidatePairs,
    primary: 'pairKey',
    sortStrings: ['runId'],
    ids: {
      runId,
      pairKey: { kind: 'pair-key' },
      lowerId: rec,
      higherId: rec,
      configurationVersion: cfg,
    },
    publicId: { path: 'lowerId', kind: 'record-id' },
  },
  {
    type: 'reviewerComment',
    path: 'humanComments.reviewerComments',
    items: (s) => s.humanComments.reviewerComments,
    primary: 'commentId',
    sortStrings: [],
    ids: { commentId: { kind: 'comment-id' }, recordId: rec },
    publicId: { path: 'recordId', kind: 'record-id' },
  },
  {
    type: 'decisionEntry',
    path: 'reviewDispositions.decisionEntries',
    items: (s) => s.reviewDispositions.decisionEntries,
    primary: 'decisionEntryId',
    sortStrings: ['recordedAt'],
    ids: {
      decisionEntryId: { kind: 'decision-entry-id' },
      pairKey: { kind: 'pair-key' },
      'recordIds[]': rec,
      screeningRunId: runId,
      configurationVersion: cfg,
    },
    publicId: { path: 'decisionEntryId', kind: 'decision-entry-id' },
  },
];

interface Hit {
  category: PrivacyCategory;
  strength: PrivacyStrength;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function own(item: Record<string, unknown>, name: string): unknown {
  return Object.hasOwn(item, name) ? item[name] : undefined;
}

/**
 * Whether a rule path is present: every array on the way exists and every element has the key.
 * A missing key is never treated as null. An optional rule may be absent at its first level.
 */
function isPresent(value: unknown, segments: readonly string[], optional: boolean): boolean {
  const [head, ...rest] = segments;
  if (head === undefined) return true;
  if (!isPlainObject(value)) return false;
  const isArray = head.endsWith('[]');
  const key = isArray ? head.slice(0, -2) : head;
  if (!Object.hasOwn(value, key)) return optional;
  const child = value[key];
  if (!isArray) return rest.length === 0 ? true : isPresent(child, rest, false);
  if (!Array.isArray(child)) return false;
  return (child as unknown[]).every((element) => isPresent(element, rest, false));
}

class Gate {
  private readonly cache = new Map<string, Hit | null>();

  /** The first strong match, else the first weak match, of one text; null when none. */
  private hit(text: string): Hit | null {
    const known = this.cache.get(text);
    if (known !== undefined) return known;
    const matches = screenValue('backup', text).matches;
    const chosen = matches.find((m) => m.strength === 'strong') ?? matches[0];
    const result =
      chosen === undefined ? null : { category: chosen.category, strength: chosen.strength };
    this.cache.set(text, result);
    return result;
  }

  /** Every failing item (one failure per item, in section order), at most max. No relationship check. */
  runAll(sections: BackupSections, max: number): BackupGateFailure[] {
    const failures: BackupGateFailure[] = [];
    for (const collection of BACKUP_COLLECTIONS) {
      const items = collection.items(sections);
      for (let position = 0; position < items.length; position += 1) {
        const failure = this.item(collection, items[position], position);
        if (failure !== null) {
          failures.push(failure);
          if (failures.length >= max) return failures;
        }
      }
    }
    return failures;
  }

  run(sections: BackupSections): BackupGateFailure | null {
    for (const collection of BACKUP_COLLECTIONS) {
      const items = collection.items(sections);
      for (let position = 0; position < items.length; position += 1) {
        const failure = this.item(collection, items[position], position);
        if (failure !== null) return failure;
      }
    }
    return this.relationships(sections);
  }

  private item(collection: Collection, item: unknown, position: number): BackupGateFailure | null {
    const where = (rel: string): string =>
      rel === '' ? `${collection.path}[]` : `${collection.path}[].${rel}`;
    const base = { itemType: collection.type, position };
    if (!isPlainObject(item)) {
      return { kind: 'identifier', field: where(''), itemId: null, ...base, reason: 'malformed' };
    }
    let itemId: string | null = null;
    const pub = collection.publicId;
    if (pub !== null) {
      const candidate = own(item, pub.path);
      if (BACKUP_IDENTIFIER_VALIDATORS[pub.kind](candidate)) itemId = candidate as string;
    }
    const refuse = (
      field: string,
      reason: 'format' | 'missing' | 'malformed',
    ): BackupGateFailure => ({
      kind: 'identifier',
      field,
      itemId,
      ...base,
      reason,
    });
    // Required identifier fields cannot be omitted; optional ones may be.
    for (const [path, rule] of Object.entries(collection.ids)) {
      if (!isPresent(item, path.split('.'), rule.optional === true)) {
        return refuse(where(path), 'missing');
      }
    }
    const primaryRule = collection.ids[collection.primary];
    if (
      primaryRule === undefined ||
      !BACKUP_IDENTIFIER_VALIDATORS[primaryRule.kind](own(item, collection.primary))
    ) {
      return refuse(where(collection.primary), 'format');
    }
    for (const name of collection.sortStrings) {
      const sortValue = own(item, name);
      if (typeof sortValue !== 'string' || sortValue === '') {
        return refuse(where(name), 'malformed');
      }
    }
    return this.walk(item, '', collection, itemId, base);
  }

  private walk(
    value: unknown,
    rel: string,
    collection: Collection,
    itemId: string | null,
    base: { itemType: ItemType; position: number },
  ): BackupGateFailure | null {
    const field = (): string =>
      rel === '' ? `${collection.path}[]` : `${collection.path}[].${rel}`;
    const rule = Object.hasOwn(collection.ids, rel) ? collection.ids[rel] : undefined;
    const bad = (): BackupGateFailure => ({
      kind: 'identifier',
      field: field(),
      itemId,
      ...base,
      reason: 'format',
    });
    // An identifier path holds exactly one string or null. Any object, array, number, or boolean there
    // is refused as a format failure, so no structure can take the place of an approved identifier.
    if (rule !== undefined && value !== null && typeof value !== 'string') return bad();
    if (typeof value === 'string') {
      if (rule !== undefined) return BACKUP_IDENTIFIER_VALIDATORS[rule.kind](value) ? null : bad();
      const hit = this.hit(value);
      return hit === null ? null : { kind: 'privacy', field: field(), itemId, ...base, ...hit };
    }
    if (value === null) return rule !== undefined && rule.nullable !== true ? bad() : null;
    if (Array.isArray(value)) {
      for (const child of value as unknown[]) {
        const failure = this.walk(child, `${rel}[]`, collection, itemId, base);
        if (failure !== null) return failure;
      }
      return null;
    }
    if (isPlainObject(value)) {
      for (const key of Object.keys(value)) {
        // Every key is screened. Only a trusted, unmatched name is shown; anything else is "{key}".
        const hit = this.hit(key);
        const segment = hit === null && TRUSTED_FIELD_NAMES.has(key) ? key : '{key}';
        const childRel = rel === '' ? segment : `${rel}.${segment}`;
        if (hit !== null) {
          return {
            kind: 'privacy',
            field: `${collection.path}[].${childRel}`,
            itemId,
            ...base,
            ...hit,
          };
        }
        const failure = this.walk(value[key], childRel, collection, itemId, base);
        if (failure !== null) return failure;
      }
      return null;
    }
    // A number or boolean at an identifier path is not an identifier. Any other value (undefined,
    // function, bigint, ...) is refused later, when the canonical JSON is built.
    return rule !== undefined && (typeof value === 'number' || typeof value === 'boolean')
      ? bad()
      : null;
  }

  /**
   * Each Import_Batch names an Import_Report of this backup that names the same Batch_ID. This is
   * the only relationship checked here. Candidate_Pair and Decision_Entry identifiers are checked
   * for their format only; no consistency between them is claimed (that is the restore check).
   */
  private relationships(sections: BackupSections): BackupGateFailure | null {
    const batchOfReport = new Map<string, unknown>();
    for (const report of sections.ruleOutput.importReports) {
      batchOfReport.set(report.reportId, report.batchId);
    }
    const batches = sections.sourceData.batches;
    for (let position = 0; position < batches.length; position += 1) {
      const batch = batches[position];
      if (batch === undefined) continue;
      if (batchOfReport.get(batch.importReportId) !== batch.batchId) {
        return {
          kind: 'identifier',
          field: 'sourceData.batches[].importReportId',
          itemId: null,
          itemType: 'batch',
          position,
          reason: 'relationship',
        };
      }
    }
    return null;
  }
}

/**
 * Checks the whole backup. Returns the first failure, or null when every required identifier is
 * present with its exact format, every other text and every key has no strong or weak privacy
 * match, every sort key is a non-empty string, and every Import_Batch points at its Import_Report.
 */
export function screenBackupSections(sections: BackupSections): BackupGateFailure | null {
  return new Gate().run(sections);
}

/**
 * Restore (task 22.1): every item that fails the same gate as the export, one failure per item, at
 * most max. Uses the same rules and the same refusal fields as screenBackupSections; nothing is
 * redacted. The Import_Batch to Import_Report link is checked by the restore reference stage, which
 * also accepts a report that is already in the Local_Store.
 */
export function screenBackupSectionsAll(
  sections: BackupSections,
  max: number,
): BackupGateFailure[] {
  return new Gate().runAll(sections, max);
}
