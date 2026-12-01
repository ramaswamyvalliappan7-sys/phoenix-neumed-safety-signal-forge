// Backup_Validator (task 22.1; design 9.2 steps 1 to 8; ADS-17.10, ADS-19.1 to ADS-19.4, ADS-19.8).
//
// Stages run in this order and a failure stops the pipeline; the problems of the failing stage are
// all collected (up to MAX_LISTED_PROBLEMS) and returned as one refusal:
//  size -> json -> schema -> version -> checksum -> counts -> store -> references -> privacy.
// The comparison with the Local_Store (id-conflict) belongs to planRestore (restore-plan.ts), which
// accepts only a ValidatedBackup produced here.
//
// The validator never writes anywhere, never redacts or rewrites content, and never puts an
// untrusted value in a message. Messages use fixed wording, trusted schema names, counts, and
// identifiers that passed an exact format check. Parse and schema library messages are never used.
//
// Known limitation: JSON.parse keeps the LAST value of a repeated object key. Exact duplicate-key
// detection would need a hand-written JSON parser, which is not used. The value the validator
// checks (and the checksum covers) is the value that would be restored, so nothing is hidden.
// The validator does NOT detect or reject duplicate keys in the original text, and makes no such claim.
import { canonicalJson } from '../canonical-json.ts';
import type { BackupFile, Hasher, ItemType, StoreSnapshotIndex } from '../types.ts';
import {
  BACKUP_FORMAT_VERSION,
  BACKUP_ITEM_TYPES,
  countBackupItems,
  effectiveBackupLimit,
  sha256OfCanonical,
  utf8ByteLength,
} from './format.ts';
import { BACKUP_COLLECTIONS, screenBackupSectionsAll } from './privacy.ts';
import { itemIdentity } from './restore-identity.ts';
import { BACKUP_FILE_SCHEMA, describeSchemaIssues, itemLabel } from './restore-schema.ts';
import type {
  RestoreProblem,
  RestoreProblemCode,
  RestoreRefusal,
  RestoreStage,
} from './restore-types.ts';

export const MAX_LISTED_PROBLEMS = 50;

export type BackupInput = string | Uint8Array | Blob;

export interface RestoreValidationDependencies {
  hasher: Hasher;
  /** Reads the existing Local_Store and its Store_Revision in one consistent read-only snapshot. */
  loadExisting: () => Promise<StoreSnapshotIndex>;
  /** True when the envelope passes verifyScreeningConfigEnvelope (validateConfig and version hash). */
  verifyConfigEnvelope: (envelope: unknown) => Promise<boolean>;
  /** May only lower the 20,000,000-byte limit. */
  maxBytes?: number;
}

/** A Backup_File that passed every validation stage against one snapshot of the Local_Store. */
export interface ValidatedBackup {
  readonly file: BackupFile;
  readonly snapshot: StoreSnapshotIndex;
}

export type BackupValidation = { ok: true; backup: ValidatedBackup } | RestoreRefusal;

/**
 * What was approved. The planner compares the file content and the existing-store snapshot with this
 * record, so an object that was changed after validation (nested records, section arrays, or the
 * snapshot maps, which Object.freeze cannot protect) is refused. The record is private to this module.
 */
interface Approval {
  sectionsText: string;
  snapshotText: string;
}
const approvals = new WeakMap<object, Approval>();
export function isValidatedBackup(value: unknown): value is ValidatedBackup {
  return typeof value === 'object' && value !== null && approvals.has(value);
}

/** The revision and every stored item (identity and exact canonical text), as one text. */
export function snapshotFingerprint(snapshot: StoreSnapshotIndex): string {
  return JSON.stringify([
    snapshot.storeRevision,
    BACKUP_ITEM_TYPES.map((type) => [type, [...snapshot.canonicalById[type].entries()]]),
  ]);
}

/** Which approved input changed since validation, or null. Never throws and never shows a value. */
export function alteredAfterValidation(
  backup: ValidatedBackup,
  existing: StoreSnapshotIndex,
): 'file' | 'snapshot' | null {
  const approval = approvals.get(backup);
  if (approval === undefined) return 'file';
  try {
    if (canonicalJson(backup.file.sections) !== approval.sectionsText) return 'file';
  } catch {
    return 'file';
  }
  try {
    if (snapshotFingerprint(existing) !== approval.snapshotText) return 'snapshot';
  } catch {
    return 'snapshot';
  }
  return null;
}

