// ValidationService: "Run validation on all cases" (task 13.2; design 4, 8.2, "Data Models";
// INT-6.1, INT-6.2, INT-6.13).
//
// Steps, all in this browser tab (nothing is uploaded or sent anywhere):
// 1. The stated Reference_Date and the validation configuration are checked first. A
//    refused run reads no case and stores nothing. Today's date is never substituted.
// 2. If no case is stored, the run is refused and nothing is stored.
// 3. One runWrite call with WriteKind 'validation-run'. Inside its preparation step (outside
//    any write transaction): the Severity_Configuration identifier is hashed, every stored
//    case is read, and the accepted pure validateCase applies every case rule to every
//    case with the stated Reference_Date. The new ValidationRun gets its own identifier and
//    timestamp and records the Reference_Date, the Severity_Configuration that was applied,
//    and the Record_ID of every case it covered. Each Finding carries the run's identifier
//    and its Record_ID.
// 4. runWrite commits the run and its Findings together or nothing (T2). It checks the
//    writer role before it starts and again immediately before T2, and refuses the write as
//    stale if any other write committed after it started, so the run always covers exactly
//    the cases stored when it was prepared.
//
// Append-only. A run only adds a new ValidationRun and new Findings. Earlier runs, their
// Findings, the import-time Findings, cases, batches, screening results, and Decision_Entries
// are never changed or removed. Which Findings the Case list shows is decided when reading
// (case-reader.ts): the import-time Findings plus the Findings of the latest run that
// covered the record.
//
// Scope. Only the deterministic validation rules run here. The import-time rules
// (IMPORT-DUP-REFERENCE, PRIVACY-WEAK-REDACTED, NORMALIZATION-FAILED) are recorded only at
// import and are not repeated. No duplicate-screening score, AI model, or external service
// is used. "committed" is returned only after runWrite reports that T2 completed.
//
// Refusals return a stable reason only; the page shows the approved text for it.
import { canonicalJson } from '../core/canonical-json.ts';
import type {
  Clock,
  Finding,
  Hasher,
  IdGenerator,
  IsoDate,
  Severity,
  StoredCase,
  ValidationRun,
  ValidationRunId,
  WriteResult,
} from '../core/types.ts';
import {
  DEFAULT_VALIDATION_CONFIG_FILE,
  checkValidationConfigFile,
  createValidationConfig,
  type ValidationConfigFile,
} from '../core/validation/config.ts';
import { validateCase } from '../core/validation/validate-case.ts';
import {
  PreparationCancelled,
  PreparationFailed,
  listStoredCases,
  type PnssfDatabase,
  type RunWrite,
} from '../storage/index.ts';
import { isReferenceDate } from './import-service.ts';

export interface ValidationServiceDependencies {
  db: PnssfDatabase;
  /** runWrite created with the WriterCoordinator of this tab (design 8.1, 8.2). */
  runWrite: RunWrite;
  clock: Clock;
  ids: IdGenerator;
  hasher: Hasher;
  /** Defaults to the bundled demonstration configuration; re-checked on creation. */
  validationConfigFile?: ValidationConfigFile;
}

export interface ValidationRequest {
  /** The Reference_Date stated for this run, YYYY-MM-DD. */
  referenceDate: IsoDate;
  /** Cancels the run while it is being prepared (runWrite's cancellation path). */
  signal?: AbortSignal;
}

/** What a validation run stored, or would have stored. */
export interface ValidationSummary {
  run: ValidationRun;
  caseCount: number;
  findingCount: number;
  findingsBySeverity: Record<Severity, number>;
}

export type ValidationRefusalReason =
  'invalid-reference-date' | 'invalid-configuration' | 'no-cases';

type NotCommitted = Exclude<WriteResult<ValidationSummary>, { kind: 'committed' }>;

export type ValidationOutcome =
  | ({ kind: 'committed'; revision: number; notified: boolean } & ValidationSummary)
  | {
      kind: 'not-saved';
      /** runWrite's result; its message is privacy-neutral and states that nothing was saved. */
      write: NotCommitted;
    }
  | { kind: 'refused'; reason: ValidationRefusalReason };

