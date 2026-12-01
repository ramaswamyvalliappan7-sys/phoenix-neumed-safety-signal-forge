// @vitest-environment node
// Task 22.1: the Backup_Validator, planRestore, and the read-only restore checker over
// fake-indexeddb (design 9.2; ADS-17.10, ADS-19.1 to ADS-19.4, ADS-19.7, ADS-19.8). Real Task 21.1
// backup data. All data is invented. No assertion prints a stored or rejected value.
import 'fake-indexeddb/auto';
import { IDBDatabase, IDBObjectStore } from 'fake-indexeddb';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canonicalJson } from '../../src/core/canonical-json.ts';
import {
  planRestore,
  validateBackup,
  type RestoreCheck,
  type RestoreRefusal,
  type RestoreStage,
} from '../../src/core/backup/index.ts';
import type { BackupFile, StoreSnapshotIndex } from '../../src/core/types.ts';
import { createBackupRestoreChecker } from '../../src/services/backup-restore-checker.ts';
import { dumpStores, storeRevision } from '../support/import.ts';
import {
  buildRealBackup,
  checkerFor,
  leaks,
  nodeHasher,
  parsedBackup,
  resign,
  sectionArray,
  seedStore,
} from '../support/restore.ts';
import { withFreshIndexedDb } from '../support/storage.ts';

const fresh = withFreshIndexedDb();
const TIMEOUT_MS = 120_000;
const STRONG = 'someone@example.org';
const WEAK = 'Seen by Reviewer Alpha';
const UNKNOWN_REC = 'rec_00000000-0000-4000-8000-0000000000aa';
const UNKNOWN_RUN = 'run_00000000-0000-4000-8000-0000000000aa';
const UNKNOWN_REP = 'rep_00000000-0000-4000-8000-0000000000aa';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function refused(check: RestoreCheck, stage: RestoreStage): RestoreRefusal {
  expect(check.ok).toBe(false);
  if (check.ok) throw new Error('expected a refusal');
  expect(check.stage).toBe(stage);
  expect(check.problems.length).toBeGreaterThan(0);
  expect(check.problems).toEqual(check.details.map((d) => d.message));
  // A refusal never carries a plan or a preview.
  expect(Object.keys(check).sort()).toEqual(['details', 'ok', 'problems', 'stage', 'truncated']);
  return check;
}
function accepted(check: RestoreCheck) {
  if (!check.ok)
    throw new Error(`expected acceptance, got ${check.stage}: ${check.problems.join(' | ')}`);
  return check;
}
async function seeded(
  options: Parameters<typeof seedStore>[2] = {},
): Promise<{ text: string; file: BackupFile; db: Awaited<ReturnType<typeof fresh.open>> }> {
  const text = await buildRealBackup();
  const file = parsedBackup(text);
  const db = await fresh.open();
  await seedStore(db, file, options);
  return { text, file, db };
}
/** Mutates a copy of the real backup, optionally re-signs it, and checks it against `db`. */
async function checkMutated(
  db: Awaited<ReturnType<typeof fresh.open>>,
  mutate: (file: BackupFile) => void,
  sign: false | { counts: boolean } = { counts: true },
): Promise<RestoreCheck> {
  const file = parsedBackup(await buildRealBackup());
  mutate(file);
  if (sign !== false) resign(file, sign);
  return checkerFor(db).check(JSON.stringify(file));
}
const firstOf = (file: BackupFile, type: Parameters<typeof sectionArray>[1]) => {
  const item = sectionArray(file, type)[0];
  if (item === undefined) throw new Error(`fixture has no ${type}`);
  return item;
};

