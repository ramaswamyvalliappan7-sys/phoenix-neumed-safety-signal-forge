// Task 21.1: the Backup_File format, version 1 (design 1 and 9.1; ADS-18.1 to ADS-18.3, ADS-18.8,
// ADS-18.13, ADS-18.14). Pure tests over small valid sections. All data is invented.
import { createHash } from 'node:crypto';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canonicalJson } from '../../../src/core/canonical-json.ts';
import {
  BACKUP_DISCLAIMER,
  BACKUP_ITEM_TYPES,
  BACKUP_MAX_BYTES,
  BACKUP_MEDIA_TYPE,
  BACKUP_NOTICE,
  assembleBackupFile,
  backupChecksum,
  backupFileName,
  buildBackupSections,
  countBackupItems,
  effectiveBackupLimit,
  serializeBackupFile,
  sha256OfCanonical,
  utf8ByteLength,
  verifySerializedBackup,
  type BackupSections,
  type BackupStoreRows,
} from '../../../src/core/backup/index.ts';
import type { BackupFile, Hasher, IsoUtc } from '../../../src/core/types.ts';
import { validSections } from '../../support/backup-sections.ts';

const realHasher: Hasher = {
  sha256Hex: (text) => Promise.resolve(createHash('sha256').update(text, 'utf8').digest('hex')),
};
const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
const AT = '2026-11-08T09:10:11.123Z' as IsoUtc;

function rowsOf(s: BackupSections): BackupStoreRows {
  return {
    batches: s.sourceData.batches,
    cases: s.sourceData.cases,
    importReports: s.ruleOutput.importReports,
    validationRuns: s.ruleOutput.validationRuns,
    findings: s.ruleOutput.findings,
    screeningConfigs: s.ruleOutput.screeningConfigs,
    screeningRuns: s.ruleOutput.screeningRuns,
    candidatePairs: s.ruleOutput.candidatePairs,
    reviewerComments: s.humanComments.reviewerComments,
    decisionEntries: s.reviewDispositions.decisionEntries,
  };
}

async function fileOf(sections: BackupSections): Promise<BackupFile> {
  return assembleBackupFile({
    appVersion: '0.1.0',
    exportedAt: AT,
    sections,
    checksum: await backupChecksum(sections, realHasher),
  });
}

describe('the locked constants', () => {
  it('are the exact notice, disclaimer, media type, and limit', () => {
    expect(BACKUP_NOTICE).toBe('Synthetic demonstration data only. Not a regulatory record.');
    expect(BACKUP_DISCLAIMER).toBe(
      'Not encrypted. Not a regulatory-compliant audit trail. Do not store real patient information.',
    );
    expect(BACKUP_MEDIA_TYPE).toBe('application/json;charset=utf-8');
    expect(BACKUP_MAX_BYTES).toBe(20_000_000);
  });
});

