// @vitest-environment node
// Task 20.1: ExportService over fake-indexeddb with the real ImportService-free fixture (real
// ScreeningService, ReviewService, CommentService, and runWrite). Covers the four exports and their
// exact columns, excluded content, the privacy gate at service level, historical fidelity, the
// read-only atomic snapshot, and the guarantee that an export changes nothing. All data is invented.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CSV_NOTICE_STATEMENT, formatTenths } from '../../src/core/csv/index.ts';
import { EXPORT_COLUMNS, EXPORT_TYPES, type ExportType } from '../../src/core/exports/index.ts';
import { createCandidateReader } from '../../src/services/candidate-reader.ts';
import { createExportService } from '../../src/services/export-service.ts';
import { readExportSnapshot } from '../../src/services/export-snapshot.ts';
import type { ExportRequest } from '../../src/services/export-service.ts';
import type { PnssfDatabase } from '../../src/storage/index.ts';
import { CFG_VERSION, RUN_B, recId } from '../support/candidate.ts';
import { TEXT_OK } from '../support/comments.ts';
import { decId } from '../support/decision.ts';
import {
  MARKERS,
  T_EXPORT,
  T_EXPORT_STAMP,
  columnOf,
  exportFixture,
  exportHarness,
  mustDownload,
  tableOf,
} from '../support/export.ts';
import { createFixedStepClock, createRecordingHasher } from '../support/fakes.ts';
import { dumpStores, storeRevision } from '../support/import.ts';
import {
  comId,
  commit,
  reviewerComment,
  runId,
  screeningRun,
  sourceValue,
  withFreshIndexedDb,
} from '../support/storage.ts';

const fresh = withFreshIndexedDb();

afterEach(() => {
  vi.restoreAllMocks();
});

function request(type: ExportType): ExportRequest {
  return type === 'reviewer-comments' ? { type, includeHumanComments: true } : { type };
}

const FILE_NAME =
  /^pnssf_(validation-report|candidates|decisions|reviewer-comments)_20261107T080910123Z\.csv$/;
const NOTICE_HEADER_START = `notice: ${CSV_NOTICE_STATEMENT}`;

/** Adds a Decision_Entry copied from the stored one, with the given changes (test harness write). */
async function addEntry(
  db: PnssfDatabase,
  n: number,
  changes: Record<string, unknown> = {},
): Promise<string> {
  const [first] = await db.getAll('decisionEntries');
  if (first === undefined) throw new Error('no stored entry');
  const id = decId(n);
  await db.add('decisionEntries', {
    ...first,
    decisionEntryId: id,
    recordedAt: '2026-11-09T00:00:00.000Z',
    ...changes,
  });
  return id;
}

function exportServiceFor(openDatabase: () => Promise<PnssfDatabase>, downloads: unknown[]) {
  return createExportService({
    openDatabase,
    clock: createFixedStepClock(T_EXPORT, 0),
    hasher: createRecordingHasher(),
    download: (file) => {
      downloads.push(file);
    },
  });
}
async function firstListed(db: PnssfDatabase) {
  const data = await createCandidateReader({
    openDatabase: () => Promise.resolve(db),
    hasher: createRecordingHasher(),
  }).listCandidates();
  const entry = data.entries[0];
  if (entry === undefined) throw new Error('no listed pair');
  return entry;
}

function spyConsole() {
  return (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
    vi.spyOn(console, m).mockImplementation(() => undefined),
  );
}

