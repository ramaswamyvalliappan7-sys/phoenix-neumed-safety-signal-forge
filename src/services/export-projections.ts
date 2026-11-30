// Builds the rows of each export from one ExportSnapshot (task 20.1; design 10; ADS-18.10).
//
// Only the documented columns of src/core/exports/columns.ts are produced. Source_Data other than
// the Case_Reference, narratives, Case_File names, Import_Reports, and flagged values are never
// read into a row. Nothing is invented: a value that cannot be taken from a stored record makes
// the builder throw ExportProjectionError, and the export is refused.
//
// Historical fidelity: a Decision_History row uses only its own Decision_Entry (stored score,
// band, Configuration_Version, Case_References). The Candidate_List uses the stored Candidate_Pair
// of the current list (Decision D8, selectCurrentPairs) and the stored configuration of its own
// Configuration_Version.
import { canonicalJson } from '../core/canonical-json.ts';
import { chronologicalComments } from '../core/comments/index.ts';
import { SIGNAL_IDS } from '../core/config/index.ts';
import { chronologicalEntries, currentDisposition } from '../core/decisions/index.ts';
import {
  BATCH_UNKNOWN_TEXT,
  CONTRIBUTION_COLUMN_PREFIX,
  NOT_YET_REVIEWED_TEXT,
  NO_TEXT,
  OUTCOME_COLUMN_PREFIX,
  YES_TEXT,
  pointsCell,
  tenthsCell,
  type ProjectionRow,
} from '../core/exports/index.ts';
import { isAccepted as isCompleteStoredRun, rankCandidates } from '../core/screening/index.ts';
import type {
  DecisionEntry,
  IsoUtc,
  PairKey,
  RecordId,
  ScreeningRun,
  StoredCase,
  StoredScreeningConfig,
  ValidationRun,
} from '../core/types.ts';
import { selectCurrentPairs } from './candidate-reader.ts';
import type { ExportStoreRows } from './export-snapshot.ts';

export type ExportProjectionFailure = 'projection-failed' | 'provenance-missing';

/** Thrown when a row cannot be built without inventing or dropping a value. It carries no data. */
export class ExportProjectionError extends Error {
  readonly reason: ExportProjectionFailure;
  constructor(reason: ExportProjectionFailure) {
    super(
      reason === 'projection-failed'
        ? 'The export data could not be assembled from the stored records.'
        : 'A stored setting that the export needs is missing.',
    );
    this.name = 'ExportProjectionError';
    this.reason = reason;
  }
}

export interface ExportContext {
  /** The export time, taken after the snapshot was read. */
  generatedAt: IsoUtc;
  /** The latest ValidationRun of the snapshot, or null when none exists. */
  latestValidationRun: ValidationRun | null;
}

export interface BuiltRows {
  rows: ProjectionRow[];
  /** Distinct Configuration_Versions of the rows, sorted (screening exports only). */
  configurationVersions: string[];
  /** Candidate_List only: the version of the latest complete run, for a file with no rows. */
  fallbackConfigurationVersion: string | null;
}

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function distinctSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareText);
}

function failProjection(): never {
  throw new ExportProjectionError('projection-failed');
}

function configsByVersion(
  configs: readonly StoredScreeningConfig[],
): Map<string, StoredScreeningConfig> {
  return new Map(configs.map((stored) => [stored.configurationVersion, stored]));
}

/**
 * The band label as written in the stored configuration of the row's own Configuration_Version.
 * A missing configuration, or a band that the configuration does not define, cannot be verified,
 * so the export is refused; the raw band identifier is never shown as if it were a label.
 */
function bandLabel(config: StoredScreeningConfig | undefined, bandId: string): string {
  const label = config?.config.bands.find((band) => band.id === bandId)?.label;
  if (label === undefined) throw new ExportProjectionError('provenance-missing');
  return label;
}