/** The usable Store_Revision rule: a safe integer of at least zero. No default is ever supplied. */
export function isUsableStoreRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export class ProblemList {
  readonly listed: RestoreProblem[] = [];
  total = 0;
  add(problem: RestoreProblem): void {
    this.total += 1;
    if (this.listed.length < MAX_LISTED_PROBLEMS) this.listed.push(problem);
  }
  get isEmpty(): boolean {
    return this.total === 0;
  }
}

export function refusal(stage: RestoreStage, problems: ProblemList): RestoreRefusal {
  const details = [...problems.listed];
  const truncated = problems.total > details.length;
  if (truncated) {
    details.push({ code: 'more-problems', message: 'More problems were found than are listed.' });
  }
  return { ok: false, stage, problems: details.map((d) => d.message), details, truncated };
}

export function singleRefusal(
  stage: RestoreStage,
  code: RestoreProblemCode,
  message: string,
): RestoreRefusal {
  const list = new ProblemList();
  list.add({ code, message });
  return refusal(stage, list);
}

function tooLarge(limit: number): RestoreRefusal {
  return singleRefusal(
    'size',
    'too-large',
    `The file is larger than the limit of ${limit.toLocaleString('en-US')} bytes. Nothing was stored.`,
  );
}

function itemsOf(file: BackupFile, type: ItemType): readonly unknown[] {
  const collection = BACKUP_COLLECTIONS.find((c) => c.type === type);
  return collection === undefined ? [] : collection.items(file.sections);
}

const UNEXPECTED_MESSAGE =
  'The backup could not be checked because of an unexpected problem. Nothing was stored.';

/**
 * Runs the stages. Every recoverable failure, including an unexpected exception, becomes a fixed,
 * value-free refusal at the stage that was running. No exception text, stack, or file content is
 * kept, and no plan exists for a refusal.
 */
export async function validateBackup(
  input: BackupInput,
  deps: RestoreValidationDependencies,
): Promise<BackupValidation> {
  const progress: { stage: RestoreStage } = { stage: 'size' };
  try {
    return await validatePipeline(input, deps, progress);
  } catch {
    return singleRefusal(progress.stage, 'unexpected-error', UNEXPECTED_MESSAGE);
  }
}

