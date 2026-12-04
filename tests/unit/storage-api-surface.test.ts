// @vitest-environment node
// Task 8.1 API-surface test: the storage module exposes reads and add-only writes, and
// no function that edits, overwrites, deletes, merges, suppresses, or bulk-clears cases,
// batches, Screening_Runs, Candidate_Pairs, or Decision_Entries. There is no "Delete all".
// The only in-place update is updateOperationStatus for operation markers (design 8.2).
// Every module under src/storage is inspected, not only the index.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as database from '../../src/storage/database.ts';
import * as indexModule from '../../src/storage/index.ts';
import * as meta from '../../src/storage/meta.ts';
import * as operations from '../../src/storage/operations.ts';
import * as records from '../../src/storage/records.ts';
import * as reserved from '../../src/storage/reserved.ts';
import * as reviewDispositions from '../../src/storage/review-dispositions.ts';
import * as reviewerComments from '../../src/storage/reviewer-comments.ts';
import * as ruleOutput from '../../src/storage/rule-output.ts';
import * as runWrite from '../../src/storage/run-write.ts';
import * as schema from '../../src/storage/schema.ts';
import * as screeningConfigs from '../../src/storage/screening-configs.ts';
import * as sourceData from '../../src/storage/source-data.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const storageDir = path.join(root, 'src/storage');

const MODULES: Record<string, Record<string, unknown>> = {
  'database.ts': database,
  'index.ts': indexModule,
  'meta.ts': meta,
  'operations.ts': operations,
  'records.ts': records,
  'reserved.ts': reserved,
  'review-dispositions.ts': reviewDispositions,
  'reviewer-comments.ts': reviewerComments,
  'rule-output.ts': ruleOutput,
  'run-write.ts': runWrite,
  'schema.ts': schema,
  'screening-configs.ts': screeningConfigs,
  'source-data.ts': sourceData,
};

/** The complete expected runtime export list per module, written out independently. */
const EXPECTED_EXPORTS: Record<string, string[]> = {
  'database.ts': ['openPnssfDatabase'],
  'meta.ts': ['getMetaRecord'],
  'operations.ts': [
    'addOperationMarker',
    'getOperationMarker',
    'operationMarkersByStatus',
    'updateOperationStatus',
  ],
  'records.ts': [],
  'reserved.ts': [
    'aiSuggestionsBySubject',
    'humanDecisionsBySubject',
    'listAiSuggestions',
    'listHumanDecisions',
  ],
  'review-dispositions.ts': [
    'appendDecision',
    'decisionEntriesByPairKey',
    'getDecisionEntry',
    'listDecisionEntries',
  ],
  'reviewer-comments.ts': [
    'addReviewerComment',
    'getReviewerComment',
    'reviewerCommentsByRecordId',
  ],
  'rule-output.ts': [
    'addCandidatePair',
    'addFinding',
    'addImportReport',
    'addScreeningRun',
    'addValidationRun',
    'candidatePairsByPairKey',
    'candidatePairsByRunId',
    'findingsByRecordId',
    'findingsByRuleId',
    'findingsByValidationRunId',
    'getCandidatePair',
    'getFinding',
    'getImportReport',
    'getScreeningRun',
    'getValidationRun',
    'listImportReports',
    'listScreeningRuns',
    'listValidationRuns',
  ],
  'run-write.ts': [
    'COMMIT_STORE_SCOPES',
    'PreparationCancelled',
    'PreparationFailed',
    'createAcknowledgeInterruptedOperation',
    'createRunWrite',
  ],
  'schema.ts': ['PNSSF_DB_NAME', 'PNSSF_SCHEMA_VERSION'],
  'screening-configs.ts': [
    'addScreeningConfig',
    'getScreeningConfig',
    'listScreeningConfigs',
    'verifyScreeningConfigEnvelope',
  ],
  'source-data.ts': [
    'addImportBatch',
    'addStoredCase',
    'getImportBatch',
    'getStoredCase',
    'listImportBatches',
    'listStoredCases',
    'storedCasesByBatchId',
    'storedCasesByCaseReference',
    'storedCasesByImportedAt',
  ],
};

/** Words that would name an edit, overwrite, deletion, merge, suppression, or bulk clear. */
const FORBIDDEN =
  /put|update|edit|modify|change|set|patch|write|save|delete|remove|clear|purge|wipe|erase|drop|reset|truncate|destroy|merge|combine|link|replace|overwrite|upsert|suppress|hide|exclude|bulk|all$|^all|deleteall/i;
// updateOperationStatus (marker status) and createRunWrite (the single commit path, task 8.2).
const ALLOWED_EXCEPTIONS: readonly string[] = ['updateOperationStatus', 'createRunWrite'];

function sourceFiles(): string[] {
  return readdirSync(storageDir).filter((f) => f.endsWith('.ts'));
}

function allExportNames(): string[] {
  return Object.values(MODULES).flatMap((m) => Object.keys(m));
}

