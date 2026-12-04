// @vitest-environment node
// Tests for the browser composition of the ImportService and the ScreeningService (task
// 11.2): the Local_Store is opened only on first use, a failed open is retried, the accepted
// runWrite still refuses every write unless this tab is the confirmed Writer_Tab, the
// automatic Screening_Run is started only for an import that stored cases, and a new import
// waits until the previous automatic run has ended.
import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import {
  createBrowserServices,
  isScreeningEligible,
} from '../../src/services/browser-import-service.ts';
import type { ImportOutcome } from '../../src/services/import-service.ts';
import type { PnssfDatabase, WriterRole } from '../../src/storage/index.ts';
import {
  REQUIRED_HEADERS,
  SYNTHETIC_ROW,
  caseFileText,
  withReference,
} from '../support/case-file.ts';
import {
  createFixedStepClock,
  createRecordingHasher,
  createSequentialIdGenerator,
} from '../support/fakes.ts';
import { REFERENCE_DATE, WRITER, fakeFile, gate } from '../support/import.ts';
import { createStubWorker, type StubWorker } from '../support/screening.ts';
import { form, reviewFixture } from '../support/review.ts';
import { countAll, withFreshIndexedDb } from '../support/storage.ts';

const fresh = withFreshIndexedDb();

function file(
  name = 'synthetic-cases.csv',
  text = caseFileText(REQUIRED_HEADERS, [SYNTHETIC_ROW]),
) {
  return fakeFile(name, text);
}

// A second file with different case content. An identical second file would now get the
// repeated-content warning instead of being saved (tests/integration/repeated-import.test.ts).
function otherFile() {
  return file('synthetic-cases-2.csv', caseFileText(REQUIRED_HEADERS, [withReference('SYN-0002')]));
}

function services(
  writer: WriterRole,
  openDatabase: () => Promise<PnssfDatabase>,
  worker: StubWorker = createStubWorker(),
) {
  return createBrowserServices({
    writer,
    clock: createFixedStepClock(),
    ids: createSequentialIdGenerator(),
    hasher: createRecordingHasher(),
    startWorker: worker.start,
    openDatabase,
  });
}

