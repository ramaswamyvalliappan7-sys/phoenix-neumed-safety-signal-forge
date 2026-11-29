// Read-only access to stored ValidationRuns for the Validation page (task 13.2; design 4,
// "Data Models"; INT-6.13).
//
// The reader only reads. It never calls runWrite, never opens a read-write transaction, and
// never asks for writer access, so it works the same in a Writer_Tab and a Read_Only_Tab.
// Every stored run is listed with its stored Reference_Date, Severity_Configuration
// identifier, covered Record_IDs, and the number of stored Findings that name it. Runs are
// never merged. Order: creation timestamp ascending, then ValidationRun_ID (the order of the
// by_createdAt index, which case-reader.ts also uses to find the latest run of a record).
import type { Severity, ValidationRun } from '../core/types.ts';
import {
  findingsByValidationRunId,
  listStoredCases,
  listValidationRuns,
  type PnssfDatabase,
} from '../storage/index.ts';

export interface ValidationRunSummary {
  run: ValidationRun;
  findingCount: number;
  findingsBySeverity: Record<Severity, number>;
}

export interface ValidationOverview {
  runs: ValidationRunSummary[];
  /** Every stored record, counted once by Record_ID. */
  caseCount: number;
}

export interface ValidationRunReader {
  readOverview(): Promise<ValidationOverview>;
}

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** Creation timestamp ascending, then ValidationRun_ID. */
export function compareValidationRuns(a: ValidationRun, b: ValidationRun): number {
  return compareText(a.createdAt, b.createdAt) || compareText(a.validationRunId, b.validationRunId);
}

export function createValidationRunReader(deps: {
  openDatabase: () => Promise<PnssfDatabase>;
}): ValidationRunReader {
  return Object.freeze({
    async readOverview(): Promise<ValidationOverview> {
      const db = await deps.openDatabase();
      const cases = await listStoredCases(db);
      const runs = [...(await listValidationRuns(db))].sort(compareValidationRuns);
      const summaries = await Promise.all(
        runs.map(async (run): Promise<ValidationRunSummary> => {
          const findings = await findingsByValidationRunId(db, run.validationRunId);
          const counts: Record<Severity, number> = { Error: 0, Warning: 0, Information: 0 };
          for (const finding of findings) counts[finding.severity] += 1;
          return { run, findingCount: findings.length, findingsBySeverity: counts };
        }),
      );
      return { runs: summaries, caseCount: new Set(cases.map((c) => c.recordId)).size };
    },
  });
}