describe('a valid Task 21.1 backup', () => {
  it(
    'is accepted into an empty store with every item new and the empty store revision',
    async () => {
      const text = await buildRealBackup();
      const file = parsedBackup(text);
      const db = await fresh.open();
      const check = accepted(await checkerFor(db).check(text));
      expect(check.preview.newItems).toEqual(file.counts);
      expect(Object.values(check.preview.identicalItems).every((n) => n === 0)).toBe(true);
      expect(check.preview.conflicts).toEqual([]);
      expect(check.preview.willOfferFullScreening).toBe(false);
      expect(check.plan.startRevision).toBe(0);
      expect(check.plan.adds.map((a) => a.store).sort()).toEqual(
        [
          'batches',
          'candidatePairs',
          'cases',
          'decisionEntries',
          'findings',
          'importReports',
          'reviewerComments',
          'screeningConfigs',
          'screeningRuns',
          'validationRuns',
        ].sort(),
      );
      // Every restored item is the parsed item, unchanged, in file order.
      const added = check.plan.adds.find((a) => a.store === 'candidatePairs')?.items;
      expect(added).toEqual(file.sections.ruleOutput.candidatePairs);
      expect(Object.isFrozen(added)).toBe(true);
    },
    TIMEOUT_MS,
  );

  it(
    'has the same Pair_Key in more than one run, which stays permissible',
    async () => {
      const file = parsedBackup(await buildRealBackup());
      const runsByKey = new Map<string, Set<unknown>>();
      for (const pair of sectionArray(file, 'candidatePair')) {
        const set = runsByKey.get(pair.pairKey as string) ?? new Set();
        set.add(pair.runId);
        runsByKey.set(pair.pairKey as string, set);
      }
      expect([...runsByKey.values()].some((runs) => runs.size > 1)).toBe(true);
      const db = await fresh.open();
      accepted(await checkerFor(db).check(JSON.stringify(file)));
    },
    TIMEOUT_MS,
  );

  it(
    'reports every item as already present when restored into the store it came from',
    async () => {
      const { text, file, db } = await seeded();
      const check = accepted(await checkerFor(db).check(text));
      expect(check.preview.identicalItems).toEqual(file.counts);
      expect(Object.values(check.preview.newItems).every((n) => n === 0)).toBe(true);
      expect(check.plan.adds).toEqual([]);
      expect(check.plan.startRevision).toBe(7);
      expect(check.preview.willOfferFullScreening).toBe(false);
    },
    TIMEOUT_MS,
  );

  it(
    'splits mixed existing and new items and offers a full screening when new cases join existing ones',
    async () => {
      const file0 = parsedBackup(await buildRealBackup());
      const caseId = firstOf(file0, 'case').recordId;
      const comment = firstOf(file0, 'reviewerComment').commentId;
      const decision = firstOf(file0, 'decisionEntry').decisionEntryId;
      const { text, file, db } = await seeded({
        skip: (type, item) =>
          (type === 'case' && item.recordId === caseId) ||
          (type === 'reviewerComment' && item.commentId === comment) ||
          (type === 'decisionEntry' && item.decisionEntryId === decision),
      });
      const check = accepted(await checkerFor(db).check(text));
      expect(check.preview.newItems).toMatchObject({
        case: 1,
        reviewerComment: 1,
        decisionEntry: 1,
      });
      expect(check.preview.identicalItems.case).toBe(file.counts.case - 1);
      expect(check.plan.adds.map((a) => a.store).sort()).toEqual([
        'cases',
        'decisionEntries',
        'reviewerComments',
      ]);
      expect(check.plan.adds.every((a) => a.items.length === 1)).toBe(true);
      expect(check.preview.willOfferFullScreening).toBe(true);
    },
    TIMEOUT_MS,
  );

  it(
    'lists new configurations as reference only unless they are the one in use',
    async () => {
      const text = await buildRealBackup();
      const version = firstOf(parsedBackup(text), 'screeningConfig').configurationVersion as string;
      const db = await fresh.open();
      const other = accepted(await checkerFor(db).check(text));
      expect(other.preview.restoredConfigsForReferenceOnly).toContain(version);
      const inUse = accepted(
        await createBackupRestoreChecker({
          openDatabase: () => Promise.resolve(db),
          hasher: nodeHasher,
          activeConfigurationVersion: version as `cfg_${string}`,
        }).check(text),
      );
      expect(inUse.preview.restoredConfigsForReferenceOnly).not.toContain(version);
    },
    TIMEOUT_MS,
  );
});