/** The Configuration_Version of the latest completed Screening_Run, or null when none exists. */
function latestCompleteRunVersion(runs: readonly ScreeningRun[]): string | null {
  const complete = runs
    .filter(isCompleteStoredRun)
    .sort(
      (a, b) =>
        compareText(a.finishedAt, b.finishedAt) || compareText(a.screeningRunId, b.screeningRunId),
    );
  return complete.at(-1)?.configurationVersion ?? null;
}

function caseOf(cases: ReadonlyMap<RecordId, StoredCase>, id: RecordId): StoredCase {
  return cases.get(id) ?? failProjection();
}

/** Validation_Report_Export: one row per Finding of the latest ValidationRun (INT-7.3). */
export function buildValidationReportRows(
  data: Pick<ExportStoreRows, 'findings'>,
  context: ExportContext,
): BuiltRows {
  const run = context.latestValidationRun;
  const findings =
    run === null
      ? []
      : data.findings
          .filter((finding) => finding.validationRunId === run.validationRunId)
          .sort(
            (a, b) =>
              compareText(a.recordId ?? '', b.recordId ?? '') ||
              compareText(a.ruleId, b.ruleId) ||
              compareText(a.field, b.field) ||
              compareText(a.findingId, b.findingId),
          );
  const rows = findings.map((finding): ProjectionRow => {
    if (run === null || finding.recordId === null) return failProjection();
    return {
      rowId: finding.recordId,
      refusalId: finding.recordId,
      cells: {
        record_id: finding.recordId,
        case_reference: finding.caseReference ?? '',
        rule_id: finding.ruleId,
        severity: finding.severity,
        field: finding.field,
        message: finding.message,
        source: finding.source,
        reference_date: run.referenceDate,
        generated_at: context.generatedAt,
        severity_configuration: canonicalJson(run.severityConfiguration),
      },
    };
  });
  return { rows, configurationVersions: [], fallbackConfigurationVersion: null };
}

/** Candidate_List: one row per Candidate_Pair of the current list, in ranking order. */
export function buildCandidateListRows(
  data: Pick<
    ExportStoreRows,
    'screeningRuns' | 'candidatePairs' | 'cases' | 'decisionEntries' | 'screeningConfigs'
  >,
  context: ExportContext,
): BuiltRows {
  // selectCurrentPairs expects runs oldest first, the order of the by_finishedAt index.
  const runs: ScreeningRun[] = [...data.screeningRuns].sort(
    (a, b) =>
      compareText(a.finishedAt, b.finishedAt) || compareText(a.screeningRunId, b.screeningRunId),
  );
  const selected = selectCurrentPairs(runs, data.candidatePairs);
  const ranked = rankCandidates(selected.map((entry) => entry.pair));
  const cases = new Map(data.cases.map((c) => [c.recordId, c]));
  const configs = configsByVersion(data.screeningConfigs);
  const entriesByKey = new Map<PairKey, DecisionEntry[]>();
  for (const entry of data.decisionEntries) {
    entriesByKey.set(entry.pairKey, [...(entriesByKey.get(entry.pairKey) ?? []), entry]);
  }
  const rows = ranked.map((pair): ProjectionRow => {
    const config = configs.get(pair.configurationVersion);
    if (config === undefined) throw new ExportProjectionError('provenance-missing');
    const a = caseOf(cases, pair.lowerId);
    const b = caseOf(cases, pair.higherId);
    const cells: Record<string, string | number> = {
      pair_key: pair.pairKey,
      lower_record_id: pair.lowerId,
      higher_record_id: pair.higherId,
      case_reference_a: a.caseReference.text,
      case_reference_b: b.caseReference.text,
      batch_id_a: a.batchId ?? BATCH_UNKNOWN_TEXT,
      batch_id_b: b.batchId ?? BATCH_UNKNOWN_TEXT,
      pair_relationship: pair.relationship,
      similarity_band: bandLabel(config, pair.band),
      similarity_score: tenthsCell(pair.score.similarityTenths),
      pre_penalty_score: tenthsCell(pair.score.prePenaltyTenths),
      evidence_coverage: pointsCell(pair.score.coverage),
      reporting_threshold: pointsCell(config.config.reportingThreshold),
      limited_information: pair.limitedInformation ? YES_TEXT : NO_TEXT,
      conflict_retention: pair.conflictRetention ? YES_TEXT : NO_TEXT,
      current_disposition:
        currentDisposition(entriesByKey.get(pair.pairKey) ?? [])?.disposition ??
        NOT_YET_REVIEWED_TEXT,
      screening_run_id: pair.runId,
      configuration_version: pair.configurationVersion,
      generated_at: context.generatedAt,
    };
    for (const signal of SIGNAL_IDS) {
      const results = pair.signals.filter((result) => result.signal === signal);
      const only = results[0];
      if (results.length !== 1 || only === undefined) return failProjection();
      cells[`${OUTCOME_COLUMN_PREFIX}${signal}`] = only.outcome;
      cells[`${CONTRIBUTION_COLUMN_PREFIX}${signal}`] = tenthsCell(
        pair.score.contributionsTenths[signal],
      );
    }
    return {
      rowId: pair.pairKey,
      // Privacy refusals show a Record_ID: record A (the lower one) or record B (the higher one) for
      // the fields of that record, and the lower Record_ID for the pair-level fields (ADS-18.7).
      refusalId: pair.lowerId,
      refusalIdByColumn: {
        case_reference_a: pair.lowerId,
        batch_id_a: pair.lowerId,
        case_reference_b: pair.higherId,
        batch_id_b: pair.higherId,
      },
      cells,
    };
  });
  return {
    rows,
    configurationVersions: distinctSorted(ranked.map((pair) => pair.configurationVersion)),
    fallbackConfigurationVersion: latestCompleteRunVersion(runs),
  };
}

