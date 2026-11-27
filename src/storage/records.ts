// Storage-only record types (design 8.2, 8.3, and Data Models; task 8.1).
// These are system metadata, not case data: operation markers in the `operations`
// store and the entries of the `meta` store. Case data, rule output, and review
// dispositions use the record types of src/core/types.ts.
import type { IsoUtc, WriteKind } from '../core/types.ts';

/** Status of an operation marker (design 8.2). */
export type OperationStatus = 'started' | 'committed' | 'failed' | 'cancelled' | 'acknowledged';

/** Recorded cause of a failed or cancelled operation (design 8.2). */
export type OperationFailureCause =
  | 'stale'
  | 'quota'
  | 'constraint'
  | 'worker-error'
  | 'stall'
  | 'count-mismatch'
  | 'pair-limit'
  | 'cancelled'
  | 'unknown';

/**
 * Operation marker (design 8.2). Added with status 'started' before a Write_Operation;
 * its status is the only stored value that is ever changed in place, and a marker is
 * never deleted. Markers hold no case data and are never shown as saved data (design 8.3).
 */
export interface OperationMarker {
  operationId: string;
  kind: WriteKind;
  status: OperationStatus;
  startedAt: IsoUtc;
  tabSession: string;
  endedAt?: IsoUtc;
  failureCause?: OperationFailureCause;
}

/**
 * Entries of the `meta` store that schema version 1 creates in its upgrade transaction
 * (scientific lead decision Q4 of task 8.1). `persistentStorage` and `activeConfigVersion`
 * are added by their own later tasks; Store_Revision changes belong to runWrite (task 8.2).
 */
export type MetaRecord =
  { key: 'storeRevision'; value: number } | { key: 'schemaVersion'; value: number };