describe('stage 1: size', () => {
  it(
    'accepts exactly 20,000,000 UTF-8 bytes and refuses one byte more',
    async () => {
      const db = await fresh.open();
      const open = vi.fn(() => Promise.resolve(db));
      const checker = createBackupRestoreChecker({ openDatabase: open, hasher: nodeHasher });
      // Two-byte characters: the string length is half the byte length.
      expect(
        refused(await checker.check('\u00e9'.repeat(10_000_000)), 'json').details[0]?.code,
      ).toBe('not-json');
      expect(
        refused(await checker.check('\u00e9'.repeat(10_000_001)), 'size').details[0]?.code,
      ).toBe('too-large');
      expect(refused(await checker.check(new Uint8Array(20_000_000).fill(32)), 'json').stage).toBe(
        'json',
      );
      expect(refused(await checker.check(new Uint8Array(20_000_001).fill(32)), 'size').stage).toBe(
        'size',
      );
      expect(open).not.toHaveBeenCalled();
    },
    TIMEOUT_MS,
  );

  it(
    'lets a test lower the limit but never raise it',
    async () => {
      const text = await buildRealBackup();
      const db = await fresh.open();
      refused(await checkerFor(db, { maxBytes: 100 }).check(text), 'size');
      accepted(await checkerFor(db, { maxBytes: 999_999_999 }).check(text));
    },
    TIMEOUT_MS,
  );
});

describe('stage 2: JSON', () => {
  it('refuses invalid JSON and invalid UTF-8 with fixed messages', async () => {
    const db = await fresh.open();
    const checker = checkerFor(db);
    const bad = refused(await checker.check('{"format": "SECRET-PARSE-TEXT'), 'json');
    expect(leaks(bad, ['SECRET-PARSE-TEXT'])).toEqual([]);
    expect(
      refused(await checker.check(new Uint8Array([0x7b, 0xff, 0xfe])), 'json').details[0]?.code,
    ).toBe('not-utf8');
    expect(refused(await checker.check(''), 'json').stage).toBe('json');
  });
});

describe('stage 3: strict schema', () => {
  const faults: [string, (f: BackupFile) => void][] = [
    [
      'a missing field',
      (f) => {
        delete (firstOf(f, 'case').source as Record<string, unknown>).narrative;
      },
    ],
    [
      'an unknown field in an item',
      (f) => {
        firstOf(f, 'case').extra = 1;
      },
    ],
    [
      'an unknown top-level field',
      (f) => {
        (f as unknown as Record<string, unknown>).extra = 1;
      },
    ],
    [
      'a wrong type',
      (f) => {
        firstOf(f, 'case').rowNumber = '1';
      },
    ],
    [
      'a bad identifier',
      (f) => {
        firstOf(f, 'case').recordId = 'rec_not-a-uuid';
      },
    ],
    [
      'a bad timestamp',
      (f) => {
        firstOf(f, 'batch').importedAt = '2026-11-08';
      },
    ],
    [
      'a bad enumeration',
      (f) => {
        firstOf(f, 'finding').severity = 'Fatal';
      },
    ],
    [
      'a bad configuration version format',
      (f) => {
        firstOf(f, 'screeningConfig').configurationVersion = 'cfg_xyz';
      },
    ],
    [
      'a score outside its range',
      (f) => {
        (firstOf(f, 'candidatePair').score as Record<string, unknown>).similarityTenths = 1001;
      },
    ],
    [
      'a non-rule key in a severity map',
      (f) => {
        (firstOf(f, 'importReport').severityConfiguration as Record<string, unknown>)[
          'not a rule'
        ] = 'Error';
      },
    ],
    [
      'a nonempty aiSuggestions section',
      (f) => {
        (f.sections.aiSuggestions as unknown[]).push(1);
      },
    ],
    [
      'a nonempty humanDecisions section',
      (f) => {
        (f.sections.humanDecisions as unknown[]).push({});
      },
    ],
    [
      'a missing section',
      (f) => {
        delete (f.sections as unknown as Record<string, unknown>).humanComments;
      },
    ],
    [
      'a missing header field',
      (f) => {
        delete (f as unknown as Record<string, unknown>).notice;
      },
    ],
    [
      'a changed notice',
      (f) => {
        f.notice = 'Something else.';
      },
    ],
    [
      'a malformed checksum value',
      (f) => {
        f.checksum.value = 'XYZ';
      },
    ],
    [
      'a negative count',
      (f) => {
        f.counts.case = -1;
      },
    ],
    [
      'a fractional count',
      (f) => {
        f.counts.case = 1.5;
      },
    ],
    [
      'a prototype-sensitive key',
      (f) => {
        Object.defineProperty(firstOf(f, 'case'), '__proto__', {
          value: 1,
          enumerable: true,
          configurable: true,
          writable: true,
        });
      },
    ],
  ];
  it.each(faults)(
    'refuses %s',
    async (_name, mutate) => {
      const { db } = await seeded();
      const check = refused(await checkMutated(db, mutate, false), 'schema');
      expect(check.details.every((d) => d.code === 'schema')).toBe(true);
    },
    TIMEOUT_MS,
  );

  it(
    'refuses a number JSON turns into Infinity',
    async () => {
      const text = (await buildRealBackup()).replace(/"rowNumber":\d+/, '"rowNumber":1e999');
      const db = await fresh.open();
      refused(await checkerFor(db).check(text), 'schema');
    },
    TIMEOUT_MS,
  );

  it(
    'collects each problem once and never shows an unknown key name or a bad value',
    async () => {
      const { db } = await seeded();
      const check = refused(
        await checkMutated(db, (f) => {
          const item = firstOf(f, 'case');
          item[STRONG] = 1;
          item.rowNumber = WEAK;
          (firstOf(f, 'importReport').severityConfiguration as Record<string, unknown>)[WEAK] =
            'Error';
        }),
        'schema',
      );
      expect(leaks(check, [STRONG, WEAK, 'someone', 'Reviewer'])).toEqual([]);
      expect(check.problems.length).toBeGreaterThanOrEqual(3);
      expect(new Set(check.problems).size).toBe(check.problems.length);
    },
    TIMEOUT_MS,
  );

  it(
    'lists at most 50 problems and says when there are more',
    async () => {
      const { db } = await seeded();
      const check = refused(
        await checkMutated(db, (f) => {
          for (const c of sectionArray(f, 'case')) c.rowNumber = 'x';
          for (const c of sectionArray(f, 'finding')) c.severity = 'x';
          for (const c of sectionArray(f, 'candidatePair')) c.listed = 'x';
        }),
        'schema',
      );
      expect(check.details.length).toBeLessThanOrEqual(51);
      if (check.truncated) expect(check.details.at(-1)?.code).toBe('more-problems');
    },
    TIMEOUT_MS,
  );
});