/** Decision_History: one row per Decision_Entry, from the entry's own stored evidence. */
export function buildDecisionHistoryRows(
  data: Pick<ExportStoreRows, 'decisionEntries' | 'screeningConfigs' | 'screeningRuns'>,
): BuiltRows {
  const configs = configsByVersion(data.screeningConfigs);
  const entries = chronologicalEntries([...data.decisionEntries]);
  const rows = entries.map((entry): ProjectionRow => ({
    rowId: entry.decisionEntryId,
    refusalId: entry.decisionEntryId,
    cells: {
      decision_entry_id: entry.decisionEntryId,
      pair_key: entry.pairKey,
      record_id_a: entry.recordIds[0],
      record_id_b: entry.recordIds[1],
      case_reference_a: entry.caseReferences[0],
      case_reference_b: entry.caseReferences[1],
      disposition: entry.disposition,
      reviewer_identity: entry.reviewerIdentity,
      rationale: entry.rationale,
      recorded_at: entry.recordedAt,
      screening_run_id: entry.screeningRunId,
      similarity_band: bandLabel(configs.get(entry.configurationVersion), entry.band),
      similarity_score: tenthsCell(entry.similarityTenths),
      configuration_version: entry.configurationVersion,
    },
  }));
  return {
    rows,
    configurationVersions: distinctSorted(entries.map((entry) => entry.configurationVersion)),
    // An empty Decision_History does not mean that no Screening_Run exists.
    fallbackConfigurationVersion: latestCompleteRunVersion(data.screeningRuns),
  };
}

/** Reviewer_Comments (only after the explicit opt-in): one row per stored comment. */
export function buildReviewerCommentRows(
  data: Pick<ExportStoreRows, 'reviewerComments' | 'cases'>,
): BuiltRows {
  const cases = new Map(data.cases.map((c) => [c.recordId, c]));
  const rows = chronologicalComments(data.reviewerComments).map((comment): ProjectionRow => ({
    rowId: comment.commentId,
    refusalId: comment.recordId,
    cells: {
      comment_id: comment.commentId,
      record_id: comment.recordId,
      case_reference: caseOf(cases, comment.recordId).caseReference.text,
      reviewer_name: comment.reviewerName,
      role_label: comment.roleLabel,
      recorded_at: comment.recordedAt,
      comment: comment.text,
      label: comment.label,
    },
  }));
  return { rows, configurationVersions: [], fallbackConfigurationVersion: null };
}