async function validatePipeline(
  input: BackupInput,
  deps: RestoreValidationDependencies,
  progress: { stage: RestoreStage },
): Promise<BackupValidation> {
  // 1. Size, in UTF-8 bytes.
  const limit = effectiveBackupLimit(deps.maxBytes);
  let text: string | null = null;
  let bytes: Uint8Array | null = null;
  if (typeof input === 'string') {
    // Each UTF-16 unit is at least one byte, so a longer string is certainly too large.
    if (input.length > limit || utf8ByteLength(input) > limit) return tooLarge(limit);
    text = input;
  } else if (input instanceof Uint8Array) {
    if (input.byteLength > limit) return tooLarge(limit);
    bytes = input;
  } else {
    if (input.size > limit) return tooLarge(limit);
    try {
      bytes = new Uint8Array(await input.arrayBuffer());
    } catch {
      return singleRefusal('json', 'unreadable', 'The file could not be read.');
    }
    if (bytes.byteLength > limit) return tooLarge(limit);
  }

  // 2. JSON.
  progress.stage = 'json';
  if (text === null) {
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
        bytes ?? new Uint8Array(),
      );
    } catch {
      return singleRefusal('json', 'not-utf8', 'The file is not valid UTF-8 text.');
    }
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return singleRefusal('json', 'not-json', 'The file is not valid JSON.');
  }

  // 3. Strict schema.
  progress.stage = 'schema';
  let schemaProblems: RestoreProblem[] = [];
  try {
    const result = BACKUP_FILE_SCHEMA.safeParse(parsed);
    if (!result.success) schemaProblems = describeSchemaIssues(result.error.issues);
  } catch {
    schemaProblems = [
      { code: 'schema', message: 'The structure of the file could not be checked.' },
    ];
  }
  if (schemaProblems.length > 0) {
    const list = new ProblemList();
    for (const problem of schemaProblems) list.add(problem);
    return refusal('schema', list);
  }
  // The parsed object itself is kept; the schema output (a copy) is discarded, so nothing is coerced.
  const file = parsed as BackupFile;

  // 4. Format version.
  progress.stage = 'version';
  if (file.formatVersion !== BACKUP_FORMAT_VERSION) {
    return singleRefusal(
      'version',
      'unsupported-version',
      `The backup format version ${file.formatVersion} is not supported. Only version ${BACKUP_FORMAT_VERSION} is supported.`,
    );
  }

  // 5. Checksum over the canonical JSON of the sections.
  progress.stage = 'checksum';
  let sectionsText: string;
  let checksum: string;
  try {
    sectionsText = canonicalJson(file.sections);
    checksum = await sha256OfCanonical(sectionsText, deps.hasher);
  } catch {
    return singleRefusal(
      'checksum',
      'checksum-failed',
      'The checksum of the file could not be computed.',
    );
  }
  if (checksum !== file.checksum.value) {
    return singleRefusal(
      'checksum',
      'checksum-mismatch',
      'The checksum does not match the content. The file may be damaged. The checksum detects accidental damage only.',
    );
  }

  // 6. Item counts.
  progress.stage = 'counts';
  const actual = countBackupItems(file.sections);
  const countProblems = new ProblemList();
  for (const type of BACKUP_ITEM_TYPES) {
    if (file.counts[type] !== actual[type]) {
      countProblems.add({
        code: 'count-mismatch',
        itemType: type,
        message: `The recorded count for ${itemLabel(type).toLowerCase()} items is ${file.counts[type]}, but the file holds ${actual[type]}.`,
      });
    }
  }
  if (!countProblems.isEmpty) return refusal('counts', countProblems);

  // 7. Existing Local_Store, read once, in one consistent snapshot.
  progress.stage = 'store';
  let snapshot: StoreSnapshotIndex;
  try {
    snapshot = await deps.loadExisting();
  } catch {
    return singleRefusal(
      'store',
      'store-unreadable',
      'The stored data could not be read, so the backup could not be checked against it.',
    );
  }
  if (!isUsableStoreRevision(snapshot.storeRevision)) {
    return singleRefusal(
      'store',
      'store-revision',
      'The stored data has no usable revision, so a restore cannot be planned.',
    );
  }

  const snapshotText = snapshotFingerprint(snapshot);

  // 8. References and identities.
  progress.stage = 'references';
  const references = await checkReferences(file, snapshot, deps);
  if (!references.isEmpty) return refusal('references', references);

  // 9. Privacy: any strong or weak match refuses the whole file. Nothing is redacted.
  progress.stage = 'privacy';
  const failures = screenBackupSectionsAll(file.sections, MAX_LISTED_PROBLEMS + 1);
  if (failures.length > 0) {
    const list = new ProblemList();
    for (const failure of failures) {
      const of = failure.itemId === null ? '' : ` of item ${failure.itemId}`;
      if (failure.kind === 'privacy') {
        list.add({
          code: 'privacy',
          field: failure.field,
          category: failure.category,
          strength: failure.strength,
          ...(failure.itemId === null ? {} : { id: failure.itemId }),
          message: `Field ${failure.field}${of} matches the ${failure.category} privacy pattern (${failure.strength} match).`,
        });
      } else {
        list.add({
          code: 'identifier',
          field: failure.field,
          ...(failure.itemId === null ? {} : { id: failure.itemId }),
          message: `Field ${failure.field}${of} has a missing or malformed identifier (${failure.reason}).`,
        });
      }
    }
    return refusal('privacy', list);
  }

  const backup: ValidatedBackup = Object.freeze({ file, snapshot });
  approvals.set(backup, { sectionsText, snapshotText });
  return { ok: true, backup };
}

function addReferrer(map: Map<string, Set<string>>, id: string, referrer: string): void {
  const set = map.get(id);
  if (set === undefined) map.set(id, new Set([referrer]));
  else set.add(referrer);
}

