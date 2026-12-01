// @vitest-environment node
// Task 21.1: BackupService over fake-indexeddb with real imports, validation, screening, review, and
// comment services (design 9.1; ADS-18.1 to ADS-18.9, ADS-18.13, ADS-18.14). Covers the exact file,
// ten item types, fidelity, the checksum, the privacy and identifier refusals, unsupported values,
// the 20,000,000-byte limit, one read-only transaction, and that a backup changes nothing.
// All data is invented. No assertion prints a stored value.
import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import { IDBDatabase } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canonicalJson } from '../../src/core/canonical-json.ts';
import {
  BACKUP_ITEM_TYPES,
  BACKUP_MAX_BYTES,
  TRUSTED_FIELD_NAMES,
} from '../../src/core/backup/index.ts';
import type { BackupFile, Hasher, ItemType } from '../../src/core/types.ts';
import type { BackupOutcome } from '../../src/services/backup-service.ts';
import type { PnssfDatabase } from '../../src/storage/index.ts';
import {
  BACKUP_FILE_NAME,
  T_BACKUP,
  backupFixture,
  backupHarness,
  parseBackup,
} from '../support/backup.ts';
import { createRecordingHasher } from '../support/fakes.ts';
import { dumpStores, storeRevision } from '../support/import.ts';
import { withFreshIndexedDb } from '../support/storage.ts';

const fresh = withFreshIndexedDb();
const TIMEOUT_MS = 120_000;
const STRONG = 'someone@example.org';
const WEAK = 'Seen by Reviewer Alpha';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

const STORE_OF: Readonly<Record<ItemType, string>> = {
  batch: 'batches',
  case: 'cases',
  importReport: 'importReports',
  validationRun: 'validationRuns',
  finding: 'findings',
  screeningConfig: 'screeningConfigs',
  screeningRun: 'screeningRuns',
  candidatePair: 'candidatePairs',
  reviewerComment: 'reviewerComments',
  decisionEntry: 'decisionEntries',
};
const TEN_STORES = Object.values(STORE_OF);

function sectionItems(file: BackupFile, type: ItemType): unknown[] {
  const s = file.sections;
  const map: Record<ItemType, unknown[]> = {
    batch: s.sourceData.batches,
    case: s.sourceData.cases,
    importReport: s.ruleOutput.importReports,
    validationRun: s.ruleOutput.validationRuns,
    finding: s.ruleOutput.findings,
    screeningConfig: s.ruleOutput.screeningConfigs,
    screeningRun: s.ruleOutput.screeningRuns,
    candidatePair: s.ruleOutput.candidatePairs,
    reviewerComment: s.humanComments.reviewerComments,
    decisionEntry: s.reviewDispositions.decisionEntries,
  };
  return map[type];
}

function started(outcome: BackupOutcome): Extract<BackupOutcome, { kind: 'download-started' }> {
  if (outcome.kind !== 'download-started')
    throw new Error(`expected a download, got ${outcome.kind}`);
  return outcome;
}

async function filled(): Promise<PnssfDatabase> {
  const db = await fresh.open();
  await backupFixture(db);
  return db;
}

/** Observes every transaction opened from now on, with its requested and actual mode. */
function observeTransactions() {
  const spy = vi.spyOn(IDBDatabase.prototype, 'transaction');
  return () =>
    spy.mock.calls.map((call, index) => ({
      stores: ([] as string[]).concat(call[0] as string | string[]),
      requestedMode: call[1],
      actualMode: (spy.mock.results[index]?.value as { mode?: string } | undefined)?.mode,
    }));
}

function silenceConsole() {
  return (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) =>
    vi.spyOn(console, name).mockImplementation(() => undefined),
  );
}

