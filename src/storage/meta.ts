// Reads of the `meta` store (task 8.1). Schema version 1 creates `storeRevision` (0) and
// `schemaVersion` (1) in its upgrade transaction. This module has no write function:
// Store_Revision changes only inside runWrite's commit transaction (task 8.2).
import type { MetaRecord } from './records.ts';
import type { PnssfDatabase } from './schema.ts';

export function getMetaRecord(
  db: PnssfDatabase,
  key: MetaRecord['key'],
): Promise<MetaRecord | undefined> {
  return db.get('meta', key);
}