describe('the version 1 file', () => {
  it('has exactly the designed header, six sections, and ten singular count keys', async () => {
    const sections = buildBackupSections(rowsOf(validSections()));
    const file = await fileOf(sections);
    expect(Object.keys(file)).toEqual([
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
    expect(file).toMatchObject({
      format: 'pnssf-backup',
      formatVersion: 1,
      appVersion: '0.1.0',
      exportedAt: AT,
      notice: BACKUP_NOTICE,
      disclaimer: BACKUP_DISCLAIMER,
    });
    expect(file.checksum.algorithm).toBe('SHA-256');
    expect(Object.keys(file.sections)).toEqual([
      'sourceData',
      'ruleOutput',
      'humanComments',
      'reviewDispositions',
      'aiSuggestions',
      'humanDecisions',
    ]);
    expect(Object.keys(file.sections.sourceData)).toEqual(['batches', 'cases']);
    expect(Object.keys(file.sections.ruleOutput)).toEqual([
      'importReports',
      'validationRuns',
      'findings',
      'screeningConfigs',
      'screeningRuns',
      'candidatePairs',
    ]);
    expect(Object.keys(file.sections.humanComments)).toEqual(['reviewerComments']);
    expect(Object.keys(file.sections.reviewDispositions)).toEqual(['decisionEntries']);
    expect(file.sections.aiSuggestions).toEqual([]);
    expect(file.sections.humanDecisions).toEqual([]);
    expect(Object.keys(file.counts)).toEqual([...BACKUP_ITEM_TYPES]);
    expect(Object.keys(file.counts).sort()).toEqual(
      [
        'batch',
        'case',
        'candidatePair',
        'decisionEntry',
        'finding',
        'importReport',
        'reviewerComment',
        'screeningConfig',
        'screeningRun',
        'validationRun',
      ].sort(),
    );
  });

  it('counts each type from the section arrays, one item each in the small fixture', () => {
    const sections = buildBackupSections(rowsOf(validSections()));
    expect(countBackupItems(sections)).toEqual({
      batch: 1,
      case: 1,
      importReport: 1,
      validationRun: 1,
      finding: 1,
      screeningConfig: 1,
      screeningRun: 1,
      candidatePair: 1,
      reviewerComment: 1,
      decisionEntry: 1,
    });
  });

  it('builds an empty backup with zero counts, empty sections, and a valid checksum', async () => {
    const empty = buildBackupSections({
      batches: [],
      cases: [],
      importReports: [],
      validationRuns: [],
      findings: [],
      screeningConfigs: [],
      screeningRuns: [],
      candidatePairs: [],
      reviewerComments: [],
      decisionEntries: [],
    });
    const file = await fileOf(empty);
    expect(Object.values(file.counts)).toEqual(Array(10).fill(0));
    expect(file.checksum.value).toBe(sha(canonicalJson(empty)));
    expect(await verifySerializedBackup(serializeBackupFile(file), file, realHasher)).toBe(true);
  });
});

describe('deterministic ordering', () => {
  it('orders by primary key, candidate pairs by run then Pair_Key, decisions by time then id', () => {
    const s = validSections();
    const pair = s.ruleOutput.candidatePairs[0];
    const entry = s.reviewDispositions.decisionEntries[0];
    if (pair === undefined || entry === undefined) throw new Error('fixture');
    const rows = rowsOf(s);
    const pairs = [
      { ...pair, runId: 'run_b', pairKey: 'rec_a|rec_b' },
      { ...pair, runId: 'run_a', pairKey: 'rec_b|rec_c' },
      { ...pair, runId: 'run_a', pairKey: 'rec_a|rec_b' },
    ] as unknown as BackupStoreRows['candidatePairs'];
    const entries = [
      { ...entry, decisionEntryId: 'dec_b', recordedAt: '2026-11-02T00:00:02.000Z' },
      { ...entry, decisionEntryId: 'dec_c', recordedAt: '2026-11-02T00:00:01.000Z' },
      { ...entry, decisionEntryId: 'dec_a', recordedAt: '2026-11-02T00:00:02.000Z' },
    ] as unknown as BackupStoreRows['decisionEntries'];
    const built = buildBackupSections({ ...rows, candidatePairs: pairs, decisionEntries: entries });
    expect(built.ruleOutput.candidatePairs.map((p) => `${p.runId}/${p.pairKey}`)).toEqual([
      'run_a/rec_a|rec_b',
      'run_a/rec_b|rec_c',
      'run_b/rec_a|rec_b',
    ]);
    expect(built.reviewDispositions.decisionEntries.map((d) => d.decisionEntryId)).toEqual([
      'dec_c',
      'dec_a',
      'dec_b',
    ]);
  });

  it('gives the same canonical JSON whatever the input order, and does not change its inputs', () => {
    const rows = rowsOf(validSections());
    const first = rows.batches[0];
    if (first === undefined) throw new Error('fixture');
    const batches = [
      { ...first, batchId: 'bat_b' },
      { ...first, batchId: 'bat_a' },
    ] as unknown as BackupStoreRows['batches'];
    const reversed = [...batches].reverse();
    const inputBefore = canonicalJson(batches);
    const a = buildBackupSections({ ...rows, batches });
    const b = buildBackupSections({ ...rows, batches: reversed });
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(a.sourceData.batches.map((x) => x.batchId)).toEqual(['bat_a', 'bat_b']);
    expect(canonicalJson(batches)).toBe(inputBefore);
    expect(a.sourceData.batches).not.toBe(batches);
    // The very same item objects are used: nothing is copied, rebuilt, or recalculated.
    expect(a.sourceData.batches[0]).toBe(batches[1]);
  });
});

describe('checksum and file consistency', () => {
  it('the serialized file holds exactly the sections whose canonical JSON was hashed', async () => {
    const sections = buildBackupSections(rowsOf(validSections()));
    const checksum = await backupChecksum(sections, realHasher);
    expect(checksum).toBe(sha(canonicalJson(sections)));
    expect(checksum).toMatch(/^[0-9a-f]{64}$/);
    const file = assembleBackupFile({ appVersion: '0.1.0', exportedAt: AT, sections, checksum });
    const text = serializeBackupFile(file);
    const parsed = JSON.parse(text) as BackupFile;
    expect(sha(canonicalJson(parsed.sections))).toBe(parsed.checksum.value);
    expect(parsed.checksum.value).toBe(checksum);
    expect(canonicalJson(parsed)).toBe(canonicalJson(file));
    expect(await verifySerializedBackup(text, file, realHasher)).toBe(true);
  });

  it('changes the checksum when any section content changes', async () => {
    const base = buildBackupSections(rowsOf(validSections()));
    const changed = buildBackupSections(rowsOf(validSections()));
    const only = changed.sourceData.cases[0];
    if (only === undefined) throw new Error('fixture');
    only.rowNumber += 1;
    expect(await backupChecksum(changed, realHasher)).not.toBe(
      await backupChecksum(base, realHasher),
    );
  });

  it('does not cover the header: the checksum is over sections only', async () => {
    const sections = buildBackupSections(rowsOf(validSections()));
    const checksum = await backupChecksum(sections, realHasher);
    const a = assembleBackupFile({ appVersion: '0.1.0', exportedAt: AT, sections, checksum });
    const b = assembleBackupFile({
      appVersion: '9.9.9',
      exportedAt: '2030-01-01T00:00:00.000Z' as IsoUtc,
      sections,
      checksum,
    });
    expect(a.checksum.value).toBe(b.checksum.value);
  });

  it('claims no authenticity: the file has no signature field and its notices do not claim proof', async () => {
    const file = await fileOf(buildBackupSections(rowsOf(validSections())));
    expect(Object.keys(file.checksum).sort()).toEqual(['algorithm', 'value']);
    const wording = `${file.notice} ${file.disclaimer}`.toLowerCase();
    for (const word of ['authentic', 'tamper', 'signed', 'verified', 'proof', 'secure']) {
      expect(wording.includes(word), word).toBe(false);
    }
  });

  it('cannot produce a file with a stale checksum: a change after hashing is detected', async () => {
    const sections = buildBackupSections(rowsOf(validSections()));
    const checksum = await backupChecksum(sections, realHasher);
    const file = assembleBackupFile({ appVersion: '0.1.0', exportedAt: AT, sections, checksum });
    // A section item changes after the hash was taken and before the text is built.
    const item = file.sections.sourceData.cases[0];
    if (item === undefined) throw new Error('fixture');
    item.rowNumber += 1;
    const text = serializeBackupFile(file);
    expect(await verifySerializedBackup(text, file, realHasher)).toBe(false);
    // The same holds when the counts or the header no longer match what was serialized.
    const other = await fileOf(buildBackupSections(rowsOf(validSections())));
    expect(await verifySerializedBackup(serializeBackupFile(other), file, realHasher)).toBe(false);
  });

  it('refuses text whose parsed sections no longer match the stored checksum', async () => {
    const file = await fileOf(buildBackupSections(rowsOf(validSections())));
    const edited = JSON.parse(serializeBackupFile(file)) as BackupFile;
    const only = edited.sections.sourceData.cases[0];
    if (only === undefined) throw new Error('fixture');
    only.rowNumber += 1;
    expect(await verifySerializedBackup(JSON.stringify(edited), file, realHasher)).toBe(false);
    expect(await verifySerializedBackup('{ not json', file, realHasher)).toBe(false);
  });
});

describe('values that JSON cannot represent exactly', () => {
  function withValue(value: unknown): BackupSections {
    const sections = buildBackupSections(rowsOf(validSections()));
    const only = sections.sourceData.cases[0] as unknown as Record<string, unknown> | undefined;
    if (only === undefined) throw new Error('fixture');
    only['importedAt'] = value;
    return sections;
  }

  it.each([
    ['undefined', undefined],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['a Date', new Date(0)],
    ['a function', () => 1],
    ['a bigint', 10n],
  ])('refuses %s with an error that carries no value', async (_name, value) => {
    await expect(backupChecksum(withValue(value), realHasher)).rejects.toBeInstanceOf(TypeError);
    try {
      await backupChecksum(withValue(value), realHasher);
    } catch (error) {
      expect(String(error)).not.toContain('2026-11-02');
    }
  });

  it('does not let serialization hide an undefined property: it fails verification', async () => {
    const file = await fileOf(buildBackupSections(rowsOf(validSections())));
    const header = file as unknown as Record<string, unknown>;
    header['appVersion'] = undefined;
    expect(await verifySerializedBackup(serializeBackupFile(file), file, realHasher)).toBe(false);
  });

  it('refuses a digest that is not 64 lowercase hexadecimal characters', async () => {
    for (const digest of ['', 'ABC', 'a'.repeat(63), 'A'.repeat(64), 'g'.repeat(64)]) {
      await expect(
        sha256OfCanonical('{}', { sha256Hex: () => Promise.resolve(digest) }),
      ).rejects.toThrow();
    }
  });
});

describe('file name and size', () => {
  it('builds the compact UTC millisecond name and nothing else', () => {
    expect(backupFileName(AT)).toBe('pnssf_backup_20261108T091011123Z.json');
    expect(backupFileName('2026-11-08T09:10:11.124Z' as IsoUtc)).not.toBe(backupFileName(AT));
    // Same millisecond, same name: absolute uniqueness is not guaranteed.
    expect(backupFileName(AT)).toBe(backupFileName(AT));
    for (const bad of [
      '2026-11-08',
      '2026-11-08T09:10:11Z',
      '2026-11-08T09:10:11.123+01:00',
      '2026-13-40T09:10:11.123Z',
      '2026-02-30T09:10:11.123Z',
      '../x',
      '',
    ]) {
      expect(backupFileName(bad as IsoUtc), bad).toBeNull();
    }
  });

  it('measures UTF-8 bytes, not characters', () => {
    expect(utf8ByteLength('abc')).toBe(3);
    expect(utf8ByteLength('é')).toBe(2);
    expect(utf8ByteLength('€')).toBe(3);
    expect(utf8ByteLength('😀')).toBe(4);
  });
});

describe('the effective size limit', () => {
  it('is exactly BACKUP_MAX_BYTES when no override is given', () => {
    expect(effectiveBackupLimit(undefined)).toBe(BACKUP_MAX_BYTES);
    expect(BACKUP_MAX_BYTES).toBe(20_000_000);
  });

  it('ignores every value that could weaken the limit, leaving the full maximum', () => {
    for (const invalid of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -1,
      -0.5,
      1.5,
      BACKUP_MAX_BYTES + 1,
      2 ** 60,
      '100',
      null,
      true,
    ]) {
      expect(effectiveBackupLimit(invalid), String(invalid)).toBe(BACKUP_MAX_BYTES);
    }
  });

  it('accepts a lower safe integer, including zero, and never exceeds the maximum', () => {
    expect(effectiveBackupLimit(0)).toBe(0);
    expect(effectiveBackupLimit(1234)).toBe(1234);
    expect(effectiveBackupLimit(BACKUP_MAX_BYTES)).toBe(BACKUP_MAX_BYTES);
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 ** 31 }), (n) => {
        const limit = effectiveBackupLimit(n);
        expect(limit).toBeLessThanOrEqual(BACKUP_MAX_BYTES);
        expect(Number.isNaN(limit)).toBe(false);
        expect(limit).toBe(Math.min(n, BACKUP_MAX_BYTES));
      }),
      { numRuns: 200 },
    );
  });
});