describe('the four exports', () => {
  it('create the documented columns, notice, byte order mark, and file names', async () => {
    const db = await fresh.open();
    await exportFixture(db);
    const h = exportHarness(db);
    for (const type of EXPORT_TYPES) {
      const out = mustDownload(await h.service.exportCsv(request(type)));
      expect(out.type).toBe(type);
    }
    expect(h.downloads).toHaveLength(4);
    for (const [index, type] of EXPORT_TYPES.entries()) {
      const file = h.downloads[index];
      if (file === undefined) throw new Error('missing download');
      expect(file.fileName).toMatch(FILE_NAME);
      expect(file.fileName).toContain(T_EXPORT_STAMP);
      expect(file.fileName).not.toMatch(/SYN-|DEMO-|zz/);
      expect(file.mediaType).toBe('text/csv;charset=utf-8');
      expect(file.text.startsWith('\uFEFF')).toBe(true);
      expect(file.text.endsWith('\r\n')).toBe(true);
      const table = tableOf(file);
      const header = (table[0] ?? []).map((c) => c.value);
      const names = EXPORT_COLUMNS[type].map((c) => c.name);
      expect(header.slice(0, -1)).toEqual(names);
      expect(header.at(-1)?.startsWith(NOTICE_HEADER_START)).toBe(true);
      for (const row of table) expect(row).toHaveLength(names.length + 1);
      // Each data row repeats the notice text of the header in the last column.
      for (const row of table.slice(1)) {
        expect(`notice: ${row.at(-1)?.value}`).toBe(header.at(-1));
      }
    }
  });

  it('writes the validation report from the latest run only, with no narrative', async () => {
    const db = await fresh.open();
    await exportFixture(db);
    const h = exportHarness(db);
    const out = mustDownload(await h.service.exportCsv({ type: 'validation-report' }));
    expect(out.rowCount).toBe(2);
    const table = tableOf(h.downloads[0]!);
    expect(columnOf(table, 'record_id').map((c) => c.value)).toEqual([recId(1), recId(2)]);
    expect(columnOf(table, 'rule_id').map((c) => c.value)).toEqual(['BLANK-DOSE', 'BLANK-ROUTE']);
    expect(new Set(columnOf(table, 'source').map((c) => c.value))).toEqual(
      new Set(['Rule output']),
    );
    expect(new Set(columnOf(table, 'reference_date').map((c) => c.value))).toEqual(
      new Set(['2026-11-02']),
    );
    expect(new Set(columnOf(table, 'generated_at').map((c) => c.value))).toEqual(
      new Set([T_EXPORT]),
    );
    expect(columnOf(table, 'severity_configuration')[0]?.value).toBe('{"BLANK-DOSE":"Warning"}');
    const header = table[0]?.at(-1)?.value ?? '';
    expect(header).toContain('Reference date: 2026-11-02.');
    expect(header).toContain('Severity configuration: sev_0123456789abcdef.');
    expect(header).not.toContain('Configuration version');
    expect(h.downloads[0]?.text).not.toContain('DUP-REF'); // the import-time finding is not exported
  });

  it('writes the candidate list exactly as the accepted reader shows it', async () => {
    const db = await fresh.open();
    await exportFixture(db);
    const data = await createCandidateReader({
      openDatabase: () => Promise.resolve(db),
      hasher: createRecordingHasher(),
    }).listCandidates();
    expect(data.entries.length).toBeGreaterThan(0);
    const h = exportHarness(db);
    mustDownload(await h.service.exportCsv({ type: 'candidate-list' }));
    const table = tableOf(h.downloads[0]!);
    expect(columnOf(table, 'pair_key').map((c) => c.value)).toEqual(
      data.entries.map((e) => e.pair.pairKey),
    );
    const signals = [
      'caseReference',
      'ageGroup',
      'sex',
      'suspectProducts',
      'eventTerms',
      'onsetDate',
      'otherDates',
      'reporterContext',
      'narrative',
    ] as const;
    for (const [i, entry] of data.entries.entries()) {
      const at = (name: string) => columnOf(table, name)[i];
      expect(at('similarity_score')).toEqual({
        value: formatTenths(entry.pair.score.similarityTenths),
        quoted: false,
      });
      expect(at('pre_penalty_score')?.value).toBe(formatTenths(entry.pair.score.prePenaltyTenths));
      expect(at('lower_record_id')?.value).toBe(entry.pair.lowerId);
      expect(at('case_reference_a')?.value).toBe(entry.records[0].caseReference?.text);
      expect(at('batch_id_a')?.value).toBe(entry.records[0].batchId);
      expect(at('screening_run_id')?.value).toBe(entry.run.screeningRunId);
      expect(at('configuration_version')?.value).toBe(entry.pair.configurationVersion);
      expect(at('similarity_band')?.value).toBe(entry.bandLabel);
      expect(at('current_disposition')?.value).toBe(
        entry.currentDisposition?.disposition ?? 'Not yet reviewed',
      );
      for (const signal of signals) {
        const result = entry.pair.signals.find((s) => s.signal === signal);
        expect(at(`outcome_${signal}`)?.value).toBe(result?.outcome);
        expect(at(`contribution_${signal}`)).toEqual({
          value: formatTenths(entry.pair.score.contributionsTenths[signal]),
          quoted: false,
        });
      }
    }
    expect(table[0]?.at(-1)?.value).toContain(
      `Configuration version: ${data.entries[0]?.pair.configurationVersion}.`,
    );
  });

  it('writes human comments only on the explicit opt-in and in no other export', async () => {
    const db = await fresh.open();
    await exportFixture(db);
    const h = exportHarness(db);
    for (const refused of [
      { type: 'reviewer-comments' },
      { type: 'reviewer-comments', includeHumanComments: false },
      { type: 'reviewer-comments', includeHumanComments: 'true' },
    ] as unknown as ExportRequest[]) {
      expect(await h.service.exportCsv(refused)).toEqual({ kind: 'refused-comments-not-enabled' });
    }
    expect(h.downloads).toHaveLength(0);
    for (const type of ['validation-report', 'candidate-list', 'decision-history'] as const) {
      mustDownload(await h.service.exportCsv({ type, includeHumanComments: true }));
    }
    for (const file of h.downloads) {
      expect(file.text).not.toContain(TEXT_OK);
      expect(file.text).not.toContain('Second synthetic note');
      expect(file.text).not.toContain('Human comment');
    }
    mustDownload(
      await h.service.exportCsv({ type: 'reviewer-comments', includeHumanComments: true }),
    );
    const table = tableOf(h.downloads[3]!);
    expect(columnOf(table, 'record_id').map((c) => c.value)).toEqual([recId(1), recId(2)]);
    expect(columnOf(table, 'case_reference').map((c) => c.value)).toEqual(['SYN-0001', 'SYN-0002']);
    expect(columnOf(table, 'reviewer_name')[0]?.value).toBe('Reviewer A (demo)');
    expect(columnOf(table, 'comment')[0]?.value).toBe(TEXT_OK);
    expect(new Set(columnOf(table, 'label').map((c) => c.value))).toEqual(
      new Set(['Human comment']),
    );
  });

  it('never includes narratives, product text, file names, or other excluded content (P38)', async () => {
    const db = await fresh.open();
    const fx = await exportFixture(db);
    const h = exportHarness(db);
    for (const type of EXPORT_TYPES) mustDownload(await h.service.exportCsv(request(type)));
    const excluded = [
      MARKERS.narrative,
      MARKERS.suspect,
      MARKERS.fileName,
      fx.cases[0]?.source.events[0]?.term.text ?? 'missing',
    ];
    for (const file of h.downloads) {
      for (const text of excluded) expect(file.text, text).not.toContain(text);
    }
  });
});

