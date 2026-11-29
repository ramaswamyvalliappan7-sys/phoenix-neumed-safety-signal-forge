// @vitest-environment node
// Task 13.2: ValidationService end to end against fake-indexeddb with the real runWrite, the
// real validateCase, and the bundled demonstration Severity_Configuration (design 4, 8.2,
// "Data Models"; INT-6.1, INT-6.2, INT-6.13). Every stored-state assertion reads the
// IndexedDB stores through separate read transactions; the service's own result is never
// the only evidence. Timing is controlled with explicit promise gates, never with sleeps.
// All rows and references are invented.
//
// Limits of this environment: fake-indexeddb is in-memory; the quota error is simulated.
import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { canonicalJson } from '../../src/core/canonical-json.ts';
import type { Finding, RecordId, ValidationRun } from '../../src/core/types.ts';
import {
  CASE_RULE_IDS,
  DEFAULT_VALIDATION_CONFIG_FILE,
  IMPORT_RULE_IDS,
  severityConfigurationOf,
  type ValidationConfigFile,
} from '../../src/core/validation/config.ts';
import { createCaseReader } from '../../src/services/case-reader.ts';
import {
  DEFAULT_CASE_LIST_QUERY,
  queryCases,
  type CaseListQuery,
} from '../../src/services/case-list-query.ts';
import type { PnssfDatabase, PnssfStoreName, WriterRole } from '../../src/storage/index.ts';
import { withReference } from '../support/case-file.ts';
import { createFixedStepClock, createSequentialIdGenerator } from '../support/fakes.ts';
import { csvFile, dumpStores, importHarness, storeRevision } from '../support/import.ts';
import { withFreshIndexedDb } from '../support/storage.ts';
import {
  heldHasher,
  scientificContent,
  scientificLines,
  validationHarness,
} from '../support/validation.ts';

const fresh = withFreshIndexedDb();

const REF = '2026-11-02';
// Earlier than several dates of the invented rows, so DATE-SEQ-AFTER-REFERENCE is recorded.
const EARLY_REF = '2026-02-21';

/** Invented rows: a repeated reference (import-time warning), a blank dose, a blank sex. */
const ROWS_A = [
  withReference('SYN-0001'),
  withReference('SYN-0001'),
  { ...withReference('SYN-0002'), suspect_1_dose: '' },
  { ...withReference('SYN-0003'), patient_sex: '' },
];

async function importA(db: PnssfDatabase): Promise<RecordId[]> {
  const outcome = await importHarness(db).service.importCaseFile({
    file: csvFile(ROWS_A, 'synthetic-validation-a.csv'),
    referenceDate: REF,
  });
  if (outcome.kind !== 'committed') throw new Error(`import: ${outcome.kind}`);
  return outcome.recordIds;
}

/** A second import whose clock is later than every validation run of these tests. */
async function importBLater(db: PnssfDatabase): Promise<RecordId[]> {
  const clock = createFixedStepClock('2026-11-09T09:00:00.000Z', 1000);
  const ids = createSequentialIdGenerator(0x500000);
  const outcome = await importHarness(db, {
    runWrite: { clock, ids },
    service: { clock, ids },
  }).service.importCaseFile({
    file: csvFile([withReference('SYN-0009')], 'synthetic-validation-b.csv'),
    referenceDate: REF,
  });
  if (outcome.kind !== 'committed') throw new Error(`import: ${outcome.kind}`);
  return outcome.recordIds;
}

type Dump = Record<PnssfStoreName, unknown[]>;

/** Every store except the operation markers, serialized for byte-for-byte comparison. */
function dataStores(dump: Dump): string {
  const copy: Partial<Dump> = { ...dump };
  delete copy.operations;
  return JSON.stringify(copy);
}

async function runsById(db: PnssfDatabase): Promise<Map<string, ValidationRun>> {
  const runs = await db.getAll('validationRuns');
  return new Map(runs.map((run) => [run.validationRunId, run]));
}

function findingsOf(all: readonly Finding[], runId: string | null): Finding[] {
  return all.filter((f) => f.validationRunId === runId);
}