describe('stages 4 to 6: version, checksum, counts', () => {
  it(
    'refuses an unsupported format version',
    async () => {
      const { db } = await seeded();
      const check = refused(
        await checkMutated(db, (f) => {
          (f as { formatVersion: number }).formatVersion = 2;
        }),
        'version',
      );
      expect(check.details[0]?.code).toBe('unsupported-version');
    },
    TIMEOUT_MS,
  );

  it(
    'refuses a wrong checksum and a changed section, and says it detects accidental damage only',
    async () => {
      const { db } = await seeded();
      const wrong = refused(
        await checkMutated(
          db,
          (f) => {
            f.checksum.value = 'a'.repeat(64);
          },
          false,
        ),
        'checksum',
      );
      expect(wrong.details[0]?.code).toBe('checksum-mismatch');
      expect(wrong.problems[0]).toContain('accidental damage only');
      refused(
        await checkMutated(
          db,
          (f) => {
            firstOf(f, 'case').rowNumber = 99;
          },
          false,
        ),
        'checksum',
      );
    },
    TIMEOUT_MS,
  );

  it(
    'refuses a count that differs from the items present',
    async () => {
      const { db } = await seeded();
      const check = refused(
        await checkMutated(
          db,
          (f) => {
            f.counts.finding += 1;
          },
          false,
        ),
        'counts',
      );
      expect(check.details[0]).toMatchObject({ code: 'count-mismatch', itemType: 'finding' });
    },
    TIMEOUT_MS,
  );
});

describe('stage order is pinned', () => {
  it(
    'reports the earliest failing stage when several faults are present',
    async () => {
      const { db } = await seeded();
      // schema before version and checksum
      refused(
        await checkMutated(
          db,
          (f) => {
            (f as { formatVersion: number }).formatVersion = 2;
            firstOf(f, 'case').rowNumber = 'x';
          },
          false,
        ),
        'schema',
      );
      // version before checksum
      refused(
        await checkMutated(
          db,
          (f) => {
            (f as { formatVersion: number }).formatVersion = 2;
            f.checksum.value = 'b'.repeat(64);
          },
          false,
        ),
        'version',
      );
      // checksum before counts
      refused(
        await checkMutated(
          db,
          (f) => {
            f.checksum.value = 'b'.repeat(64);
            f.counts.case += 1;
          },
          false,
        ),
        'checksum',
      );
      // counts before references (a duplicated case is also a duplicate identity)
      refused(
        await checkMutated(
          db,
          (f) => {
            const c = sectionArray(f, 'case');
            c.push(structuredClone(c[0] as object) as Record<string, unknown>);
          },
          { counts: false },
        ),
        'counts',
      );
      // references before privacy
      refused(
        await checkMutated(db, (f) => {
          const entry = firstOf(f, 'decisionEntry');
          const ids = [UNKNOWN_REC, (entry.recordIds as string[])[1] as string].sort();
          entry.recordIds = ids;
          entry.pairKey = ids.join('|');
          (firstOf(f, 'case').source as { narrative: { text: string } }).narrative.text = STRONG;
        }),
        'references',
      );
      // privacy before id-conflict (the stored case differs from the incoming one too)
      refused(
        await checkMutated(db, (f) => {
          (firstOf(f, 'case').source as { narrative: { text: string } }).narrative.text = STRONG;
        }),
        'privacy',
      );
      // id-conflict alone
      refused(
        await checkMutated(db, (f) => {
          (firstOf(f, 'case').source as { narrative: { text: string } }).narrative.text =
            'Changed synthetic narrative text.';
        }),
        'id-conflict',
      );
    },
    TIMEOUT_MS,
  );
});