describe('the backup of real stored data', () => {
  it(
    'is one file with the exact version 1 schema and every one of the ten item types',
    async () => {
      const db = await filled();
      const { service, downloads } = backupHarness(db);
      const outcome = started(await service.createBackup());
      expect(downloads).toHaveLength(1);
      const file = downloads[0];
      if (file === undefined) throw new Error('no download');
      expect(file.fileName).toBe(BACKUP_FILE_NAME);
      expect(file.mediaType).toBe('application/json;charset=utf-8');
      const parsed = parseBackup(file);
      expect(Object.keys(parsed)).toEqual([
        'format',
        'formatVersion',
        'appVersion',
        'exportedAt',
        'notice',
        'disclaimer',
        'counts',
        'checksum',
        'sections',
      ]);
      expect(parsed).toMatchObject({
        format: 'pnssf-backup',
        formatVersion: 1,
        appVersion: '0.1.0',
        exportedAt: T_BACKUP,
        notice: 'Synthetic demonstration data only. Not a regulatory record.',
        disclaimer:
          'Not encrypted. Not a regulatory-compliant audit trail. Do not store real patient information.',
      });
      expect(Object.keys(parsed.counts)).toEqual([...BACKUP_ITEM_TYPES]);
      for (const type of BACKUP_ITEM_TYPES) {
        expect(parsed.counts[type], type).toBe(sectionItems(parsed, type).length);
        expect(parsed.counts[type], `${type} is present in the fixture`).toBeGreaterThan(0);
      }
      expect(parsed.sections.aiSuggestions).toEqual([]);
      expect(parsed.sections.humanDecisions).toEqual([]);
      expect(outcome.counts).toEqual(parsed.counts);
      expect(outcome.byteLength).toBe(Buffer.byteLength(file.text, 'utf8'));
      expect(outcome.fileName).toBe(BACKUP_FILE_NAME);
    },
    TIMEOUT_MS,
  );

  it(
    'keeps every stored item, field, identifier, and provenance unchanged',
    async () => {
      const db = await filled();
      const dump = await dumpStores(db);
      const { service, downloads } = backupHarness(db);
      started(await service.createBackup());
      const parsed = parseBackup(downloads[0] as never);
      for (const type of BACKUP_ITEM_TYPES) {
        const stored = dump[STORE_OF[type] as keyof typeof dump];
        const backed = sectionItems(parsed, type);
        expect(backed.length, type).toBe(stored.length);
        const canonicalBacked = new Set(backed.map((item) => canonicalJson(item)));
        for (const item of stored) {
          expect(canonicalBacked.has(canonicalJson(item)), type).toBe(true);
        }
      }
      // Batch provenance, explanations, configuration envelopes, and historical snapshots survive.
      const batchIds = new Set(parsed.sections.sourceData.batches.map((b) => b.batchId));
      for (const c of parsed.sections.sourceData.cases) {
        expect(c.batchId === undefined || batchIds.has(c.batchId)).toBe(true);
      }
      for (const pair of parsed.sections.ruleOutput.candidatePairs) {
        expect(pair.explanation.label).toBe('Rule output');
        expect(pair.configurationVersion).toMatch(/^cfg_[0-9a-f]{16}$/);
      }
      for (const env of parsed.sections.ruleOutput.screeningConfigs) {
        expect(Object.keys(env).sort()).toEqual(['config', 'configurationVersion']);
      }
      const entry = parsed.sections.reviewDispositions.decisionEntries[0];
      expect(entry?.signalOutcomes).toBeDefined();
      expect(entry?.configurationVersion).toMatch(/^cfg_/);
    },
    TIMEOUT_MS,
  );

  it(
    'orders every collection by its primary key, decisions by time then id',
    async () => {
      const db = await filled();
      const { service, downloads } = backupHarness(db);
      started(await service.createBackup());
      const parsed = parseBackup(downloads[0] as never);
      const ascending = (values: string[]) =>
        expect(values).toEqual([...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
      ascending(parsed.sections.sourceData.batches.map((x) => x.batchId));
      ascending(parsed.sections.sourceData.cases.map((x) => x.recordId));
      ascending(parsed.sections.ruleOutput.importReports.map((x) => x.reportId));
      ascending(parsed.sections.ruleOutput.findings.map((x) => x.findingId));
      ascending(parsed.sections.ruleOutput.screeningRuns.map((x) => x.screeningRunId));
      ascending(parsed.sections.ruleOutput.candidatePairs.map((x) => `${x.runId}/${x.pairKey}`));
      ascending(parsed.sections.humanComments.reviewerComments.map((x) => x.commentId));
      ascending(
        parsed.sections.reviewDispositions.decisionEntries.map(
          (x) => `${x.recordedAt}/${x.decisionEntryId}`,
        ),
      );
    },
    TIMEOUT_MS,
  );

  it(
    'has a checksum equal to SHA-256 of the canonical JSON of the parsed sections',
    async () => {
      const db = await filled();
      const hasher = createRecordingHasher();
      const { service, downloads } = backupHarness(db, { hasher });
      started(await service.createBackup());
      const parsed = parseBackup(downloads[0] as never);
      expect(parsed.checksum.algorithm).toBe('SHA-256');
      expect(parsed.checksum.value).toMatch(/^[0-9a-f]{64}$/);
      expect(parsed.checksum.value).toBe(sha(canonicalJson(parsed.sections)));
      expect(hasher.inputs[0]).toBe(canonicalJson(parsed.sections));
      // The header is outside the checksum: the same text was not hashed as a whole file.
      expect(hasher.inputs.every((text) => !text.includes('"pnssf-backup"'))).toBe(true);
    },
    TIMEOUT_MS,
  );

  it(
    'is deterministic, and the checksum changes when stored content changes',
    async () => {
      const db = await filled();
      const first = backupHarness(db);
      started(await first.service.createBackup());
      const second = backupHarness(db);
      started(await second.service.createBackup());
      expect(second.downloads[0]?.text).toBe(first.downloads[0]?.text);
      const some = (await db.getAll('cases'))[0];
      if (some === undefined) throw new Error('fixture');
      await db.put('cases', { ...some, rowNumber: some.rowNumber + 1000 });
      const third = backupHarness(db);
      started(await third.service.createBackup());
      const before = parseBackup(first.downloads[0] as never).checksum.value;
      const after = parseBackup(third.downloads[0] as never).checksum.value;
      expect(after).not.toBe(before);
    },
    TIMEOUT_MS,
  );

  it('backs up an empty store as a valid file with zero counts', async () => {
    const db = await fresh.open();
    const { service, downloads } = backupHarness(db);
    const outcome = started(await service.createBackup());
    expect(outcome.itemCount).toBe(0);
    const parsed = parseBackup(downloads[0] as never);
    expect(Object.values(parsed.counts)).toEqual(Array(10).fill(0));
    for (const type of BACKUP_ITEM_TYPES) expect(sectionItems(parsed, type)).toEqual([]);
    expect(parsed.checksum.value).toBe(sha(canonicalJson(parsed.sections)));
  });
});

describe('a backup changes nothing and needs no write access', () => {
  it(
    'reads in ONE read-only transaction over the ten stores and meta, then writes nothing',
    async () => {
      const db = await filled();
      const before = JSON.stringify(await dumpStores(db));
      const revision = await storeRevision(db);
      const markers = await db.count('operations');
      const opened = observeTransactions();
      const { service, downloads } = backupHarness(db);
      started(await service.createBackup());
      const transactions = opened();
      expect(transactions).toHaveLength(1);
      const only = transactions[0];
      expect(only?.requestedMode).toBe('readonly');
      expect(only?.actualMode).toBe('readonly');
      expect([...(only?.stores ?? [])].sort()).toEqual(['meta', ...TEN_STORES].sort());
      expect(only?.stores).not.toContain('operations');
      expect(downloads).toHaveLength(1);
      expect(JSON.stringify(await dumpStores(db))).toBe(before);
      expect(await storeRevision(db)).toBe(revision);
      // The fixture's own writes left their markers; a backup adds and removes none.
      expect(await db.count('operations')).toBe(markers);
    },
    TIMEOUT_MS,
  );

  it(
    'never asks for the writer lock and makes no network request',
    async () => {
      const db = await filled();
      const request = vi.fn(() =>
        Promise.reject(new Error('the writer lock must not be requested')),
      );
      vi.stubGlobal('navigator', { locks: { request, query: vi.fn() } });
      const fetchSpy = vi.fn(() => Promise.reject(new Error('no network')));
      vi.stubGlobal('fetch', fetchSpy);
      const { service } = backupHarness(db);
      started(await service.createBackup());
      expect(request).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    },
    TIMEOUT_MS,
  );
});

describe('privacy and identifier refusals', () => {
  it(
    'refuses a strong match, shows only safe fields, redacts nothing, and creates no file',
    async () => {
      const db = await filled();
      const consoles = silenceConsole();
      const target = (await db.getAll('cases'))[0];
      if (target === undefined) throw new Error('fixture');
      const planted = structuredClone(target);
      planted.source.narrative = {
        text: STRONG,
        blank: false,
        explicitUnknown: false,
        redacted: false,
      };
      await db.put('cases', planted);
      const before = JSON.stringify(await dumpStores(db));
      const hasher = createRecordingHasher();
      const { service, downloads } = backupHarness(db, { hasher });
      const outcome = await service.createBackup();
      expect(outcome).toEqual({
        kind: 'refused-privacy',
        field: 'sourceData.cases[].source.narrative.text',
        itemId: target.recordId,
        category: 'email-like',
        strength: 'strong',
      });
      expect(downloads).toHaveLength(0);
      expect(hasher.inputs).toHaveLength(0);
      expect(JSON.stringify(outcome)).not.toContain(STRONG);
      expect(JSON.stringify(await dumpStores(db))).toBe(before);
      for (const spy of consoles) expect(spy).not.toHaveBeenCalled();
    },
    TIMEOUT_MS,
  );

  it(
    'refuses a weak match too and never redacts the stored value',
    async () => {
      const db = await filled();
      const comment = (await db.getAll('reviewerComments'))[0];
      if (comment === undefined) throw new Error('fixture');
      await db.put('reviewerComments', { ...comment, text: WEAK });
      const { service, downloads } = backupHarness(db);
      const outcome = await service.createBackup();
      expect(outcome).toEqual({
        kind: 'refused-privacy',
        field: 'humanComments.reviewerComments[].text',
        itemId: comment.recordId,
        category: 'personal-name-like',
        strength: 'weak',
      });
      expect(downloads).toHaveLength(0);
      expect((await db.get('reviewerComments', comment.commentId))?.text).toBe(WEAK);
      expect(JSON.stringify(outcome)).not.toContain('Alpha');
    },
    TIMEOUT_MS,
  );

  it(
    'never shows a source file name, Case_Reference, or narrative in a refusal',
    async () => {
      const db = await filled();
      const target = (await db.getAll('cases'))[0];
      const batch = (await db.getAll('batches'))[0];
      if (target === undefined || batch === undefined) throw new Error('fixture');
      const planted = structuredClone(target);
      planted.source.narrative = {
        text: STRONG,
        blank: false,
        explicitUnknown: false,
        redacted: false,
      };
      await db.put('cases', planted);
      const { service } = backupHarness(db);
      const shown = JSON.stringify(await service.createBackup());
      expect(shown).not.toContain(target.caseReference.text);
      expect(shown).not.toContain(batch.fileName);
      expect(shown).not.toContain(batch.batchId);
    },
    TIMEOUT_MS,
  );

  it(
    'refuses a malformed identifier, a missing key, and a malformed sort key, with no file',
    async () => {
      const db = await filled();
      const found = (await db.getAll('findings'))[0];
      if (found === undefined) throw new Error('fixture');
      await db.delete('findings', found.findingId);
      await db.put('findings', { ...found, findingId: 'fnd_demo_1' });
      const { service, downloads } = backupHarness(db);
      expect(await service.createBackup()).toMatchObject({
        kind: 'refused-identifier',
        field: 'ruleOutput.findings[].findingId',
        reason: 'format',
      });
      await db.delete('findings', 'fnd_demo_1');
      await db.put('findings', found);
      const entry = (await db.getAll('decisionEntries'))[0];
      if (entry === undefined) throw new Error('fixture');
      await db.put('decisionEntries', { ...entry, recordedAt: 5 as unknown as string });
      expect(await service.createBackup()).toEqual({
        kind: 'refused-identifier',
        field: 'reviewDispositions.decisionEntries[].recordedAt',
        itemId: entry.decisionEntryId,
        reason: 'malformed',
      });
      expect(downloads).toHaveLength(0);
    },
    TIMEOUT_MS,
  );

  it(
    'refuses a batch that does not point at its own import report',
    async () => {
      const db = await filled();
      const batch = (await db.getAll('batches'))[0];
      if (batch === undefined) throw new Error('fixture');
      await db.put('batches', {
        ...batch,
        importReportId: 'rep_00000000-0000-4000-8000-0000000000aa',
      });
      const { service, downloads } = backupHarness(db);
      expect(await service.createBackup()).toEqual({
        kind: 'refused-identifier',
        field: 'sourceData.batches[].importReportId',
        itemId: null,
        reason: 'relationship',
      });
      expect(downloads).toHaveLength(0);
    },
    TIMEOUT_MS,
  );
});

describe('values JSON cannot represent exactly', () => {
  it.each([
    ['an undefined property', undefined],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
  ])(
    'refuses %s before any text, Blob, or download exists',
    async (_name, value) => {
      const db = await filled();
      const target = (await db.getAll('cases'))[0];
      if (target === undefined) throw new Error('fixture');
      const planted = { ...target, rowNumber: value as unknown as number };
      if (value === undefined) {
        (planted as Record<string, unknown>)['importedAt'] = undefined;
        planted.rowNumber = target.rowNumber;
      }
      await db.put('cases', planted);
      if (value === undefined) {
        const back = (await db.get('cases', target.recordId)) as unknown as Record<string, unknown>;
        expect(Object.hasOwn(back, 'importedAt')).toBe(true);
        expect(back['importedAt']).toBeUndefined();
      }
      const stringify = vi.spyOn(JSON, 'stringify');
      const hasher = createRecordingHasher();
      const { service, downloads } = backupHarness(db, { hasher });
      expect(await service.createBackup()).toEqual({ kind: 'failed', reason: 'not-representable' });
      expect(downloads).toHaveLength(0);
      expect(hasher.inputs).toHaveLength(0);
      // canonicalJson stringifies single strings; the whole file object is never serialized.
      const wholeFile = stringify.mock.calls.some(
        ([arg]) => typeof arg === 'object' && arg !== null,
      );
      expect(wholeFile).toBe(false);
    },
    TIMEOUT_MS,
  );
});

describe('service-level enforcement', () => {
  it(
    'refuses an invalid application version before any read',
    async () => {
      const db = await filled();
      const opened = observeTransactions();
      for (const appVersion of ['', 'v1', '1.0', '1.0.0.0', '1.0.0 ', 'x'.repeat(200)]) {
        const { service, downloads } = backupHarness(db, { appVersion });
        expect(await service.createBackup(), appVersion).toEqual({
          kind: 'failed',
          reason: 'invalid-app-version',
        });
        expect(downloads).toHaveLength(0);
      }
      expect(opened()).toHaveLength(0);
    },
    TIMEOUT_MS,
  );

  it('accepts a pre-release application version', async () => {
    const db = await fresh.open();
    const { service } = backupHarness(db, { appVersion: '1.2.3-rc.1' });
    expect((await service.createBackup()).kind).toBe('download-started');
  });

  it('refuses a timestamp that is not UTC ISO 8601 with milliseconds', async () => {
    const db = await fresh.open();
    for (const nowUtc of ['2026-11-08', '2026-11-08T09:10:11Z', '2026-13-40T09:10:11.123Z', 'x']) {
      const { service, downloads } = backupHarness(db, { nowUtc });
      expect(await service.createBackup(), nowUtc).toEqual({
        kind: 'failed',
        reason: 'invalid-timestamp',
      });
      expect(downloads).toHaveLength(0);
    }
  });

  it(
    'accepts a file of exactly the limit and refuses one byte more, with no download',
    async () => {
      const db = await filled();
      const probe = backupHarness(db);
      const size = started(await probe.service.createBackup()).byteLength;
      const exact = backupHarness(db, { maxBytes: size });
      started(await exact.service.createBackup());
      expect(exact.downloads).toHaveLength(1);
      const over = backupHarness(db, { maxBytes: size - 1 });
      expect(await over.service.createBackup()).toEqual({
        kind: 'refused-size',
        byteLength: size,
        limitBytes: size - 1,
      });
      expect(over.downloads).toHaveLength(0);
      expect(BACKUP_MAX_BYTES).toBe(20_000_000);
    },
    TIMEOUT_MS,
  );

  it(
    'measures the limit in UTF-8 bytes, not characters',
    async () => {
      const db = await filled();
      const target = (await db.getAll('cases'))[0];
      if (target === undefined) throw new Error('fixture');
      const planted = structuredClone(target);
      planted.source.narrative = {
        text: 'Données synthétiques à étudier',
        blank: false,
        explicitUnknown: false,
        redacted: false,
      };
      await db.put('cases', planted);
      const probe = backupHarness(db);
      started(await probe.service.createBackup());
      const text = probe.downloads[0]?.text ?? '';
      expect(Buffer.byteLength(text, 'utf8')).toBeGreaterThan(text.length);
      const limited = backupHarness(db, { maxBytes: text.length });
      expect((await limited.service.createBackup()).kind).toBe('refused-size');
      expect(limited.downloads).toHaveLength(0);
    },
    TIMEOUT_MS,
  );

  it(
    'reports a read failure and a download failure without changing the store',
    async () => {
      const db = await filled();
      const before = JSON.stringify(await dumpStores(db));
      const failingRead = backupHarness(db, { openDatabase: () => Promise.reject(new Error('x')) });
      expect(await failingRead.service.createBackup()).toEqual({
        kind: 'failed',
        reason: 'read-failed',
      });
      const failingDownload = backupHarness(db, {
        download: () => {
          throw new Error('blocked');
        },
      });
      expect(await failingDownload.service.createBackup()).toEqual({
        kind: 'failed',
        reason: 'download-failed',
      });
      expect(JSON.stringify(await dumpStores(db))).toBe(before);
    },
    TIMEOUT_MS,
  );

  it(
    'reports a hasher failure and a malformed digest as a checksum failure, with no download',
    async () => {
      const db = await filled();
      for (const hasher of [
        { sha256Hex: () => Promise.reject(new Error('no crypto')) },
        { sha256Hex: () => Promise.resolve('not-a-digest') },
      ] satisfies Hasher[]) {
        const { service, downloads } = backupHarness(db, { hasher });
        expect(await service.createBackup()).toEqual({ kind: 'failed', reason: 'checksum-failed' });
        expect(downloads).toHaveLength(0);
      }
    },
    TIMEOUT_MS,
  );

  it(
    'never downloads a file whose checksum no longer matches its text',
    async () => {
      const db = await filled();
      for (const wrongOn of [1, 2]) {
        let calls = 0;
        const hasher: Hasher = {
          sha256Hex: (text) => {
            calls += 1;
            return Promise.resolve(calls === wrongOn ? 'a'.repeat(64) : sha(text));
          },
        };
        const { service, downloads } = backupHarness(db, { hasher });
        expect(await service.createBackup(), `wrong digest on call ${wrongOn}`).toEqual({
          kind: 'failed',
          reason: 'integrity-check-failed',
        });
        expect(downloads).toHaveLength(0);
      }
    },
    TIMEOUT_MS,
  );

  it(
    'puts no stored text in the file name',
    async () => {
      const db = await filled();
      const { service } = backupHarness(db);
      const outcome = started(await service.createBackup());
      expect(outcome.fileName).toMatch(/^pnssf_backup_\d{8}T\d{9}Z\.json$/);
    },
    TIMEOUT_MS,
  );
});
describe('the trusted field names', () => {
  it(
    'cover every property name of real stored data except rule identifiers',
    async () => {
      const db = await filled();
      const { service, downloads } = backupHarness(db);
      started(await service.createBackup());
      const parsed = parseBackup(downloads[0] as never);
      const untrusted = new Set<string>();
      const visit = (value: unknown): void => {
        if (Array.isArray(value)) value.forEach(visit);
        else if (typeof value === 'object' && value !== null) {
          for (const [key, child] of Object.entries(value)) {
            if (!TRUSTED_FIELD_NAMES.has(key)) untrusted.add(key);
            visit(child);
          }
        }
      };
      // The section and collection names are fixed path prefixes of the gate, never walked keys.
      const fixedPrefixes = new Set([
        ...Object.keys(parsed.sections),
        ...Object.values(parsed.sections).flatMap((section) => Object.keys(section)),
      ]);
      visit(parsed.sections);
      for (const name of fixedPrefixes) untrusted.delete(name);
      // Only Validation and Severity rule identifiers (for example "BLANK-DOSE") are shown as {key}.
      const notRuleIdentifiers = [...untrusted].filter(
        (key) => !/^[A-Z][A-Z0-9]*(-[A-Z0-9]+)+$/.test(key),
      );
      expect(notRuleIdentifiers).toEqual([]);
    },
    TIMEOUT_MS,
  );
});

describe('invalid size overrides cannot weaken the limit', () => {
  it.each([Number.NaN, Number.POSITIVE_INFINITY, -1, 1.5, BACKUP_MAX_BYTES + 1])(
    'ignores the override %s and downloads a small file under the full limit',
    async (maxBytes) => {
      const db = await filled();
      const { service, downloads } = backupHarness(db, { maxBytes });
      expect((await service.createBackup()).kind).toBe('download-started');
      expect(downloads).toHaveLength(1);
    },
    TIMEOUT_MS,
  );

  it(
    'honours a valid zero limit: every file is refused, with no download',
    async () => {
      const db = await filled();
      const { service, downloads } = backupHarness(db, { maxBytes: 0 });
      expect(await service.createBackup()).toMatchObject({ kind: 'refused-size', limitBytes: 0 });
      expect(downloads).toHaveLength(0);
    },
    TIMEOUT_MS,
  );
});