describe('ValidationService: two runs with identical inputs (INT-6.1, INT-6.2, INT-6.13)', () => {
  it('stores two separate runs with identical scientific Findings and keeps the first unchanged', async () => {
    const db = await fresh.open();
    const recordIds = await importA(db);
    const afterImport = await dumpStores(db);
    const importRunId = (afterImport.validationRuns as ValidationRun[])[0]?.validationRunId;
    const harness = validationHarness(db);

    const first = await harness.service.validateAllCases({ referenceDate: REF });
    if (first.kind !== 'committed') throw new Error(`first: ${first.kind}`);
    const afterFirst = await dumpStores(db);
    const second = await harness.service.validateAllCases({ referenceDate: REF });
    if (second.kind !== 'committed') throw new Error(`second: ${second.kind}`);
    const afterSecond = await dumpStores(db);

    // Two new runs, each with its own identifier and timestamp; the import run is kept.
    const runs = await runsById(db);
    expect(runs.size).toBe(3);
    expect(first.run.validationRunId).not.toBe(second.run.validationRunId);
    expect(first.run.createdAt < second.run.createdAt).toBe(true);
    expect(runs.get(first.run.validationRunId)).toEqual(first.run);
    expect(runs.get(second.run.validationRunId)).toEqual(second.run);
    for (const run of [first.run, second.run]) {
      expect(run.referenceDate).toBe(REF);
      expect(run.recordIds).toEqual([...recordIds].sort());
    }
    expect(first.revision + 1).toBe(second.revision);
    expect(await storeRevision(db)).toBe(second.revision);

    const all = afterSecond.findings as Finding[];
    const f1 = findingsOf(all, first.run.validationRunId);
    const f2 = findingsOf(all, second.run.validationRunId);
    expect(f1.length).toBeGreaterThan(0);
    expect(f1).toHaveLength(first.findingCount);
    expect(f2).toHaveLength(second.findingCount);
    // Identical deterministic content, excluding run-specific identifiers.
    expect(scientificLines(f2)).toEqual(scientificLines(f1));
    // The import-time validation run used the same date and configuration: same content.
    expect(scientificLines(findingsOf(all, importRunId ?? null))).toEqual(scientificLines(f1));
    // Every Finding is tied to its run and to a Record_ID that the run covered.
    for (const [run, list] of [
      [first.run, f1],
      [second.run, f2],
    ] as const) {
      for (const f of list) {
        expect(f.validationRunId).toBe(run.validationRunId);
        expect(f.recordId === null ? false : run.recordIds.includes(f.recordId)).toBe(true);
        expect(CASE_RULE_IDS).toContain(f.ruleId);
        expect(f.source).toBe('Rule output');
      }
    }
    // Findings identifiers are unique across all runs.
    expect(new Set(all.map((f) => f.findingId)).size).toBe(all.length);

    // The first run, its Findings, and every earlier item are byte-for-byte unchanged.
    const firstFindings = findingsOf(afterFirst.findings as Finding[], first.run.validationRunId);
    expect(JSON.stringify(f1)).toBe(JSON.stringify(firstFindings));
    expect(JSON.stringify(runs.get(first.run.validationRunId))).toBe(
      JSON.stringify(
        (afterFirst.validationRuns as ValidationRun[]).find(
          (r) => r.validationRunId === first.run.validationRunId,
        ),
      ),
    );
    for (const store of [
      'batches',
      'cases',
      'importReports',
      'screeningRuns',
      'candidatePairs',
      'decisionEntries',
      'reviewerComments',
    ] as const) {
      expect(JSON.stringify(afterSecond[store])).toBe(JSON.stringify(afterImport[store]));
    }
    // Import-time Findings (no run) are retained unchanged and never repeated by a run.
    expect(JSON.stringify(findingsOf(all, null))).toBe(
      JSON.stringify(findingsOf(afterImport.findings as Finding[], null)),
    );
    expect(findingsOf(all, null).map((f) => f.ruleId)).toContain('IMPORT-DUP-REFERENCE');
    expect(f2.some((f) => IMPORT_RULE_IDS.includes(f.ruleId))).toBe(false);
    // Earlier stored Findings are a prefix of the stored Findings: nothing was rewritten.
    for (const earlier of afterFirst.findings as Finding[]) {
      expect(all).toContainEqual(earlier);
    }
  });

  it('records the exact Severity_Configuration it applied, and its identifier hashes that snapshot', async () => {
    const db = await fresh.open();
    await importA(db);
    const outcome = await validationHarness(db).service.validateAllCases({ referenceDate: REF });
    if (outcome.kind !== 'committed') throw new Error(outcome.kind);
    const stored = (await runsById(db)).get(outcome.run.validationRunId);
    if (stored === undefined) throw new Error('run not stored');
    // Snapshot = rule id -> severity of the bundled configuration file.
    expect(stored.severityConfiguration).toEqual(
      severityConfigurationOf(DEFAULT_VALIDATION_CONFIG_FILE),
    );
    // Identifier computed independently: sev_ + first 16 hex of SHA-256(canonical JSON).
    const hex = createHash('sha256')
      .update(canonicalJson(stored.severityConfiguration), 'utf8')
      .digest('hex');
    expect(stored.severityConfigurationId).toBe(`sev_${hex.slice(0, 16)}`);
    // Every stored Finding of the run carries the severity of the snapshot for its rule.
    const findings = await db.getAllFromIndex(
      'findings',
      'by_validationRunId',
      stored.validationRunId,
    );
    for (const f of findings) expect(f.severity).toBe(stored.severityConfiguration[f.ruleId]);
  });

  it('a run with a different (valid) Severity_Configuration records and applies that one', async () => {
    const db = await fresh.open();
    await importA(db);
    const changed: ValidationConfigFile = {
      ...DEFAULT_VALIDATION_CONFIG_FILE,
      rules: DEFAULT_VALIDATION_CONFIG_FILE.rules.map((rule) =>
        rule.id === 'BLANK-DOSE' ? { ...rule, severity: 'Information' } : rule,
      ),
    };
    const base = await validationHarness(db).service.validateAllCases({ referenceDate: REF });
    const other = await validationHarness(db, {
      idStart: 0x400000,
      service: { validationConfigFile: changed },
    }).service.validateAllCases({ referenceDate: REF });
    if (base.kind !== 'committed' || other.kind !== 'committed') throw new Error('not committed');
    expect(other.run.severityConfiguration['BLANK-DOSE']).toBe('Information');
    expect(base.run.severityConfiguration['BLANK-DOSE']).toBe('Warning');
    expect(other.run.severityConfigurationId).not.toBe(base.run.severityConfigurationId);
    const dose = await db.getAllFromIndex('findings', 'by_ruleId', 'BLANK-DOSE');
    expect(
      dose.filter((f) => f.validationRunId === other.run.validationRunId).map((f) => f.severity),
    ).toEqual(['Information']);
    expect(
      dose.filter((f) => f.validationRunId === base.run.validationRunId).map((f) => f.severity),
    ).toEqual(['Warning']);
  });

  it('a new Reference_Date is attached to its own run only', async () => {
    const db = await fresh.open();
    await importA(db);
    const harness = validationHarness(db);
    const early = await harness.service.validateAllCases({ referenceDate: EARLY_REF });
    const later = await harness.service.validateAllCases({ referenceDate: REF });
    if (early.kind !== 'committed' || later.kind !== 'committed') throw new Error('not committed');
    const runs = await runsById(db);
    expect(runs.get(early.run.validationRunId)?.referenceDate).toBe(EARLY_REF);
    expect(runs.get(later.run.validationRunId)?.referenceDate).toBe(REF);
    const after = await db.getAllFromIndex('findings', 'by_ruleId', 'DATE-SEQ-AFTER-REFERENCE');
    expect(after.length).toBeGreaterThan(0);
    expect(after.every((f) => f.validationRunId === early.run.validationRunId)).toBe(true);
  });
});