export interface ValidationService {
  validateAllCases(request: ValidationRequest): Promise<ValidationOutcome>;
}

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function countBySeverity(findings: readonly Finding[]): Record<Severity, number> {
  const counts: Record<Severity, number> = { Error: 0, Warning: 0, Information: 0 };
  for (const finding of findings) counts[finding.severity] += 1;
  return counts;
}

/** The same configuration check as the ImportService (import-service.ts). */
function checkConfigFile(file: ValidationConfigFile): ValidationConfigFile | null {
  const checked = checkValidationConfigFile(file);
  if (!checked.ok) return null;
  // validateCase reads the controlled-value lists of the bundled file, so a configuration
  // with different lists would be recorded but not applied; it is refused instead.
  if (
    canonicalJson(checked.file.controlledValues) !==
    canonicalJson(DEFAULT_VALIDATION_CONFIG_FILE.controlledValues)
  ) {
    return null;
  }
  return checked.file;
}

/** Creates the ValidationService for one tab. */
export function createValidationService(deps: ValidationServiceDependencies): ValidationService {
  const configFile = checkConfigFile(deps.validationConfigFile ?? DEFAULT_VALIDATION_CONFIG_FILE);

  async function validateAllCases(request: ValidationRequest): Promise<ValidationOutcome> {
    const { referenceDate, signal } = request;
    const cancelled = (): boolean => signal?.aborted === true;
    if (!isReferenceDate(referenceDate)) {
      return { kind: 'refused', reason: 'invalid-reference-date' };
    }
    if (configFile === null) return { kind: 'refused', reason: 'invalid-configuration' };
    // Read only: no write transaction and no operation marker for a run that cannot start.
    if ((await listStoredCases(deps.db)).length === 0) {
      return { kind: 'refused', reason: 'no-cases' };
    }

    const write = await deps.runWrite<ValidationSummary>('validation-run', async () => {
      // The same object supplies the severities applied by validateCase, the stored
      // Severity_Configuration snapshot, and the identifier hashed from that snapshot.
      const config = await createValidationConfig(configFile, deps.hasher);
      if (cancelled()) throw new PreparationCancelled();
      // Read after runWrite recorded its start revision: a write committed by anyone after
      // that makes T2 refuse this run as stale, so the run covers exactly these cases.
      const cases: StoredCase[] = (await listStoredCases(deps.db)).sort((a, b) =>
        compareText(a.recordId, b.recordId),
      );
      // Cases are never deleted, so this cannot happen after the check above.
      if (cases.length === 0) throw new PreparationFailed('unknown');
      if (cancelled()) throw new PreparationCancelled();
      const createdAt = deps.clock.nowUtc();
      const validationRunId: ValidationRunId = deps.ids.next('val');
      const findings: Finding[] = cases.flatMap((stored) =>
        validateCase(stored, config, referenceDate).map((draft): Finding => ({
          findingId: deps.ids.next('fnd'),
          validationRunId,
          ...draft,
        })),
      );
      const run: ValidationRun = {
        validationRunId,
        createdAt,
        referenceDate,
        severityConfigurationId: config.severityConfigurationId,
        severityConfiguration: { ...config.severities },
        recordIds: cases.map((stored) => stored.recordId),
      };
      const adds: { store: 'validationRuns' | 'findings'; items: unknown[] }[] = [
        { store: 'validationRuns', items: [run] },
      ];
      if (findings.length > 0) adds.push({ store: 'findings', items: findings });
      return {
        kind: 'validation-run',
        adds,
        result: {
          run,
          caseCount: cases.length,
          findingCount: findings.length,
          findingsBySeverity: countBySeverity(findings),
        },
      };
    });

    if (write.kind === 'committed') {
      return {
        kind: 'committed',
        revision: write.revision,
        notified: write.notified,
        ...write.result,
      };
    }
    return { kind: 'not-saved', write };
  }

  return Object.freeze({ validateAllCases });
}
