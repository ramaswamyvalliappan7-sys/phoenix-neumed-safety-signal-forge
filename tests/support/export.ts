// Helpers and an invented fixture for the export tests (task 20.1). All data is synthetic.
//
// exportFixture stores three cases (with distinctive narrative, product, and file-name markers
// that must never appear in an export), one committed full Screening_Run, one Decision_Entry, one
// ValidationRun with findings (plus one import-time finding), and two Reviewer_Comments. It uses the
// real services and fake-indexeddb.
import type { ExportFile } from '../../src/core/exports/index.ts';
import type { Hasher, RecordId, StoredCase } from '../../src/core/types.ts';
import {
  createExportService,
  type ExportOutcome,
  type ExportService,
} from '../../src/services/export-service.ts';
import type { PnssfDatabase } from '../../src/storage/index.ts';
import { recId } from './candidate.ts';
import { commentForm, commentHarness } from './comments.ts';
import { createFixedStepClock, createRecordingHasher } from './fakes.ts';
import { parseCsvStrict, type ParsedCell } from './csv.ts';
import { RATIONALE_OK, reviewHarness } from './review.ts';
import { demoCase, screeningHarness, seedCases } from './screening.ts';
import {
  commit,
  finding,
  importBatch,
  importReport,
  sourceValue,
  validationRun,
  valId,
} from './storage.ts';

export const T_EXPORT = '2026-11-07T08:09:10.123Z';
export const T_EXPORT_STAMP = '20261107T080910123Z';

/** Text that lives only in excluded fields; it must never appear in any export. */
export const MARKERS = {
  narrative: 'zznarrativemarker unique sentence',
  suspect: 'zzsuspectmarker',
  fileName: 'zzbatchfile-marker.csv',
} as const;

export interface ExportHarness {
  service: ExportService;
  downloads: ExportFile[];
}

export function exportHarness(
  db: PnssfDatabase,
  options: { download?: (file: ExportFile) => void; hasher?: Hasher } = {},
): ExportHarness {
  const downloads: ExportFile[] = [];
  const service = createExportService({
    openDatabase: () => Promise.resolve(db),
    clock: createFixedStepClock(T_EXPORT, 0),
    hasher: options.hasher ?? createRecordingHasher(),
    download:
      options.download ??
      ((file) => {
        downloads.push(file);
      }),
  });
  return { service, downloads };
}

function marked(source: StoredCase): StoredCase {
  const copy = structuredClone(source);
  copy.source.narrative = sourceValue(MARKERS.narrative);
  const first = copy.source.suspects[0];
  if (first !== undefined) first.name = sourceValue(MARKERS.suspect);
  return copy;
}

export interface ExportFixture {
  cases: StoredCase[];
  ids: RecordId[];
  runId: string;
  pairKeys: string[];
}

export async function exportFixture(db: PnssfDatabase): Promise<ExportFixture> {
  const cases = [
    demoCase(recId(1), 'SYN-0001'),
    demoCase(recId(2), 'SYN-0002'),
    demoCase(recId(3), 'SYN-0003', 'other'),
  ].map(marked);
  await seedCases(db, cases);
  const screened = await screeningHarness(db).service.startFullScreeningRun();
  if (screened.kind !== 'committed') throw new Error(`fixture run not committed: ${screened.kind}`);
  const runId = screened.run.screeningRunId;
  const pairs = (await db.getAllFromIndex('candidatePairs', 'by_runId', runId)).sort((a, b) =>
    a.pairKey < b.pairKey ? -1 : 1,
  );
  const first = pairs[0];
  if (first === undefined) throw new Error('fixture run stored no Candidate_Pair');
  const reviewed = await reviewHarness(db).service.submitDisposition({
    target: { runId, pairKey: first.pairKey },
    form: {
      disposition: 'Potential duplicate',
      reviewerIdentity: 'Reviewer B (demo), drug safety physician',
      rationale: RATIONALE_OK,
    },
  });
  if (reviewed.kind !== 'committed') throw new Error('fixture review not committed');
  const at = '2026-11-02T14:05:09.123Z';
  const ids = cases.map((c) => c.recordId);
  await commit(db, ['batches', 'importReports', 'validationRuns', 'findings'], async (tx) => {
    await tx
      .objectStore('batches')
      .add(
        importBatch('bat_00000000-0000-4000-8000-0000000000c1', at, { fileName: MARKERS.fileName }),
      );
    await tx
      .objectStore('importReports')
      .add({ ...importReport('rep_demo_1', at), fileName: MARKERS.fileName });
    await tx.objectStore('validationRuns').add(validationRun(valId(1), at, ids));
    await tx.objectStore('findings').add(finding('fnd_demo_1', recId(1), valId(1), 'BLANK-DOSE'));
    await tx.objectStore('findings').add(finding('fnd_demo_2', recId(2), valId(1), 'BLANK-ROUTE'));
    await tx.objectStore('findings').add(finding('fnd_demo_3', recId(1), null, 'DUP-REF'));
  });
  const comments = commentHarness(db);
  await comments.service.submitComment({ recordId: recId(1), form: commentForm() });
  await comments.service.submitComment({
    recordId: recId(2),
    form: commentForm({ text: 'Second synthetic note for practice.' }),
  });
  return { cases, ids, runId, pairKeys: pairs.map((p) => p.pairKey) };
}

/** The cells of an exported file: [header row, ...data rows]; throws unless the file is strict CSV. */
export function tableOf(file: ExportFile): ParsedCell[][] {
  if (!file.text.startsWith('\uFEFF')) throw new Error('the file has no byte order mark');
  return parseCsvStrict(file.text.slice(1));
}

export function columnOf(table: ParsedCell[][], name: string): ParsedCell[] {
  const header = table[0];
  const index = header?.findIndex((cell) => cell.value === name) ?? -1;
  if (index < 0) throw new Error(`no column ${name}`);
  return table.slice(1).map((row) => row[index] as ParsedCell);
}

export function mustDownload(
  outcome: ExportOutcome,
): Extract<ExportOutcome, { kind: 'download-started' }> {
  if (outcome.kind !== 'download-started')
    throw new Error(`expected download, got ${outcome.kind}`);
  return outcome;
}