describe('ValidationService: refusals and failures store nothing of the run', () => {
  async function prepared(): Promise<{ db: PnssfDatabase; before: Dump; runs: number }> {
    const db = await fresh.open();
    await importA(db);
    const ok = await validationHarness(db, { idStart: 0x380000 }).service.validateAllCases({
      referenceDate: REF,
    });
    if (ok.kind !== 'committed') throw new Error('setup run not committed');
    const before = await dumpStores(db);
    return { db, before, runs: before.validationRuns.length };
  }

  it.each(['', ' 2026-11-02', '2026-02-30', '2026-13-01', '02/11/2026', '2026-11', '20261102'])(
    'refuses the Reference_Date %j before reading or writing anything',
    async (referenceDate) => {
      const { db, before } = await prepared();
      const outcome = await validationHarness(db).service.validateAllCases({ referenceDate });
      expect(outcome).toEqual({ kind: 'refused', reason: 'invalid-reference-date' });
      expect(JSON.stringify(await dumpStores(db))).toBe(JSON.stringify(before));
    },
  );

  it('refuses an unusable configuration and stores nothing', async () => {
    const { db, before } = await prepared();
    const broken = { ...DEFAULT_VALIDATION_CONFIG_FILE, rules: [] } as ValidationConfigFile;
    const outcome = await validationHarness(db, {
      service: { validationConfigFile: broken },
    }).service.validateAllCases({ referenceDate: REF });
    expect(outcome).toEqual({ kind: 'refused', reason: 'invalid-configuration' });
    expect(JSON.stringify(await dumpStores(db))).toBe(JSON.stringify(before));
  });

  it('refuses when no case is stored, without an operation marker', async () => {
    const db = await fresh.open();
    const before = await dumpStores(db);
    const outcome = await validationHarness(db).service.validateAllCases({ referenceDate: REF });
    expect(outcome).toEqual({ kind: 'refused', reason: 'no-cases' });
    expect(JSON.stringify(await dumpStores(db))).toBe(JSON.stringify(before));
  });

  it('a Read_Only_Tab is refused at the runWrite boundary before T1', async () => {
    const { db, before } = await prepared();
    const readOnly: WriterRole = {
      role: () => 'read-only',
      readOnlyReason: () => 'lock-held-elsewhere',
    };
    const outcome = await validationHarness(db, { writer: readOnly }).service.validateAllCases({
      referenceDate: REF,
    });
    expect(outcome.kind).toBe('not-saved');
    if (outcome.kind === 'not-saved') expect(outcome.write.kind).toBe('not-writer');
    expect(JSON.stringify(await dumpStores(db))).toBe(JSON.stringify(before));
  });

  it('losing the writer role during preparation stores no run and no Finding', async () => {
    const { db, before, runs } = await prepared();
    let writer = true;
    const role: WriterRole = {
      role: () => (writer ? 'writer' : 'read-only'),
      readOnlyReason: () => (writer ? null : 'lock-held-elsewhere'),
    };
    const held = heldHasher();
    const pending = validationHarness(db, {
      writer: role,
      hasher: held.hasher,
    }).service.validateAllCases({ referenceDate: REF });
    await held.entered;
    writer = false;
    held.open();
    const outcome = await pending;
    expect(outcome.kind).toBe('not-saved');
    if (outcome.kind === 'not-saved') {
      expect(outcome.write).toMatchObject({ kind: 'not-writer', failureRecorded: true });
    }
    const after = await dumpStores(db);
    expect(after.validationRuns).toHaveLength(runs);
    expect(dataStores(after)).toBe(dataStores(before));
    const markers = (after.operations as { kind: string; status: string }[]).filter(
      (m) => m.kind === 'validation-run',
    );
    expect(markers.map((m) => m.status).sort()).toEqual(['committed', 'failed']);
  });

  it('a write committed elsewhere after the run started makes it stale; nothing is stored', async () => {
    const { db, before } = await prepared();
    const held = heldHasher();
    const pending = validationHarness(db, { hasher: held.hasher }).service.validateAllCases({
      referenceDate: REF,
    });
    await held.entered;
    const newer = await importBLater(db); // commits while validation is being prepared
    held.open();
    const outcome = await pending;
    expect(outcome.kind).toBe('not-saved');
    if (outcome.kind === 'not-saved') expect(outcome.write.kind).toBe('stale');
    const after = await dumpStores(db);
    // Only the other import added items; the validation run added none.
    const runs = after.validationRuns as ValidationRun[];
    expect(runs).toHaveLength(before.validationRuns.length + 1);
    expect(runs.at(-1)?.recordIds).toEqual(newer);
    for (const item of before.validationRuns) expect(runs).toContainEqual(item);
    for (const item of before.findings) expect(after.findings).toContainEqual(item);
  });

  it('cancellation during preparation stores nothing', async () => {
    const { db, before } = await prepared();
    const held = heldHasher();
    const controller = new AbortController();
    const pending = validationHarness(db, { hasher: held.hasher }).service.validateAllCases({
      referenceDate: REF,
      signal: controller.signal,
    });
    await held.entered;
    controller.abort();
    held.open();
    const outcome = await pending;
    expect(outcome.kind).toBe('not-saved');
    if (outcome.kind === 'not-saved') expect(outcome.write.kind).toBe('cancelled');
    expect(dataStores(await dumpStores(db))).toBe(dataStores(before));
  });

  it('a browser abort inside the commit transaction (quota) leaves no partial run or Finding', async () => {
    const { db, before } = await prepared();
    const original = IDBObjectStore.prototype.add;
    let aborted = false;
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['add']>
    ) {
      const request = original.apply(this, args);
      // Abort after some Findings of the run were added, as a full device would.
      if (this.name === 'findings' && !aborted) {
        aborted = true;
        (this.transaction as unknown as { _abort: (name: string) => void })._abort(
          'QuotaExceededError',
        );
      }
      return request;
    });
    const outcome = await validationHarness(db).service.validateAllCases({ referenceDate: REF });
    vi.restoreAllMocks();
    expect(aborted).toBe(true);
    expect(outcome.kind).toBe('not-saved');
    if (outcome.kind === 'not-saved') expect(outcome.write.kind).toBe('aborted');
    expect(dataStores(await dumpStores(db))).toBe(dataStores(before));
  });
});