const HISTORIC = 'cfg_fedcba9876543210';

/** Stores a second configuration whose band labels differ from the current ones; returns the first. */
async function addHistoricConfig(db: PnssfDatabase) {
  const [current] = await db.getAll('screeningConfigs');
  if (current === undefined) throw new Error('fixture has no stored configuration');
  await db.add('screeningConfigs', {
    configurationVersion: HISTORIC,
    config: {
      ...current.config,
      bands: current.config.bands.map((band) => ({ ...band, label: `historic ${band.label}` })),
    },
  });
  return current;
}

describe('historical fidelity', () => {
  it('exports each decision with its own stored score, band label, and Configuration_Version', async () => {
    const db = await fresh.open();
    await exportFixture(db);
    const current = await addHistoricConfig(db);
    const [first] = await db.getAll('decisionEntries');
    const band = current.config.bands[0];
    if (first === undefined || band === undefined) throw new Error('fixture incomplete');
    const second = await addEntry(db, 998, {
      similarityTenths: 123,
      configurationVersion: HISTORIC,
      band: band.id,
      disposition: 'Not a duplicate',
    });
    const h = exportHarness(db);
    mustDownload(await h.service.exportCsv({ type: 'decision-history' }));
    const table = tableOf(h.downloads[0]!);
    expect(columnOf(table, 'decision_entry_id').map((c) => c.value)).toEqual([
      first.decisionEntryId,
      second,
    ]);
    expect(columnOf(table, 'similarity_score')).toEqual([
      { value: formatTenths(first.similarityTenths), quoted: false },
      { value: '12.3', quoted: false },
    ]);
    expect(columnOf(table, 'configuration_version').map((c) => c.value)).toEqual([
      first.configurationVersion,
      HISTORIC,
    ]);
    // Each band label comes from the configuration recorded with that entry.
    const firstLabel = current.config.bands.find((b) => b.id === first.band)?.label;
    expect(columnOf(table, 'similarity_band').map((c) => c.value)).toEqual([
      firstLabel,
      `historic ${band.label}`,
    ]);
    const notice = table[0]?.at(-1)?.value ?? '';
    expect(notice).toContain(HISTORIC);
    expect(notice).toContain(first.configurationVersion);
  });

  it('refuses when the configuration recorded with an entry is not stored', async () => {
    const db = await fresh.open();
    await exportFixture(db);
    await addEntry(db, 997, { configurationVersion: HISTORIC });
    const h = exportHarness(db);
    expect(await h.service.exportCsv({ type: 'decision-history' })).toEqual({
      kind: 'failed',
      reason: 'provenance-missing',
    });
    expect(h.downloads).toHaveLength(0);
  });

  it('refuses when the recorded configuration does not define the entry band', async () => {
    const db = await fresh.open();
    await exportFixture(db);
    await addEntry(db, 996, { band: 'no-such-band' });
    const h = exportHarness(db);
    expect(await h.service.exportCsv({ type: 'decision-history' })).toEqual({
      kind: 'failed',
      reason: 'provenance-missing',
    });
    expect(h.downloads).toHaveLength(0);
  });
});