async function checkReferences(
  file: BackupFile,
  snapshot: StoreSnapshotIndex,
  deps: RestoreValidationDependencies,
): Promise<ProblemList> {
  const problems = new ProblemList();
  const stored = snapshot.canonicalById;

  // Duplicate identities inside the incoming file (not a conflict with the Local_Store).
  const inFile = {} as Record<ItemType, Set<string>>;
  for (const type of BACKUP_ITEM_TYPES) {
    const seen = new Set<string>();
    for (const item of itemsOf(file, type)) {
      const id = itemIdentity(type, item);
      if (id === null) continue; // the schema stage guarantees an identifier; defensive only
      if (seen.has(id)) {
        problems.add({
          code: 'duplicate-identity',
          itemType: type,
          id,
          message: `The identifier ${id} of a ${itemLabel(type).toLowerCase()} appears more than once in the file.`,
        });
      }
      seen.add(id);
    }
    inFile[type] = seen;
  }

  // Configuration envelopes: exact envelope, valid configuration, version matches the content.
  const validConfigs = new Set<string>();
  for (const envelope of file.sections.ruleOutput.screeningConfigs) {
    let verified = false;
    try {
      verified = await deps.verifyConfigEnvelope(envelope);
    } catch {
      // A failing verifier is a refusal: the configuration stays unverified and is never accepted.
    }
    if (verified) {
      validConfigs.add(envelope.configurationVersion);
    } else {
      problems.add({
        code: 'configuration-invalid',
        itemType: 'screeningConfig',
        id: envelope.configurationVersion,
        message: `The screening configuration ${envelope.configurationVersion} is not valid or does not match its version.`,
      });
    }
  }

  // Pair_Keys must match the two Record_IDs.
  for (const pair of file.sections.ruleOutput.candidatePairs) {
    if (!(pair.lowerId < pair.higherId) || pair.pairKey !== `${pair.lowerId}|${pair.higherId}`) {
      problems.add({
        code: 'pair-key-mismatch',
        itemType: 'candidatePair',
        id: pair.pairKey,
        message: `The Pair_Key ${pair.pairKey} of a candidate pair does not match its two Record_IDs.`,
      });
    }
  }
  for (const entry of file.sections.reviewDispositions.decisionEntries) {
    const [a, b] = entry.recordIds;
    if (!(a < b) || entry.pairKey !== `${a}|${b}`) {
      problems.add({
        code: 'pair-key-mismatch',
        itemType: 'decisionEntry',
        id: entry.decisionEntryId,
        message: `The Pair_Key of decision entry ${entry.decisionEntryId} does not match its two Record_IDs.`,
      });
    }
  }

  // Record_IDs (ADS-19.8), runs, and configurations must resolve in the file or the Local_Store.
  const records = new Map<string, Set<string>>();
  const runs = new Map<string, Set<string>>();
  const configs = new Map<string, Set<string>>();
  for (const pair of file.sections.ruleOutput.candidatePairs) {
    addReferrer(records, pair.lowerId, 'candidate pairs');
    addReferrer(records, pair.higherId, 'candidate pairs');
    addReferrer(runs, pair.runId, 'candidate pairs');
    addReferrer(configs, pair.configurationVersion, 'candidate pairs');
  }
  for (const entry of file.sections.reviewDispositions.decisionEntries) {
    for (const id of entry.recordIds) addReferrer(records, id, 'decision entries');
    addReferrer(runs, entry.screeningRunId, 'decision entries');
    addReferrer(configs, entry.configurationVersion, 'decision entries');
  }
  for (const comment of file.sections.humanComments.reviewerComments) {
    addReferrer(records, comment.recordId, 'reviewer comments');
  }
  for (const run of file.sections.ruleOutput.screeningRuns) {
    addReferrer(configs, run.configurationVersion, 'screening runs');
  }
  const referrers = (set: Set<string>): string => [...set].join(' and ');
  for (const [id, by] of records) {
    if (!inFile.case.has(id) && !stored.case.has(id)) {
      problems.add({
        code: 'missing-record',
        id,
        message: `Record_ID ${id} is referred to by ${referrers(by)} but is in neither the backup file nor the stored data.`,
      });
    }
  }
  for (const [id, by] of runs) {
    if (!inFile.screeningRun.has(id) && !stored.screeningRun.has(id)) {
      problems.add({
        code: 'missing-run',
        id,
        message: `Screening_Run_ID ${id} is referred to by ${referrers(by)} but is in neither the backup file nor the stored data.`,
      });
    }
  }
  for (const [id, by] of configs) {
    if (!validConfigs.has(id) && !stored.screeningConfig.has(id)) {
      problems.add({
        code: 'missing-configuration',
        id,
        message: `Configuration_Version ${id} is needed by ${referrers(by)} but no valid copy of it is in the backup file or the stored data.`,
      });
    }
  }

  // Each Import_Batch names its Import_Report, in the file (with the same Batch_ID) or the store.
  const reportBatch = new Map<string, unknown>();
  for (const report of file.sections.ruleOutput.importReports) {
    reportBatch.set(report.reportId, report.batchId);
  }
  for (const batch of file.sections.sourceData.batches) {
    if (reportBatch.has(batch.importReportId)) {
      if (reportBatch.get(batch.importReportId) !== batch.batchId) {
        problems.add({
          code: 'report-batch-mismatch',
          itemType: 'batch',
          id: batch.batchId,
          message: `Import batch ${batch.batchId} names an import report that belongs to a different batch.`,
        });
      }
    } else if (!stored.importReport.has(batch.importReportId)) {
      problems.add({
        code: 'missing-report',
        itemType: 'batch',
        id: batch.batchId,
        message: `Import batch ${batch.batchId} names an import report that is in neither the backup file nor the stored data.`,
      });
    }
  }
  return problems;
}