describe('stage 7: references, identities, and configurations', () => {
  it(
    'refuses a malformed configuration envelope and the historical references it leaves unresolved',
    async () => {
      const db = await fresh.open();
      const check = refused(
        await checkMutated(db, (f) => {
          (firstOf(f, 'screeningConfig').config as Record<string, unknown>).label = 'Altered label';
        }),
        'references',
      );
      expect(check.details.map((d) => d.code)).toContain('configuration-invalid');
      expect(check.details.map((d) => d.code)).toContain('missing-configuration');
    },
    TIMEOUT_MS,
  );

  it(
    'refuses a missing historical configuration and never substitutes another',
    async () => {
      const db = await fresh.open();
      const check = refused(
        await checkMutated(db, (f) => {
          f.sections.ruleOutput.screeningConfigs = [];
        }),
        'references',
      );
      expect(check.details.every((d) => d.code === 'missing-configuration')).toBe(true);
    },
    TIMEOUT_MS,
  );

  it(
    'accepts references that resolve in the Local_Store instead of the file',
    async () => {
      const { db } = await seeded();
      const check = accepted(
        await checkMutated(db, (f) => {
          f.sections.sourceData.cases = [];
          f.sections.ruleOutput.screeningConfigs = [];
        }),
      );
      expect(check.preview.newItems.case).toBe(0);
    },
    TIMEOUT_MS,
  );

  it(
    'refuses duplicate identities inside the file, as a different problem from a store conflict',
    async () => {
      const db = await fresh.open();
      for (const type of [
        'case',
        'batch',
        'screeningRun',
        'decisionEntry',
        'candidatePair',
      ] as const) {
        const check = refused(
          await checkMutated(db, (f) => {
            const a = sectionArray(f, type);
            a.push(structuredClone(a[0] as object) as Record<string, unknown>);
          }),
          'references',
        );
        expect(
          check.details.some((d) => d.code === 'duplicate-identity' && d.itemType === type),
        ).toBe(true);
        expect(check.details.some((d) => d.code === 'id-conflict')).toBe(false);
      }
    },
    TIMEOUT_MS,
  );

  it(
    'treats an identical pair of a different run as a different identity, not a duplicate',
    async () => {
      const db = await fresh.open();
      const file = parsedBackup(await buildRealBackup());
      const pairs = sectionArray(file, 'candidatePair');
      const runs = sectionArray(file, 'screeningRun');
      const pair = pairs[0] as Record<string, unknown>;
      const otherRun = runs.find((r) => r.screeningRunId !== pair.runId);
      expect(otherRun).toBeDefined();
      const sameKeyOtherRun = pairs.some(
        (p) => p.pairKey === pair.pairKey && p.runId !== pair.runId,
      );
      if (!sameKeyOtherRun) {
        const copy = structuredClone(pair);
        copy.runId = otherRun?.screeningRunId;
        pairs.push(copy);
      }
      resign(file);
      accepted(await checkerFor(db).check(JSON.stringify(file)));
    },
    TIMEOUT_MS,
  );

  it(
    'refuses a Pair_Key that does not match its Record_IDs, for a candidate pair and a decision entry',
    async () => {
      const db = await fresh.open();
      const cases = sectionArray(parsedBackup(await buildRealBackup()), 'case')
        .map((c) => c.recordId as string)
        .sort();
      const pairCheck = refused(
        await checkMutated(db, (f) => {
          const pair = firstOf(f, 'candidatePair');
          const other = cases.find((id) => id > (pair.lowerId as string) && id !== pair.higherId);
          pair.pairKey = `${pair.lowerId as string}|${other ?? ''}`;
        }),
        'references',
      );
      expect(
        pairCheck.details.some(
          (d) => d.code === 'pair-key-mismatch' && d.itemType === 'candidatePair',
        ),
      ).toBe(true);
      const decisionCheck = refused(
        await checkMutated(db, (f) => {
          const entry = firstOf(f, 'decisionEntry');
          const [a] = entry.recordIds as string[];
          const other = cases.find(
            (id) => id > (a as string) && id !== (entry.recordIds as string[])[1],
          );
          entry.pairKey = `${a as string}|${other ?? ''}`;
        }),
        'references',
      );
      expect(
        decisionCheck.details.some(
          (d) => d.code === 'pair-key-mismatch' && d.itemType === 'decisionEntry',
        ),
      ).toBe(true);
    },
    TIMEOUT_MS,
  );

  it(
    'lists each missing Record_ID, run, and report once',
    async () => {
      const db = await fresh.open();
      const check = refused(
        await checkMutated(db, (f) => {
          const entry = firstOf(f, 'decisionEntry');
          const ids = [UNKNOWN_REC, (entry.recordIds as string[])[1] as string].sort();
          entry.recordIds = ids;
          entry.pairKey = ids.join('|');
          entry.screeningRunId = UNKNOWN_RUN;
          firstOf(f, 'batch').importReportId = UNKNOWN_REP;
        }),
        'references',
      );
      const codes = check.details.map((d) => `${d.code}:${d.id ?? ''}`);
      expect(codes).toContain(`missing-record:${UNKNOWN_REC}`);
      expect(codes).toContain(`missing-run:${UNKNOWN_RUN}`);
      expect(check.details.some((d) => d.code === 'missing-report')).toBe(true);
      expect(codes.filter((c) => c === `missing-record:${UNKNOWN_REC}`)).toHaveLength(1);
    },
    TIMEOUT_MS,
  );
});