describe('zero-row exports', () => {
  const NO_RUN = 'Configuration version: none (no screening run).';

  it('still create one header line with the full notice, and say when no screening run exists', async () => {
    const db = await fresh.open();
    const h = exportHarness(db);
    for (const type of EXPORT_TYPES) mustDownload(await h.service.exportCsv(request(type)));
    for (const [index, type] of EXPORT_TYPES.entries()) {
      const file = h.downloads[index]!;
      const lines = file.text.slice(1).split('\r\n');
      expect(lines, type).toHaveLength(2);
      expect(lines[1]).toBe('');
      const header = tableOf(file)[0]?.at(-1)?.value ?? '';
      expect(header).toContain(CSV_NOTICE_STATEMENT);
      expect(header).toContain('Reference date: none (no validation run).');
      expect(header).toMatch(/Severity configuration: sev_[0-9a-f]{16}\./);
      if (type === 'candidate-list' || type === 'decision-history') {
        // A default configuration is never offered as the configuration of a run that did not occur.
        expect(header).toContain(NO_RUN);
        expect(header).not.toMatch(/cfg_/);
      } else {
        expect(header).not.toContain('Configuration version');
      }
    }
  });

  it('use the Configuration_Version of a completed Screening_Run, also for an empty Decision_History', async () => {
    const db = await fresh.open();
    await db.add(
      'screeningRuns',
      screeningRun(runId(1), '2026-11-02T14:05:09.123Z', [recId(1), recId(2)]),
    );
    const h = exportHarness(db);
    for (const type of ['candidate-list', 'decision-history'] as const) {
      mustDownload(await h.service.exportCsv({ type }));
    }
    for (const file of h.downloads) {
      expect(file.text.slice(1).split('\r\n')).toHaveLength(2);
      const header = tableOf(file)[0]?.at(-1)?.value ?? '';
      expect(header).toContain(`Configuration version: ${CFG_VERSION}.`);
      expect(header).not.toContain(NO_RUN);
    }
  });

  it('do not count a run whose counters do not match as a completed run', async () => {
    const db = await fresh.open();
    await db.add('screeningRuns', {
      ...screeningRun(runId(2), '2026-11-02T14:05:09.123Z', [recId(1), recId(2)]),
      pairsCompared: 0,
    });
    const h = exportHarness(db);
    mustDownload(await h.service.exportCsv({ type: 'candidate-list' }));
    expect(tableOf(h.downloads[0]!)[0]?.at(-1)?.value).toContain(NO_RUN);
  });
});
describe('privacy gate at service level', () => {
  const planted = ['reviewer.demo', 'example.invalid', 'MRN', '+00 000'];

  async function refusalAfter(change: (db: PnssfDatabase) => Promise<void>, type: ExportType) {
    const db = await fresh.open();
    await exportFixture(db);
    await change(db);
    const before = await dumpStores(db);
    const logs = spyConsole();
    const h = exportHarness(db);
    const outcome = await h.service.exportCsv(request(type));
    expect(h.downloads).toHaveLength(0);
    expect(await dumpStores(db)).toEqual(before);
    for (const log of logs) expect(log).not.toHaveBeenCalled();
    const serialized = JSON.stringify(outcome);
    for (const piece of planted) expect(serialized).not.toContain(piece);
    return outcome;
  }

  it('refuses a strong match in a Case_Reference of the candidate list', async () => {
    const outcome = await refusalAfter(async (db) => {
      const stored = await db.get('cases', recId(1));
      if (stored === undefined) throw new Error('missing case');
      await db.put('cases', {
        ...stored,
        caseReference: sourceValue('reviewer.demo@example.invalid'),
      });
    }, 'candidate-list');
    expect(outcome).toMatchObject({ kind: 'refused-privacy', category: 'email-like' });
    if (outcome.kind === 'refused-privacy') {
      expect(outcome.field).toBe('case_reference_a');
      expect(outcome.rowId).toBe(recId(1)); // a Record_ID, never the Pair_Key
    }
  });

  it('refuses a strong match in a rationale, naming the Decision_Entry_ID', async () => {
    let id = '';
    const outcome = await refusalAfter(async (db) => {
      id = await addEntry(db, 997, { rationale: 'Patient MRN 0000000' });
    }, 'decision-history');
    expect(outcome).toEqual({
      kind: 'refused-privacy',
      field: 'rationale',
      rowId: id,
      category: 'labelled-identifier',
    });
  });

  it('refuses a strong match in a reviewer identity', async () => {
    const identity = await refusalAfter(async (db) => {
      await addEntry(db, 996, { reviewerIdentity: 'Reviewer at reviewer.demo@example.invalid' });
    }, 'decision-history');
    expect(identity).toMatchObject({ kind: 'refused-privacy', field: 'reviewer_identity' });
  });

  it('refuses a strong match in a comment', async () => {
    const comment = await refusalAfter(async (db) => {
      await db.add('reviewerComments', {
        ...reviewerComment(comId(900), recId(1)),
        text: 'Call +00 000 000 0000',
      });
    }, 'reviewer-comments');
    expect(comment).toEqual({
      kind: 'refused-privacy',
      field: 'comment',
      rowId: recId(1), // the Record_ID of the comment, not its Comment_ID
      category: 'telephone-like',
    });
  });

  it('shows the Record_ID of record B for a record-B field, never the Pair_Key', async () => {
    let higher = '';
    const outcome = await refusalAfter(async (db) => {
      const entry = await firstListed(db);
      higher = entry.pair.higherId;
      const stored = await db.get('cases', entry.pair.higherId);
      if (stored === undefined) throw new Error('missing case');
      await db.put('cases', {
        ...stored,
        caseReference: sourceValue('reviewer.demo@example.invalid'),
      });
    }, 'candidate-list');
    expect(outcome).toEqual({
      kind: 'refused-privacy',
      field: 'case_reference_b',
      rowId: higher,
      category: 'email-like',
    });
    expect(JSON.stringify(outcome)).not.toContain('|');
  });

  it('shows the lower Record_ID for a pair-level field', async () => {
    let lower = '';
    const outcome = await refusalAfter(async (db) => {
      const entry = await firstListed(db);
      lower = entry.pair.lowerId;
      const stored = await db.get('candidatePairs', [entry.pair.runId, entry.pair.pairKey]);
      if (stored === undefined) throw new Error('missing pair');
      await db.put('candidatePairs', {
        ...stored,
        relationship: 'reviewer.demo@example.invalid' as never,
      });
    }, 'candidate-list');
    expect(outcome).toEqual({
      kind: 'refused-privacy',
      field: 'pair_relationship',
      rowId: lower,
      category: 'email-like',
    });
  });

  it('keeps the Pair_Key for a numeric failure of a candidate row, and creates no file', async () => {
    let pairKey = '';
    const outcome = await refusalAfter(async (db) => {
      const entry = await firstListed(db);
      pairKey = entry.pair.pairKey;
      const stored = await db.get('candidatePairs', [entry.pair.runId, entry.pair.pairKey]);
      if (stored === undefined) throw new Error('missing pair');
      await db.put('candidatePairs', {
        ...stored,
        score: { ...stored.score, similarityTenths: 7.5 },
      });
    }, 'candidate-list');
    expect(outcome).toEqual({
      kind: 'refused-numeric',
      column: 'similarity_score',
      rowId: pairKey,
    });
  });

  it('refuses a strong match in a rule message of the validation report', async () => {
    const outcome = await refusalAfter(async (db) => {
      const stored = await db.get('findings', 'fnd_demo_1');
      if (stored === undefined) throw new Error('missing finding');
      await db.put('findings', { ...stored, message: 'Contact reviewer.demo@example.invalid' });
    }, 'validation-report');
    expect(outcome).toEqual({
      kind: 'refused-privacy',
      field: 'message',
      rowId: recId(1),
      category: 'email-like',
    });
  });

  it('refuses a malformed generated identifier and shows only the column and row', async () => {
    let id = '';
    const outcome = await refusalAfter(async (db) => {
      id = await addEntry(db, 995, { screeningRunId: 'run_reviewer.demo@example.invalid' });
    }, 'decision-history');
    expect(outcome).toEqual({ kind: 'refused-identifier', field: 'screening_run_id', rowId: id });
  });

  it('refuses a malformed Severity_Configuration identifier embedded in the notice', async () => {
    const outcome = await refusalAfter(async (db) => {
      const [run] = await db.getAll('validationRuns');
      if (run === undefined) throw new Error('missing run');
      await db.put('validationRuns', {
        ...run,
        severityConfigurationId: 'sev_not-an-identifier' as never,
      });
    }, 'validation-report');
    expect(outcome).toEqual({ kind: 'refused-identifier', field: 'notice', rowId: null });
  });

  it('replaces a weak match with [REDACTED] in the file only', async () => {
    const db = await fresh.open();
    await exportFixture(db);
    const id = await addEntry(db, 994, { reviewerIdentity: 'Seen by Reviewer Alpha' });
    const h = exportHarness(db);
    const out = mustDownload(await h.service.exportCsv({ type: 'decision-history' }));
    expect(out.redactedValueCount).toBe(1);
    const table = tableOf(h.downloads[0]!);
    const ids = columnOf(table, 'decision_entry_id').map((c) => c.value);
    expect(columnOf(table, 'reviewer_identity')[ids.indexOf(id)]?.value).toBe('[REDACTED]');
    expect(h.downloads[0]?.text).not.toContain('Alpha');
    expect((await db.get('decisionEntries', id as never))?.reviewerIdentity).toBe(
      'Seen by Reviewer Alpha',
    );
  });

  it('creates no file when a numeric value is invalid, and names the column and row', async () => {
    let id = '';
    const outcome = await refusalAfter(async (db) => {
      id = await addEntry(db, 993, { similarityTenths: 7.5 });
    }, 'decision-history');
    expect(outcome).toEqual({ kind: 'refused-numeric', column: 'similarity_score', rowId: id });
  });
});

