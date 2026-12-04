// @vitest-environment node
// Regression tests for the repeated-content warning of an import (repeated-import usability
// correction). Every record is invented (the shipped Sample_Dataset and SYN- rows).
//
// Checked here:
// - the Case_Content_Fingerprint method (order-independent, count-sensitive, every value counts);
// - an identical second import is warned about before anything is saved, and saves nothing;
// - "import again" with the shown fingerprint stores a new, separate batch and changes no
//   earlier record; a stale fingerprint is checked again;
// - a shared Case_Reference, a follow-up with a changed value, a subset of the cases, and the
//   same file name with different content are NOT warned about;
// - the same content under another file name or with other line breaks IS warned about;
// - batches without any new stored field (historical data) and batches added from a backup
//   are compared in the same way, and the stored ImportBatch shape is unchanged;
// - without the Local_Store dependency the ImportService behaves as before.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { caseContentFingerprint } from '../../src/core/intake/repeat-content.ts';
import type { SourceValue, StoredCase } from '../../src/core/types.ts';
import type { PnssfDatabase } from '../../src/storage/index.ts';
import { REQUIRED_HEADERS, caseFileText, withReference } from '../support/case-file.ts';
import { createRecordingHasher } from '../support/fakes.ts';
import { REFERENCE_DATE, dumpStores, fakeFile, importHarness } from '../support/import.ts';
import { buildRealBackup, parsedBackup, seedStore } from '../support/restore.ts';
import { withFreshIndexedDb } from '../support/storage.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FIRST = 'duplicate-sample-set-1-first-import.csv';
const SECOND = 'duplicate-sample-set-2-second-import.csv';
const fresh = withFreshIndexedDb();

function sampleText(name: string): string {
  return readFileSync(path.join(root, 'public/samples', name), 'utf8');
}

/** An import service that reads `db` for the repeated-content check. */
function checked(db: PnssfDatabase, idStart = 1) {
  return importHarness(db, { idStart, service: { db } }).service;
}

function importText(
  db: PnssfDatabase,
  name: string,
  text: string,
  idStart = 1,
  confirmed?: string,
) {
  return checked(db, idStart).importCaseFile({
    file: fakeFile(name, text),
    referenceDate: REFERENCE_DATE,
    ...(confirmed === undefined ? {} : { confirmedRepeatFingerprint: confirmed }),
  });
}

/** The data lines of a sample file (header excluded). */
function dataLines(name: string): { header: string; lines: string[] } {
  const [header, ...lines] = sampleText(name)
    .split('\n')
    .filter((line) => line.length > 0);
  if (header === undefined) throw new Error('empty sample');
  return { header, lines };
}

function sv(text: string): SourceValue {
  return { text, blank: text === '', explicitUnknown: false, redacted: false };
}

describe('Case_Content_Fingerprint', () => {
  const hasher = createRecordingHasher();
  const base = (ref: string, narrative: string) =>
    ({ caseReference: sv(ref), source: { narrative: sv(narrative) } }) as unknown as StoredCase;

  it('is independent of case order and ignores row numbers', async () => {
    const a = { ...base('SYN-1', 'x'), rowNumber: 2 };
    const b = { ...base('SYN-2', 'y'), rowNumber: 3 };
    const moved = { ...a, rowNumber: 9 };
    const one = await caseContentFingerprint([a, b], hasher);
    expect(one).toMatch(/^[0-9a-f]{64}$/);
    expect(await caseContentFingerprint([b, moved], hasher)).toBe(one);
  });

  it('counts repeated identical cases and changes when any value changes', async () => {
    const a = base('SYN-1', 'x');
    const one = await caseContentFingerprint([a], hasher);
    expect(await caseContentFingerprint([a, a], hasher)).not.toBe(one);
    expect(await caseContentFingerprint([base('SYN-1', 'x.')], hasher)).not.toBe(one);
    expect(await caseContentFingerprint([base('SYN-1 ', 'x')], hasher)).not.toBe(one);
    const redacted = { ...a, source: { narrative: { ...sv('x'), redacted: true } } };
    expect(await caseContentFingerprint([redacted as unknown as StoredCase], hasher)).not.toBe(one);
  });
});

