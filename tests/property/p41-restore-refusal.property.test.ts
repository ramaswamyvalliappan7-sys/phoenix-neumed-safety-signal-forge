// @vitest-environment node
// Property P41 "Invalid or conflicting backups are refused with nothing stored" (task 22.1;
// design, Property 41; ADS-19.1, ADS-19.2, ADS-19.7, ADS-19.8). A valid real backup is mutated by one
// fault; the check must refuse it at the documented stage with a problem listed, without a plan,
// and the Local_Store must be unchanged. All data is invented.
import 'fake-indexeddb/auto';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { BackupFile } from '../../src/core/types.ts';
import { dumpStores, storeRevision } from '../support/import.ts';
import {
  buildRealBackup,
  checkerFor,
  parsedBackup,
  resign,
  sectionArray,
  seedStore,
} from '../support/restore.ts';
import { withFreshIndexedDb } from '../support/storage.ts';

const fresh = withFreshIndexedDb();
const TIMEOUT_MS = 180_000;
const UNKNOWN_REC = 'rec_00000000-0000-4000-8000-0000000000aa';
const SECTIONS = [
  'sourceData',
  'ruleOutput',
  'humanComments',
  'reviewDispositions',
  'aiSuggestions',
  'humanDecisions',
];

type Fault = { name: string; stage: string; apply: (file: BackupFile, pick: number) => string };
const at = <T>(items: T[], pick: number): T => items[pick % items.length] as T;
const narrative = (c: Record<string, unknown>) =>
  (c.source as { narrative: { text: string } }).narrative;

const FAULTS: Fault[] = [
  {
    name: 'changed field type',
    stage: 'schema',
    apply: (f, k) => {
      at(sectionArray(f, 'case'), k).rowNumber = 'x';
      resign(f);
      return JSON.stringify(f);
    },
  },
  {
    name: 'bad identifier format',
    stage: 'schema',
    apply: (f, k) => {
      at(sectionArray(f, 'finding'), k).findingId = 'fnd_1';
      resign(f);
      return JSON.stringify(f);
    },
  },
  {
    name: 'wrong count',
    stage: 'counts',
    apply: (f, k) => {
      f.counts.case += 1 + (k % 5);
      return JSON.stringify(f);
    },
  },
  {
    name: 'wrong checksum',
    stage: 'checksum',
    apply: (f, k) => {
      f.checksum.value = (k % 2 === 0 ? 'a' : 'c').repeat(64);
      return JSON.stringify(f);
    },
  },
  {
    name: 'unsupported version',
    stage: 'version',
    apply: (f, k) => {
      (f as { formatVersion: number }).formatVersion = 2 + (k % 90);
      return JSON.stringify(f);
    },
  },
  {
    name: 'missing section',
    stage: 'schema',
    apply: (f, k) => {
      delete (f.sections as unknown as Record<string, unknown>)[
        SECTIONS[k % SECTIONS.length] as string
      ];
      return JSON.stringify(f);
    },
  },
  { name: 'oversize', stage: 'size', apply: () => 'x'.repeat(20_000_001) },
  {
    name: 'id conflict with the Local_Store',
    stage: 'id-conflict',
    apply: (f, k) => {
      narrative(at(sectionArray(f, 'case'), k)).text =
        `Changed synthetic narrative ${'x'.repeat(k % 7)}`;
      resign(f);
      return JSON.stringify(f);
    },
  },
  {
    name: 'reference to a Record_ID in neither place',
    stage: 'references',
    apply: (f, k) => {
      const entry = at(sectionArray(f, 'decisionEntry'), k);
      const ids = [UNKNOWN_REC, (entry.recordIds as string[])[1] as string].sort();
      entry.recordIds = ids;
      entry.pairKey = ids.join('|');
      resign(f);
      return JSON.stringify(f);
    },
  },
];

describe('P41: invalid or conflicting backups are refused with nothing stored', () => {
  it(
    'refuses every single-fault mutation at its stage and leaves the store unchanged',
    async () => {
      const text = await buildRealBackup();
      const db = await fresh.open();
      await seedStore(db, parsedBackup(text));
      const before = JSON.stringify(await dumpStores(db));
      const revision = await storeRevision(db);
      const checker = checkerFor(db);
      const seen = new Map<string, number>();
      await fc.assert(
        fc.asyncProperty(
          fc.integer({ min: 0, max: FAULTS.length - 1 }),
          fc.nat(1000),
          async (which, pick) => {
            const fault = FAULTS[which] as Fault;
            const check = await checker.check(fault.apply(parsedBackup(text), pick));
            seen.set(fault.name, (seen.get(fault.name) ?? 0) + 1);
            expect(check.ok).toBe(false);
            if (check.ok) return false;
            expect(check.stage).toBe(fault.stage);
            expect(check.problems.length).toBeGreaterThan(0);
            expect('plan' in check).toBe(false);
            return true;
          },
        ),
        { numRuns: 90 },
      );
      for (const fault of FAULTS) expect(seen.get(fault.name) ?? 0, fault.name).toBeGreaterThan(0);
      expect(JSON.stringify(await dumpStores(db))).toBe(before);
      expect(await storeRevision(db)).toBe(revision);
    },
    TIMEOUT_MS,
  );
});
