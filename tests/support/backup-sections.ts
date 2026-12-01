// A small, valid, production-shaped BackupSections value for the backup gate and format tests
// (task 21.1). One item of each of the ten item types, with identifiers in their exact formats.
// Items hold only the fields the tests need; they are cast because the gate and the format code
// never rely on the other fields. All text is invented and matches no privacy pattern.
import type { BackupSections } from '../../src/core/backup/index.ts';

export const T0 = '2026-11-02T14:05:09.123Z';
const tail = (n: number): string => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
export const REC1 = `rec_${tail(1)}`;
export const REC2 = `rec_${tail(2)}`;
export const BAT1 = `bat_${tail(1)}`;
export const REP1 = `rep_${tail(1)}`;
export const FND1 = `fnd_${tail(1)}`;
export const FND2 = `fnd_${tail(2)}`;
export const VAL1 = `val_${tail(1)}`;
export const RUN1 = `run_${tail(1)}`;
export const DEC1 = `dec_${tail(1)}`;
export const COM1 = `com_${tail(1)}`;
export const CFG1 = 'cfg_0123456789abcdef';
export const SEV1 = 'sev_0123456789abcdef';
export const PAIR1 = `${REC1}|${REC2}`;

const sv = (text: string) => ({ text, blank: false, explicitUnknown: false, redacted: false });

export function validSections(): BackupSections {
  const sections = {
    sourceData: {
      batches: [
        {
          batchId: BAT1,
          fileName: 'synthetic-demo-cases.csv',
          importedAt: T0,
          storedCaseCount: 1,
          importReportId: REP1,
        },
      ],
      cases: [
        {
          recordId: REC1,
          caseReference: sv('SYN-0001'),
          batchId: BAT1,
          importedAt: T0,
          rowNumber: 1,
          source: {
            narrative: sv('Synthetic narrative text.'),
            patient: { age: sv('45') },
            suspects: [{ name: sv('Drug alpha') }],
            events: [{ term: sv('headache') }],
          },
          normalizations: [{ field: 'age', sourceText: '45', normalized: 45, method: 'integer' }],
        },
      ],
    },
    ruleOutput: {
      importReports: [
        {
          reportId: REP1,
          createdAt: T0,
          fileName: 'synthetic-demo-cases.csv',
          batchId: BAT1,
          referenceDate: '2026-11-02',
          severityConfigurationId: SEV1,
          severityConfiguration: { 'BLANK-DOSE': 'Warning' },
          structuralRejections: [],
          counts: {
            rowsRead: 1,
            casesStored: 1,
            casesRejected: 0,
            rowsUnparseable: 0,
            findingsBySeverity: { Error: 0, Warning: 1, Information: 0 },
          },
          rowFindings: [
            {
              findingId: FND2,
              validationRunId: null,
              recordId: REC1,
              rowNumber: 1,
              caseReference: 'SYN-0001',
              ruleId: 'BLANK-DOSE',
              severity: 'Warning',
              field: 'dose',
              message: 'The dose is blank.',
              source: 'Rule output',
            },
          ],
          notice: 'Synthetic demonstration data only.',
        },
      ],
      validationRuns: [
        {
          validationRunId: VAL1,
          createdAt: T0,
          referenceDate: '2026-11-02',
          severityConfigurationId: SEV1,
          severityConfiguration: { 'BLANK-DOSE': 'Warning' },
          recordIds: [REC1, REC2],
        },
      ],
      findings: [
        {
          findingId: FND1,
          validationRunId: VAL1,
          recordId: REC1,
          rowNumber: 1,
          caseReference: 'SYN-0001',
          ruleId: 'BLANK-DOSE',
          severity: 'Warning',
          field: 'dose',
          message: 'The dose is blank.',
          source: 'Rule output',
        },
      ],
      screeningConfigs: [
        {
          configurationVersion: CFG1,
          config: {
            schemaVersion: 1,
            label: 'Demonstration defaults 1 (unvalidated)',
            signals: { caseReference: { weight: 10 } },
          },
        },
      ],
      screeningRuns: [
        {
          screeningRunId: RUN1,
          scopeKind: 'batch',
          batchId: BAT1,
          recordIdsScreened: [REC1, REC2],
          newRecordIds: [REC1],
          pairsCompared: 1,
          expectedPairs: 1,
          candidateCount: 1,
          startedAt: T0,
          finishedAt: T0,
          configurationVersion: CFG1,
          screenerVersion: 'screener-1',
          normalizationVersion: 'norm-1',
        },
      ],
      candidatePairs: [
        {
          kind: 'candidate',
          runId: RUN1,
          pairKey: PAIR1,
          lowerId: REC1,
          higherId: REC2,
          relationship: 'same-import',
          signals: [],
          score: { contributionsTenths: { caseReference: 100 }, similarityTenths: 100 },
          band: 'low',
          uncappedBand: 'low',
          appliedCaps: [],
          limitedInformation: false,
          listed: true,
          conflictRetention: false,
          sharedReference: false,
          explanation: {
            label: 'Rule output',
            supporting: [],
            conflicting: { conflicts: [], differences: [] },
            notCompared: [],
            notes: ['Fixed note.'],
            caps: [],
          },
          configurationVersion: CFG1,
          screenerVersion: 'screener-1',
          normalizationVersion: 'norm-1',
          runFinishedAt: T0,
        },
      ],
    },
    humanComments: {
      reviewerComments: [
        {
          commentId: COM1,
          recordId: REC1,
          reviewerName: 'Reviewer A (demo)',
          roleLabel: 'drug safety physician',
          text: 'Synthetic note for practice.',
          redacted: false,
          recordedAt: T0,
          label: 'Human comment',
        },
      ],
    },
    reviewDispositions: {
      decisionEntries: [
        {
          decisionEntryId: DEC1,
          pairKey: PAIR1,
          recordIds: [REC1, REC2],
          caseReferences: ['SYN-0001', 'SYN-0002'],
          disposition: 'Potential duplicate',
          rationale: 'Synthetic rationale for practice.',
          reviewerIdentity: 'Reviewer B (demo), drug safety physician',
          recordedAt: T0,
          screeningRunId: RUN1,
          similarityTenths: 900,
          band: 'high',
          configurationVersion: CFG1,
          signalOutcomes: { caseReference: 'Exact_Match' },
          screenerVersion: 'screener-1',
          normalizationVersion: 'norm-1',
        },
      ],
    },
    aiSuggestions: [],
    humanDecisions: [],
  };
  return sections as unknown as BackupSections;
}

/** The sections as a mutable plain object, for tests that plant or remove values. */
export function mutableSections(): Record<string, Record<string, Record<string, unknown>[]>> {
  return validSections() as unknown as Record<string, Record<string, Record<string, unknown>[]>>;
}