describe('failures create no file', () => {
  it('reports an unreadable store and a missing record, and creates no file', async () => {
    const db = await fresh.open();
    await exportFixture(db);
    const downloads: unknown[] = [];
    const failing = exportServiceFor(
      () => Promise.reject(new Error('reviewer.demo@example.invalid')),
      downloads,
    );
    expect(await failing.exportCsv({ type: 'decision-history' })).toEqual({
      kind: 'failed',
      reason: 'read-failed',
    });
    // A pair whose stored case is missing: nothing is invented.
    await db.delete('cases', recId(1));
    const h = exportHarness(db);
    expect(await h.service.exportCsv({ type: 'candidate-list' })).toEqual({
      kind: 'failed',
      reason: 'projection-failed',
    });
    expect(downloads).toHaveLength(0);
    expect(h.downloads).toHaveLength(0);
  });
  it('reports a missing stored configuration as missing provenance', async () => {
    const db = await fresh.open();
    await exportFixture(db);
    for (const stored of await db.getAll('screeningConfigs')) {
      await db.delete('screeningConfigs', stored.configurationVersion);
    }
    const h = exportHarness(db);
    expect(await h.service.exportCsv({ type: 'candidate-list' })).toEqual({
      kind: 'failed',
      reason: 'provenance-missing',
    });
    expect(h.downloads).toHaveLength(0);
  });

  it('reports a failed hash for the active Severity_Configuration as missing provenance', async () => {
    const db = await fresh.open();
    const h = exportHarness(db, {
      hasher: { sha256Hex: () => Promise.reject(new Error('no crypto')) },
    });
    expect(await h.service.exportCsv({ type: 'validation-report' })).toEqual({
      kind: 'failed',
      reason: 'provenance-missing',
    });
    expect(h.downloads).toHaveLength(0);
  });

  it('reports a download that cannot start, and changes nothing', async () => {
    const db = await fresh.open();
    await exportFixture(db);
    const before = await dumpStores(db);
    const h = exportHarness(db, {
      download: () => {
        throw new Error('blocked');
      },
    });
    expect(await h.service.exportCsv({ type: 'decision-history' })).toEqual({
      kind: 'failed',
      reason: 'download-failed',
    });
    expect(await dumpStores(db)).toEqual(before);
  });

  it('refuses unknown requests', async () => {
    const db = await fresh.open();
    const h = exportHarness(db);
    for (const bad of [{ type: 'everything' }, null, undefined, {}]) {
      expect(await h.service.exportCsv(bad as unknown as ExportRequest)).toEqual({
        kind: 'failed',
        reason: 'projection-failed',
      });
    }
    expect(h.downloads).toHaveLength(0);
  });
});