describe('stage 8: privacy', () => {
  it(
    'refuses a strong match and shows only field, item identifier, and category',
    async () => {
      const db = await fresh.open();
      const check = refused(
        await checkMutated(db, (f) => {
          (firstOf(f, 'case').source as { narrative: { text: string } }).narrative.text =
            `Contact ${STRONG}`;
        }),
        'privacy',
      );
      const detail = check.details[0];
      expect(detail).toMatchObject({ code: 'privacy', category: 'email-like', strength: 'strong' });
      expect(detail?.field).toBe('sourceData.cases[].source.narrative.text');
      expect(detail?.id).toMatch(/^rec_/);
      expect(leaks(check, [STRONG, 'someone', 'Contact'])).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    'refuses a weak match too and never redacts',
    async () => {
      const db = await fresh.open();
      const check = refused(
        await checkMutated(db, (f) => {
          (firstOf(f, 'reviewerComment') as Record<string, unknown>).text = WEAK;
        }),
        'privacy',
      );
      expect(check.details[0]).toMatchObject({ category: 'personal-name-like', strength: 'weak' });
      expect(leaks(check, [WEAK, 'Reviewer Alpha', '[REDACTED]'])).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    'collects one problem per failing item',
    async () => {
      const db = await fresh.open();
      const check = refused(
        await checkMutated(db, (f) => {
          for (const c of sectionArray(f, 'case').slice(0, 3))
            (c.source as { narrative: { text: string } }).narrative.text = STRONG;
        }),
        'privacy',
      );
      expect(check.problems).toHaveLength(3);
    },
    TIMEOUT_MS,
  );
});

describe('stage 9: comparison with the Local_Store', () => {
  it(
    'refuses the whole file for a same-ID different-content case and names only the identifier',
    async () => {
      const { db } = await seeded();
      const text = await buildRealBackup();
      const caseId = firstOf(parsedBackup(text), 'case').recordId as string;
      const check = refused(
        await checkMutated(db, (f) => {
          (firstOf(f, 'case').source as { narrative: { text: string } }).narrative.text =
            'Changed synthetic narrative text.';
        }),
        'id-conflict',
      );
      expect(check.details).toEqual([
        expect.objectContaining({ code: 'id-conflict', itemType: 'case', id: caseId }),
      ]);
      expect(leaks(check, ['Changed synthetic'])).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    'compares a Candidate_Pair by (runId, pairKey) and conflicts only the changed one',
    async () => {
      const { db } = await seeded();
      const check = refused(
        await checkMutated(db, (f) => {
          const p = firstOf(f, 'candidatePair');
          p.listed = !(p.listed as boolean);
        }),
        'id-conflict',
      );
      expect(check.details).toHaveLength(1);
      const id = check.details[0]?.id ?? '';
      const parsed = JSON.parse(id) as unknown[];
      expect(parsed).toHaveLength(2);
      expect(String(parsed[0])).toMatch(/^run_/);
    },
    TIMEOUT_MS,
  );

  it(
    'compares every stored field, including a nested explanation and a timestamp',
    async () => {
      const { db } = await seeded();
      refused(
        await checkMutated(db, (f) => {
          (firstOf(f, 'candidatePair').explanation as { notes: string[] }).notes.push(
            'Added note.',
          );
        }),
        'id-conflict',
      );
      refused(
        await checkMutated(db, (f) => {
          firstOf(f, 'decisionEntry').recordedAt = '2026-01-01T00:00:00.000Z';
        }),
        'id-conflict',
      );
    },
    TIMEOUT_MS,
  );
});

describe('Store_Revision', () => {
  it(
    'refuses when the stored revision record is missing, without a default',
    async () => {
      const { text, db } = await seeded();
      await db.delete('meta', 'storeRevision');
      const check = refused(await checkerFor(db).check(text), 'store');
      expect(check.details[0]?.code).toBe('store-revision');
    },
    TIMEOUT_MS,
  );

  it(
    'refuses every unusable revision in the validator and in the planner',
    async () => {
      const text = await buildRealBackup();
      const empty: StoreSnapshotIndex = {
        canonicalById: Object.fromEntries(
          [
            'batch',
            'case',
            'importReport',
            'validationRun',
            'finding',
            'screeningConfig',
            'screeningRun',
            'candidatePair',
            'reviewerComment',
            'decisionEntry',
          ].map((t) => [t, new Map()]),
        ) as StoreSnapshotIndex['canonicalById'],
        storeRevision: 0,
      };
      const deps = (revision: unknown) => ({
        hasher: nodeHasher,
        verifyConfigEnvelope: () => Promise.resolve(true),
        loadExisting: () => Promise.resolve({ ...empty, storeRevision: revision as number }),
      });
      for (const bad of [
        null,
        undefined,
        Number.NaN,
        Infinity,
        -Infinity,
        -1,
        1.5,
        '3',
        Number.MAX_SAFE_INTEGER + 2,
      ]) {
        const check = refused(await checkerLike(text, deps(bad)), 'store');
        expect(check.details[0]?.code).toBe('store-revision');
      }
      // The planner re-checks on its own: a snapshot altered after validation is refused.
      const good = await validateBackup(text, deps(3));
      if (!good.ok) throw new Error('expected a valid backup');
      expect(accepted(planRestore(good.backup, good.backup.snapshot)).plan.startRevision).toBe(3);
      for (const bad of [null, Number.NaN, Infinity, -1, 2.5, '3']) {
        (good.backup.snapshot as { storeRevision: unknown }).storeRevision = bad;
        expect(
          refused(planRestore(good.backup, good.backup.snapshot), 'store').details[0]?.code,
        ).toBe('store-revision');
      }
    },
    TIMEOUT_MS,
  );

  it(
    'refuses a plan for an object that did not come from the validator, or another snapshot',
    async () => {
      const text = await buildRealBackup();
      const deps = {
        hasher: nodeHasher,
        verifyConfigEnvelope: () => Promise.resolve(true),
        loadExisting: () =>
          Promise.resolve({
            canonicalById: Object.fromEntries(
              [
                'batch',
                'case',
                'importReport',
                'validationRun',
                'finding',
                'screeningConfig',
                'screeningRun',
                'candidatePair',
                'reviewerComment',
                'decisionEntry',
              ].map((t) => [t, new Map()]),
            ) as StoreSnapshotIndex['canonicalById'],
            storeRevision: 1,
          }),
      };
      const good = await validateBackup(text, deps);
      if (!good.ok) throw new Error('expected a valid backup');
      const forged = { file: good.backup.file, snapshot: good.backup.snapshot };
      expect(refused(planRestore(forged, forged.snapshot), 'references').details[0]?.code).toBe(
        'not-validated',
      );
      const other = { ...good.backup.snapshot };
      expect(refused(planRestore(good.backup, other), 'store').stage).toBe('store');
    },
    TIMEOUT_MS,
  );
});

async function checkerLike(
  text: string,
  deps: Parameters<typeof validateBackup>[1],
): Promise<RestoreCheck> {
  const result = await validateBackup(text, deps);
  return result.ok ? planRestore(result.backup, result.backup.snapshot) : result;
}

describe('a check never writes, never takes the writer lock, and never uses the network', () => {
  it(
    'leaves every store, the revision, and the markers unchanged on success and on each refusal',
    async () => {
      const { text, db } = await seeded();
      const before = JSON.stringify(await dumpStores(db));
      const revisionBefore = await storeRevision(db);
      const writes = ['add', 'put', 'delete', 'clear'].map((name) =>
        vi.spyOn(IDBObjectStore.prototype, name as 'add'),
      );
      const transactions = vi.spyOn(IDBDatabase.prototype, 'transaction');
      const fetchSpy = vi.fn();
      const lockRequest = vi.fn();
      vi.stubGlobal('fetch', fetchSpy);
      vi.stubGlobal('navigator', { locks: { request: lockRequest } });
      const checker = checkerFor(db);
      const mutated = parsedBackup(text);
      firstOf(mutated, 'case').rowNumber = 'x';
      const strong = parsedBackup(text);
      (firstOf(strong, 'case').source as { narrative: { text: string } }).narrative.text = STRONG;
      resign(strong);
      const conflict = parsedBackup(text);
      (firstOf(conflict, 'case').source as { narrative: { text: string } }).narrative.text =
        'Changed synthetic narrative text.';
      resign(conflict);
      const outcomes = [
        await checker.check(text),
        await checker.check('not json'),
        await checker.check(JSON.stringify(mutated)),
        await checker.check(JSON.stringify(strong)),
        await checker.check(JSON.stringify(conflict)),
      ];
      expect(outcomes.map((o) => (o.ok ? 'ok' : o.stage))).toEqual([
        'ok',
        'json',
        'schema',
        'privacy',
        'id-conflict',
      ]);
      for (const spy of writes) expect(spy).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(lockRequest).not.toHaveBeenCalled();
      // Only read-only transactions, and none for a file refused before the store stage.
      expect(transactions.mock.calls.every((call) => call[1] === 'readonly')).toBe(true);
      expect(transactions.mock.calls).toHaveLength(3);
      vi.unstubAllGlobals();
      expect(JSON.stringify(await dumpStores(db))).toBe(before);
      expect(await storeRevision(db)).toBe(revisionBefore);
    },
    TIMEOUT_MS,
  );

  it('has no write, lock, or network code in the restore check modules', () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    const files = [
      'src/services/backup-restore-checker.ts',
      'src/core/backup/restore-validate.ts',
      'src/core/backup/restore-plan.ts',
      'src/core/backup/restore-identity.ts',
      'src/core/backup/restore-schema.ts',
    ];
    for (const file of files) {
      const code = readFileSync(path.join(root, file), 'utf8')
        .split('\n')
        .filter((line) => !line.trimStart().startsWith('//') && !line.trimStart().startsWith('*'))
        .join('\n');
      expect(code, file).not.toMatch(
        /runWrite|WriterCoordinator|navigator|\bfetch\(|XMLHttpRequest|localStorage|\.transaction\(|\.objectStore\(|readwrite|console\./,
      );
    }
  });
});

describe('the plan itself', () => {
  it(
    'holds the restored items unchanged and frozen, add only',
    async () => {
      const text = await buildRealBackup();
      const file = parsedBackup(text);
      const db = await fresh.open();
      const check = accepted(await checkerFor(db).check(text));
      for (const add of check.plan.adds) {
        expect(Object.isFrozen(add.items)).toBe(true);
        expect(Object.keys(add).sort()).toEqual(['items', 'store']);
      }
      const cases = check.plan.adds.find((a) => a.store === 'cases')?.items ?? [];
      expect(canonicalJson(cases)).toBe(canonicalJson(file.sections.sourceData.cases));
      expect(Object.keys(check.plan).sort()).toEqual(['adds', 'startRevision']);
    },
    TIMEOUT_MS,
  );
});
