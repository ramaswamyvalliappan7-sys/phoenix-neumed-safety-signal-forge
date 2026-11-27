// Opening the Local_Store (design, "Schema versioning and migration"; task 8.1).
//
// Schema version 1 is created in the browser's upgrade transaction. Opening an existing
// version 1 database runs no upgrade and changes no stored item. Future migrations are
// additive only: they may create stores or indexes and never rewrite or delete items.
import { openDB, type IDBPDatabase, type IDBPTransaction, type StoreNames } from 'idb';
import { PNSSF_DB_NAME, PNSSF_SCHEMA_VERSION, type PnssfSchema } from './schema.ts';
import type { MetaRecord } from './records.ts';

export interface OpenPnssfOptions {
  /**
   * Called after this connection was closed because a newer schema version is being
   * opened in another tab. The interface then shows copy.versionChangeNotice
   * ("A newer version of the application was opened in another tab. Reload this tab.");
   * that notice is shown by task 18.2.
   */
  onVersionChange?: () => void;
}

function createVersion1(
  db: IDBPDatabase<PnssfSchema>,
  tx: IDBPTransaction<PnssfSchema, StoreNames<PnssfSchema>[], 'versionchange'>,
): void {
  db.createObjectStore('meta', { keyPath: 'key' });
  db.createObjectStore('operations', { keyPath: 'operationId' }).createIndex('by_status', 'status');
  db.createObjectStore('batches', { keyPath: 'batchId' }).createIndex(
    'by_importedAt',
    'importedAt',
  );
  const cases = db.createObjectStore('cases', { keyPath: 'recordId' });
  cases.createIndex('by_batchId', 'batchId');
  cases.createIndex('by_caseReference', 'caseReference.text');
  cases.createIndex('by_importedAt', 'importedAt');
  db.createObjectStore('importReports', { keyPath: 'reportId' }).createIndex(
    'by_createdAt',
    'createdAt',
  );
  db.createObjectStore('validationRuns', { keyPath: 'validationRunId' }).createIndex(
    'by_createdAt',
    'createdAt',
  );
  const findings = db.createObjectStore('findings', { keyPath: 'findingId' });
  findings.createIndex('by_recordId', 'recordId');
  findings.createIndex('by_validationRunId', 'validationRunId');
  findings.createIndex('by_ruleId', 'ruleId');
  db.createObjectStore('reviewerComments', { keyPath: 'commentId' }).createIndex(
    'by_recordId',
    'recordId',
  );
  db.createObjectStore('screeningConfigs', { keyPath: 'configurationVersion' });
  db.createObjectStore('screeningRuns', { keyPath: 'screeningRunId' }).createIndex(
    'by_finishedAt',
    'finishedAt',
  );
  const pairs = db.createObjectStore('candidatePairs', { keyPath: ['runId', 'pairKey'] });
  pairs.createIndex('by_pairKey', 'pairKey');
  pairs.createIndex('by_runId', 'runId');
  const decisions = db.createObjectStore('decisionEntries', { keyPath: 'decisionEntryId' });
  decisions.createIndex('by_pairKey', 'pairKey');
  decisions.createIndex('by_recordedAt', 'recordedAt');
  db.createObjectStore('aiSuggestions', { keyPath: 'id' }).createIndex('by_subject', 'subject');
  db.createObjectStore('humanDecisions', { keyPath: 'id' }).createIndex('by_subject', 'subject');
  const initial: MetaRecord[] = [
    { key: 'storeRevision', value: 0 },
    { key: 'schemaVersion', value: PNSSF_SCHEMA_VERSION },
  ];
  const meta = tx.objectStore('meta');
  for (const record of initial) void meta.add(record);
}

/**
 * Opens (and on first use creates) database `pnssf` at schema version 1. The returned
 * connection closes itself when another tab opens a newer version, so that the upgrade
 * is not blocked, and then calls `onVersionChange`.
 */
export async function openPnssfDatabase(
  options: OpenPnssfOptions = {},
): Promise<IDBPDatabase<PnssfSchema>> {
  const db = await openDB<PnssfSchema>(PNSSF_DB_NAME, PNSSF_SCHEMA_VERSION, {
    upgrade(upgradeDb, oldVersion, _newVersion, tx) {
      if (oldVersion < 1) createVersion1(upgradeDb, tx);
    },
    blocking() {
      db.close();
      options.onVersionChange?.();
    },
  });
  return db;
}