describe('storage API surface (task 8.1)', () => {
  it('inspects every module under src/storage', () => {
    expect(sourceFiles().sort()).toEqual(Object.keys(MODULES).sort());
    expect(readdirSync(storageDir).filter((f) => !f.endsWith('.ts'))).toEqual(['.gitkeep']);
  });

  it.each(Object.keys(EXPECTED_EXPORTS))('%s exports exactly the documented names', (file) => {
    expect(Object.keys(MODULES[file] ?? {}).sort()).toEqual(
      [...(EXPECTED_EXPORTS[file] ?? [])].sort(),
    );
  });

  it('the index re-exports exactly the union of the module exports, so nothing is hidden or added', () => {
    const union = Object.entries(MODULES)
      .filter(([file]) => file !== 'index.ts')
      .flatMap(([, m]) => Object.keys(m));
    expect(Object.keys(indexModule).sort()).toEqual([...new Set(union)].sort());
  });

  it('no export names an edit, overwrite, deletion, merge, suppression, or bulk clear', () => {
    const offending = allExportNames().filter(
      (name) => FORBIDDEN.test(name) && !ALLOWED_EXCEPTIONS.includes(name),
    );
    expect(offending).toEqual([]);
  });

  it('there is no "Delete all" function, and no export mentions deleting at all', () => {
    for (const name of allExportNames()) {
      expect(name.toLowerCase()).not.toContain('delete');
      expect(name.toLowerCase()).not.toContain('remove');
      expect(name.toLowerCase()).not.toContain('clear');
    }
  });

  it('the only in-place update is the operation-marker status, exported from operations.ts only', () => {
    const updaters = Object.entries(MODULES)
      .filter(([file]) => file !== 'index.ts')
      .flatMap(([file, m]) =>
        Object.keys(m)
          .filter((n) => FORBIDDEN.test(n))
          .map((n) => `${file}:${n}`),
      );
    expect(updaters).toEqual([
      'operations.ts:updateOperationStatus',
      'run-write.ts:createRunWrite',
    ]);
  });

  it('every write is add-only and takes the caller transaction as its first parameter', () => {
    const writers = allExportNames().filter((n) => /^(add|append)/.test(n));
    expect(new Set(writers)).toEqual(
      new Set([
        'addImportBatch',
        'addStoredCase',
        'addImportReport',
        'addValidationRun',
        'addFinding',
        'addScreeningRun',
        'addCandidatePair',
        'addScreeningConfig',
        'appendDecision',
        'addReviewerComment',
        'addOperationMarker',
      ]),
    );
    for (const [file, m] of Object.entries(MODULES)) {
      for (const [name, value] of Object.entries(m)) {
        if (!/^(add|append)/.test(name)) continue;
        expect(typeof value, `${file}:${name}`).toBe('function');
        expect((value as (...args: unknown[]) => unknown).length, `${file}:${name}`).toBe(2);
      }
    }
  });

  it('the reserved AI_Suggestion and Human_Decision module exposes reads only', () => {
    for (const name of Object.keys(reserved)) expect(name).toMatch(/^list|BySubject$/);
  });
});

describe('storage source code (task 8.1)', () => {
  const sources = Object.fromEntries(
    sourceFiles().map((f) => [f, readFileSync(path.join(storageDir, f), 'utf8')] as const),
  );
  const count = (pattern: RegExp): Record<string, number> =>
    Object.fromEntries(
      Object.entries(sources)
        .map(([f, text]) => [f, (text.match(pattern) ?? []).length] as const)
        .filter(([, n]) => n > 0),
    );

  it('uses put() only for the marker status (operations.ts) and the Store_Revision (run-write.ts)', () => {
    expect(count(/\.put\(/g)).toEqual({ 'operations.ts': 1, 'run-write.ts': 1 });
    expect(sources['run-write.ts']).toContain(
      "await tx.objectStore('meta').put({ key: 'storeRevision', value });",
    );
    expect(sources['operations.ts']).toContain("const store = tx.objectStore('operations');");
  });

  it('never deletes or uses cursors that could update or delete', () => {
    expect(
      count(
        /\.delete\(|deleteDB|deleteDatabase|deleteObjectStore|deleteIndex|openCursor|openKeyCursor|\.update\(/g,
      ),
    ).toEqual({});
  });

  // Owner-authorised replacement (docs/restore-replace.md): the ONLY clear() in src/storage is the
  // private helper that runT2 uses for WriteKind 'backup-replace', inside the transaction that also
  // adds the complete new dataset. It is not exported (see the export checks above).
  it('clears a store only in the private replacement helper of run-write.ts', () => {
    expect(count(/\.clear\(/g)).toEqual({ 'run-write.ts': 1 });
    const source = sources['run-write.ts'] ?? '';
    const helper = source.indexOf('function emptyStoreInTransaction(');
    const clearAt = source.indexOf('.clear(');
    expect(helper).toBeGreaterThan(0);
    expect(clearAt).toBeGreaterThan(helper);
    expect(clearAt - helper).toBeLessThan(200);
    expect(source).not.toMatch(/export function emptyStoreInTransaction/);
  });

  it('opens read-write transactions only in run-write.ts; repositories use the caller transaction', () => {
    expect(count(/\.transaction\(/g)).toEqual({ 'run-write.ts': 1 });
    expect(count(/'readwrite'/g)).toEqual({ 'schema.ts': 1, 'run-write.ts': 1 });
  });

  it('has no network, other persistent storage, cache, service worker, or logging code', () => {
    expect(
      count(
        /fetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|localStorage|sessionStorage|caches\.|CacheStorage|serviceWorker|console\.|BroadcastChannel|navigator\.locks/g,
      ),
    ).toEqual({});
  });

  it('writes to the reserved stores nowhere', () => {
    expect(count(/objectStore\('(aiSuggestions|humanDecisions)'\)/g)).toEqual({});
  });
});