describe('browser services composition', () => {
  it('opens the Local_Store on first use only, then reuses it', async () => {
    const open = vi.fn(() => fresh.open());
    const { importService } = services(WRITER, open);
    expect(open).not.toHaveBeenCalled();
    const first = await importService.importCaseFile({
      file: file(),
      referenceDate: REFERENCE_DATE,
    });
    const second = await importService.importCaseFile({
      file: otherFile(),
      referenceDate: REFERENCE_DATE,
    });
    expect(open).toHaveBeenCalledTimes(1);
    expect([first.kind, second.kind]).toEqual(['committed', 'committed']);
    const db = await open.mock.results[0]?.value;
    const counts = await countAll(db as PnssfDatabase);
    expect([counts.batches, counts.cases, counts.importReports]).toEqual([2, 2, 2]);
  });

  it('a failed open rejects that import and is retried on the next one', async () => {
    const open = vi
      .fn<() => Promise<PnssfDatabase>>()
      .mockRejectedValueOnce(new Error('synthetic open failure'))
      .mockImplementation(() => fresh.open());
    const { importService } = services(WRITER, open);
    await expect(
      importService.importCaseFile({ file: file(), referenceDate: REFERENCE_DATE }),
    ).rejects.toThrow();
    const outcome = await importService.importCaseFile({
      file: file(),
      referenceDate: REFERENCE_DATE,
    });
    expect(outcome.kind).toBe('committed');
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('stores nothing when the tab is not the confirmed Writer_Tab', async () => {
    const readOnly: WriterRole = {
      role: () => 'read-only',
      readOnlyReason: () => 'lock-held-elsewhere',
    };
    let db: PnssfDatabase | null = null;
    const { importService } = services(readOnly, async () => {
      db = await fresh.open();
      return db;
    });
    const outcome = await importService.importCaseFile({
      file: file(),
      referenceDate: REFERENCE_DATE,
    });
    expect(outcome.kind).toBe('not-saved');
    if (outcome.kind !== 'not-saved') throw new Error('unexpected outcome');
    expect(outcome.write).toEqual({ kind: 'not-writer', reason: 'lock-held-elsewhere' });
    if (db === null) throw new Error('the database was not opened');
    const counts = await countAll(db);
    expect([counts.batches, counts.cases, counts.importReports, counts.operations]).toEqual([
      0, 0, 0, 0,
    ]);
  });

  it('runs the automatic screening once per import that stored cases', async () => {
    const open = vi.fn(() => fresh.open());
    const worker = createStubWorker();
    const { importService, screenAfterImport } = services(WRITER, open, worker);
    const outcome = await importService.importCaseFile({
      file: file(),
      referenceDate: REFERENCE_DATE,
    });
    expect(isScreeningEligible(outcome)).toBe(true);
    const run = await screenAfterImport(outcome);
    expect(run.kind).toBe('committed');
    const again = await screenAfterImport(outcome);
    expect(again).toMatchObject({ kind: 'not-started', reason: 'already-started' });
    expect(worker.startedCount()).toBe(1);
    const db = (await open.mock.results[0]?.value) as PnssfDatabase;
    expect((await countAll(db)).screeningRuns).toBe(1);
  });

  it('refuses to start screening for an import that stored no case', async () => {
    const open = vi.fn(() => fresh.open());
    const worker = createStubWorker();
    const { importService, screenAfterImport } = services(WRITER, open, worker);
    const rejected = await importService.importCaseFile({
      file: file('notes.txt', 'case_reference\r\nSYN-0001\r\n'),
      referenceDate: REFERENCE_DATE,
    });
    expect(rejected).toMatchObject({ kind: 'committed', writeKind: 'import-report' });
    expect(isScreeningEligible(rejected)).toBe(false);
    await expect(screenAfterImport(rejected)).rejects.toThrow(TypeError);
    const refused: ImportOutcome = {
      kind: 'refused',
      reason: 'invalid-reference-date',
      message: 'x',
    };
    expect(isScreeningEligible(refused)).toBe(false);
    expect(worker.startedCount()).toBe(0);
    const db = (await open.mock.results[0]?.value) as PnssfDatabase;
    expect((await countAll(db)).screeningRuns).toBe(0);
  });

  it('a new import waits until the previous automatic run has ended', async () => {
    const release = gate();
    const worker = createStubWorker({ hold: { at: 0, until: release.wait } });
    const { importService, screenAfterImport } = services(WRITER, () => fresh.open(), worker);
    const first = await importService.importCaseFile({
      file: file(),
      referenceDate: REFERENCE_DATE,
    });
    const running = screenAfterImport(first);
    let secondDone = false;
    const second = importService
      .importCaseFile({ file: otherFile(), referenceDate: REFERENCE_DATE })
      .then((outcome) => {
        secondDone = true;
        return outcome;
      });
    for (let i = 0; i < 50; i += 1) await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(secondDone).toBe(false);
    release.open();
    expect((await running).kind).toBe('committed');
    const secondOutcome = await second;
    expect(secondOutcome.kind).toBe('committed');
    const secondRun = await screenAfterImport(secondOutcome);
    expect(secondRun.kind).toBe('committed');
    expect(worker.startedCount()).toBe(2);
  });
});

describe('browser services: full screening run (task 11.4)', () => {
  it('delegates to the accepted ScreeningService and a new import waits for it', async () => {
    const held = gate();
    const worker = createStubWorker({ hold: { at: 0, until: held.wait } });
    const db = await fresh.open();
    const { importService, startFullScreeningRun } = services(
      WRITER,
      () => Promise.resolve(db),
      worker,
    );
    const first = await importService.importCaseFile({
      file: file(),
      referenceDate: REFERENCE_DATE,
    });
    expect(first.kind).toBe('committed');
    const running = startFullScreeningRun();
    let imported = false;
    const second = importService
      .importCaseFile({ file: otherFile(), referenceDate: REFERENCE_DATE })
      .then((outcome) => {
        imported = true;
        return outcome;
      });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(imported).toBe(false);
    held.open();
    const outcome = await running;
    expect(outcome.kind).toBe('committed');
    if (outcome.kind !== 'committed') throw new Error(outcome.kind);
    expect(outcome.run.scopeKind).toBe('full');
    expect(worker.startedCount()).toBe(1);
    expect((await second).kind).toBe('committed');
    expect(await db.count('cases')).toBe(2);
  });

  it('refuses in a tab that is not the confirmed Writer_Tab and stores nothing', async () => {
    const readOnly: WriterRole = {
      role: () => 'read-only',
      readOnlyReason: () => 'lock-held-elsewhere',
    };
    const worker = createStubWorker();
    const db = await fresh.open();
    const { startFullScreeningRun } = services(readOnly, () => Promise.resolve(db), worker);
    const outcome = await startFullScreeningRun();
    expect(outcome).toMatchObject({ kind: 'refused', reason: 'not-writer' });
    expect(worker.startedCount()).toBe(0);
    expect(await db.count('operations')).toBe(0);
  });
});

describe('browser services composition: Review_Disposition (task 11.5)', () => {
  it('saves a disposition through the accepted ReviewService only in the confirmed Writer_Tab', async () => {
    const db = await fresh.open();
    const fx = await reviewFixture(db);
    const pairKey = fx.pairKeys[0];
    if (pairKey === undefined) throw new Error('no pair');
    const target = { runId: fx.runId, pairKey };
    const readOnly: WriterRole = {
      role: () => 'read-only',
      readOnlyReason: () => 'lock-held-elsewhere',
    };
    const refused = await services(readOnly, () => Promise.resolve(db)).submitDisposition({
      target,
      form: form(),
    });
    expect(refused.kind).toBe('refused');
    expect(await db.count('decisionEntries')).toBe(0);

    const saved = await services(WRITER, () => Promise.resolve(db)).submitDisposition({
      target,
      form: form({ disposition: 'Not a duplicate' }),
    });
    expect(saved.kind).toBe('committed');
    const entries = await db.getAll('decisionEntries');
    expect(entries.map((e) => [e.pairKey, e.screeningRunId, e.disposition])).toEqual([
      [target.pairKey, fx.runId, 'Not a duplicate'],
    ]);
  });
});