describe('read-only, atomic, and offline behaviour', () => {
  it('leaves every stored item, the Store_Revision, and the operation markers unchanged (P27)', async () => {
    const db = await fresh.open();
    await exportFixture(db);
    const before = await dumpStores(db);
    const revision = await storeRevision(db);
    const locks = { request: vi.fn(), query: vi.fn() };
    vi.stubGlobal('navigator', { locks });
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('XMLHttpRequest', fetchSpy);
    vi.stubGlobal('WebSocket', fetchSpy);
    const h = exportHarness(db);
    for (const type of EXPORT_TYPES) await h.service.exportCsv(request(type));
    await h.service.exportCsv({ type: 'reviewer-comments' });
    expect(h.downloads).toHaveLength(4);
    expect(await dumpStores(db)).toEqual(before);
    expect(await storeRevision(db)).toBe(revision);
    expect(locks.request).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('opens exactly one read-only transaction per export, with the Store_Revision', async () => {
    const db = await fresh.open();
    await exportFixture(db);
    const calls: unknown[][] = [];
    const tracked = {
      transaction: (...args: unknown[]) => {
        calls.push(args);
        return (db.transaction as (...a: unknown[]) => unknown)(...args);
      },
    } as unknown as PnssfDatabase;
    const h = exportServiceFor(() => Promise.resolve(tracked), []);
    for (const type of EXPORT_TYPES) await h.exportCsv(request(type));
    expect(calls).toHaveLength(4);
    for (const call of calls) {
      expect(call[1]).toBe('readonly');
      expect(call[0]).toContain('meta');
    }
  });

  it('shows one committed state even when a write commits during the read', async () => {
    const db = await fresh.open();
    await exportFixture(db);
    const revision = (await storeRevision(db)) ?? 0;
    const entries = (await db.getAll('decisionEntries')).length;
    const pairs = (await db.getAll('candidatePairs')).length;
    const [firstEntry] = await db.getAll('decisionEntries');
    const [firstPair] = await db.getAll('candidatePairs');
    if (firstEntry === undefined || firstPair === undefined) throw new Error('fixture empty');
    const snapshot = readExportSnapshot(db, ['decisionEntries', 'candidatePairs']);
    const write = commit(db, ['meta', 'decisionEntries', 'candidatePairs'], async (tx) => {
      await tx.objectStore('decisionEntries').add({ ...firstEntry, decisionEntryId: decId(990) });
      await tx
        .objectStore('candidatePairs')
        .add({ ...firstPair, runId: RUN_B, kind: 'decision-snapshot' });
      await tx.objectStore('meta').put({ key: 'storeRevision', value: revision + 1 });
    });
    const [seen] = await Promise.all([snapshot, write]);
    // Every store and the revision show the state before the write, never a mixture.
    expect(seen.storeRevision).toBe(revision);
    expect(seen.stores.decisionEntries).toHaveLength(entries);
    expect(seen.stores.candidatePairs).toHaveLength(pairs);
    const after = await readExportSnapshot(db, ['decisionEntries', 'candidatePairs']);
    expect(after.storeRevision).toBe(revision + 1);
    expect(after.stores.decisionEntries).toHaveLength(entries + 1);
    expect(after.stores.candidatePairs).toHaveLength(pairs + 1);
  });
});