describe('Case list after validation runs: latest run covering each record (design 4)', () => {
  function query(extra: Partial<CaseListQuery>): CaseListQuery {
    return { ...DEFAULT_CASE_LIST_QUERY, ...extra };
  }

  it('shows import-time Findings plus the latest covering run, keeps every run stored, and the task 13.1 filters follow it', async () => {
    const db = await fresh.open();
    const recordsA = await importA(db);
    const harness = validationHarness(db);
    const early = await harness.service.validateAllCases({ referenceDate: EARLY_REF });
    if (early.kind !== 'committed') throw new Error(early.kind);
    // A later import whose own run covers only its new record.
    const recordsB = await importBLater(db);
    const reader = createCaseReader({ openDatabase: () => Promise.resolve(db) });
    const allFindings = await db.getAll('findings');
    const runs = await db.getAll('validationRuns');
    const importRunB = runs.find((r) => r.recordIds.includes(recordsB[0] as RecordId));
    if (importRunB === undefined) throw new Error('no import run for B');

    /** Oracle: import-time Findings of the record plus those of the given run. */
    function expectedFor(recordId: RecordId, runId: string): Finding[] {
      return allFindings.filter(
        (f) =>
          f.recordId === recordId && (f.validationRunId === null || f.validationRunId === runId),
      );
    }
    function counts(list: readonly Finding[]) {
      const c = { Error: 0, Warning: 0, Information: 0 };
      for (const f of list) c[f.severity] += 1;
      return c;
    }

    let entries = await reader.listCases();
    expect(entries).toHaveLength(5);
    for (const entry of entries) {
      const runId = recordsA.includes(entry.recordId)
        ? early.run.validationRunId
        : importRunB.validationRunId;
      const expected = expectedFor(entry.recordId, runId);
      expect(entry.findingCounts).toEqual(counts(expected));
      expect(entry.ruleIds).toEqual([...new Set(expected.map((f) => f.ruleId))].sort());
      const detail = await reader.getCase(entry.recordId);
      expect(detail?.validationRun?.validationRunId).toBe(runId);
      expect(detail?.findings.map((f) => f.findingId).sort()).toEqual(
        expected.map((f) => f.findingId).sort(),
      );
    }
    // Repeated-reference Findings recorded at import are still shown for both SYN-0001 rows.
    const dup = entries.filter((e) => e.ruleIds.includes('IMPORT-DUP-REFERENCE'));
    expect(dup.map((e) => e.caseReference.text)).toEqual(['SYN-0001', 'SYN-0001']);
    // Rule filter: only records whose latest run recorded the after-reference rule (A only).
    const afterRef = queryCases(entries, query({ ruleId: 'DATE-SEQ-AFTER-REFERENCE' }));
    expect(afterRef.map((e) => e.recordId).sort()).toEqual([...recordsA].sort());
    // Severity filter: Error only where MIP-PATIENT-SEX is blank (SYN-0003).
    const errors = queryCases(entries, query({ severity: 'Error' }));
    expect(errors.map((e) => e.caseReference.text)).toEqual(['SYN-0003']);
    // Search is unchanged by validation.
    expect(
      queryCases(entries, query({ search: 'syn-0002' })).map((e) => e.caseReference.text),
    ).toEqual(['SYN-0002']);

    // A new run with the later Reference_Date becomes the latest for every record.
    const storedBefore = await db.getAll('findings');
    // Its clock is later than the second import, so it is the latest run for every record.
    const laterClock = createFixedStepClock('2026-11-10T09:00:00.000Z', 1000);
    const later = await validationHarness(db, {
      idStart: 0x600000,
      runWrite: { clock: laterClock },
      service: { clock: laterClock },
    }).service.validateAllCases({ referenceDate: REF });
    if (later.kind !== 'committed') throw new Error(later.kind);
    entries = await reader.listCases();
    for (const entry of entries) {
      const detail = await reader.getCase(entry.recordId);
      expect(detail?.validationRun?.validationRunId).toBe(later.run.validationRunId);
    }
    expect(queryCases(entries, query({ ruleId: 'DATE-SEQ-AFTER-REFERENCE' }))).toEqual([]);
    expect(
      queryCases(entries, query({ severity: 'Error' })).map((e) => e.caseReference.text),
    ).toEqual(['SYN-0003']);
    // The earlier run's Findings are still stored, unchanged.
    const storedAfter = await db.getAll('findings');
    for (const f of storedBefore) expect(storedAfter).toContainEqual(f);
    expect(
      storedAfter.filter((f) => f.validationRunId === early.run.validationRunId).length,
    ).toBeGreaterThan(0);
    // Counts equal the oracle for the new latest run.
    for (const entry of entries) {
      expect(entry.findingCounts).toEqual(
        counts(
          storedAfter.filter(
            (f) =>
              f.recordId === entry.recordId &&
              (f.validationRunId === null || f.validationRunId === later.run.validationRunId),
          ),
        ),
      );
    }
    // Scientific content of the later run equals the import-time run for the same records.
    const importRunA = runs.find((r) => r.recordIds.includes(recordsA[0] as RecordId));
    expect(
      scientificLines(
        storedAfter.filter(
          (f) => f.validationRunId === later.run.validationRunId && f.recordId !== recordsB[0],
        ),
      ),
    ).toEqual(
      scientificLines(storedAfter.filter((f) => f.validationRunId === importRunA?.validationRunId)),
    );
    expect(scientificContent(storedAfter[0] as Finding)).not.toHaveProperty('findingId');
  });

  it('runs with the same creation time: the later ValidationRun_ID is the latest (documented tie-breaker)', async () => {
    const db = await fresh.open();
    await importA(db);
    const frozen = createFixedStepClock('2026-11-05T10:00:00.000Z', 0);
    const harness = validationHarness(db, {
      runWrite: { clock: frozen },
      service: { clock: frozen },
    });
    const early = await harness.service.validateAllCases({ referenceDate: EARLY_REF });
    const later = await harness.service.validateAllCases({ referenceDate: REF });
    if (early.kind !== 'committed' || later.kind !== 'committed') throw new Error('not committed');
    expect(early.run.createdAt).toBe(later.run.createdAt);
    expect(early.run.validationRunId < later.run.validationRunId).toBe(true);
    const reader = createCaseReader({ openDatabase: () => Promise.resolve(db) });
    for (const entry of await reader.listCases()) {
      const detail = await reader.getCase(entry.recordId);
      expect(detail?.validationRun?.validationRunId).toBe(later.run.validationRunId);
    }
  });
});