describe('repeated import of identical case content', () => {
  it('warns before saving and saves nothing when the same file is imported again', async () => {
    const db = await fresh.open();
    const first = await importText(db, FIRST, sampleText(FIRST));
    expect(first.kind).toBe('committed');
    if (first.kind !== 'committed') throw new Error(first.kind);
    const before = await dumpStores(db);
    const again = await importText(db, FIRST, sampleText(FIRST), 0x2000);
    expect(again.kind).toBe('repeat-detected');
    if (again.kind !== 'repeat-detected') throw new Error(again.kind);
    expect(again.caseCount).toBe(16);
    expect(again.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(again.matches).toEqual([
      {
        batchId: first.batchId,
        fileName: FIRST,
        importedAt: first.report.createdAt,
        storedCaseCount: 16,
      },
    ]);
    // Nothing at all was written: no batch, case, report, finding, marker, or revision change.
    expect(await dumpStores(db)).toEqual(before);
  });

  it('imports again as a new batch only with the shown fingerprint and keeps earlier records', async () => {
    const db = await fresh.open();
    const first = await importText(db, FIRST, sampleText(FIRST));
    if (first.kind !== 'committed') throw new Error(first.kind);
    const firstCases = await db.getAll('cases');
    const warned = await importText(db, FIRST, sampleText(FIRST), 0x2000);
    if (warned.kind !== 'repeat-detected') throw new Error(warned.kind);

    // A different (stale) fingerprint does not authorize the repeat; the check runs again.
    const stale = await importText(db, FIRST, sampleText(FIRST), 0x3000, '0'.repeat(64));
    expect(stale.kind).toBe('repeat-detected');

    const repeated = await importText(db, FIRST, sampleText(FIRST), 0x4000, warned.fingerprint);
    expect(repeated.kind).toBe('committed');
    if (repeated.kind !== 'committed') throw new Error(repeated.kind);
    expect(repeated.batchId).not.toBe(first.batchId);
    expect(repeated.recordIds).toHaveLength(16);
    const cases = await db.getAll('cases');
    expect(cases).toHaveLength(32);
    // Every earlier record is unchanged; the new records are separate, with new Record_IDs.
    for (const earlier of firstCases) {
      expect(cases.find((c) => c.recordId === earlier.recordId)).toEqual(earlier);
    }
    expect(new Set(cases.map((c) => c.recordId)).size).toBe(32);
    expect(await db.getAll('batches')).toHaveLength(2);

    // A third attempt now names both earlier batches, in import order.
    const third = await importText(db, FIRST, sampleText(FIRST), 0x5000);
    if (third.kind !== 'repeat-detected') throw new Error(third.kind);
    expect(third.matches.map((m) => m.batchId)).toEqual([first.batchId, repeated.batchId]);
  });

  it('warns for the same content under another file name, with CRLF line breaks', async () => {
    const db = await fresh.open();
    await importText(db, FIRST, sampleText(FIRST));
    const renamed = await importText(
      db,
      'renamed-copy.csv',
      sampleText(FIRST).replaceAll('\n', '\r\n'),
      0x2000,
    );
    expect(renamed.kind).toBe('repeat-detected');
  });

  it('warns when the same rows come in another order (the stored content is identical)', async () => {
    const db = await fresh.open();
    await importText(db, FIRST, sampleText(FIRST));
    const { header, lines } = dataLines(FIRST);
    const reordered = [header, ...[...lines].reverse()].join('\n') + '\n';
    expect((await importText(db, FIRST, reordered, 0x2000)).kind).toBe('repeat-detected');
  });
});

describe('content that is not a repeat is imported without a warning', () => {
  it('a follow-up report that changes one value of one case', async () => {
    const db = await fresh.open();
    await importText(db, FIRST, sampleText(FIRST));
    const followUp = sampleText(FIRST).replace(
      'resolved without treatment.',
      'resolved without treatment. Follow-up: invented additional detail.',
    );
    expect(followUp).not.toBe(sampleText(FIRST));
    const outcome = await importText(db, FIRST, followUp, 0x2000);
    expect(outcome.kind).toBe('committed');
  });

  it('a file whose single case shares a Case_Reference and all values with a stored case', async () => {
    const db = await fresh.open();
    await importText(db, FIRST, sampleText(FIRST));
    const { header, lines } = dataLines(FIRST);
    const one = [header, lines[2]].join('\n') + '\n'; // DSS-0002 only
    const outcome = await importText(db, 'one-case.csv', one, 0x2000);
    expect(outcome.kind).toBe('committed');
  });

  it('the same file name with different content', async () => {
    const db = await fresh.open();
    await importText(db, FIRST, sampleText(FIRST));
    const outcome = await importText(db, FIRST, sampleText(SECOND), 0x2000);
    expect(outcome.kind).toBe('committed');
  });

  it('two different files that share Case_References but differ in content', async () => {
    const db = await fresh.open();
    const a = caseFileText(REQUIRED_HEADERS, [withReference('SYN-0101')]);
    const b = caseFileText(REQUIRED_HEADERS, [
      { ...withReference('SYN-0101'), narrative: 'Invented follow-up narrative.' },
    ]);
    expect((await importText(db, 'a.csv', a)).kind).toBe('committed');
    expect((await importText(db, 'b.csv', b, 0x2000)).kind).toBe('committed');
    expect(await db.getAll('cases')).toHaveLength(2);
  });
});

describe('compatibility with historical and restored data', () => {
  it('stores no new field on ImportBatch, so the Backup_File format is unchanged', async () => {
    const db = await fresh.open();
    await importText(db, FIRST, sampleText(FIRST));
    const [batch] = await db.getAll('batches');
    expect(Object.keys(batch ?? {}).sort()).toEqual(
      ['batchId', 'fileName', 'importReportId', 'importedAt', 'storedCaseCount'].sort(),
    );
  });

  it('detects a repeat of content that was added from a Local_Backup', async () => {
    const backup = parsedBackup(await buildRealBackup());
    const db = await fresh.open();
    await seedStore(db, backup);
    const before = await dumpStores(db);
    const outcome = await importText(db, FIRST, sampleText(FIRST), 0x7000);
    expect(outcome.kind).toBe('repeat-detected');
    if (outcome.kind !== 'repeat-detected') throw new Error(outcome.kind);
    expect(outcome.matches).toHaveLength(1);
    expect(outcome.matches[0]?.fileName).toBe(FIRST);
    expect(await dumpStores(db)).toEqual(before);
    const second = await importText(db, SECOND, sampleText(SECOND), 0x7100);
    expect(second.kind).toBe('repeat-detected');
  });

  it('without the Local_Store dependency no check is made (previous behaviour)', async () => {
    const db = await fresh.open();
    const plain = importHarness(db).service;
    const file = () => fakeFile(FIRST, sampleText(FIRST));
    expect((await plain.importCaseFile({ file: file(), referenceDate: REFERENCE_DATE })).kind).toBe(
      'committed',
    );
    const second = importHarness(db, { idStart: 0x2000 }).service;
    expect(
      (await second.importCaseFile({ file: file(), referenceDate: REFERENCE_DATE })).kind,
    ).toBe('committed');
  });

  it('a file that stores no case is never checked or warned about', async () => {
    const db = await fresh.open();
    const onlyHeader = REQUIRED_HEADERS.join(',') + '\r\n';
    expect((await importText(db, 'empty.csv', onlyHeader)).kind).toBe('committed');
    expect((await importText(db, 'empty.csv', onlyHeader, 0x2000)).kind).toBe('committed');
    expect(await db.getAll('batches')).toHaveLength(0);
  });
});
