// Operation markers (design 8.2 and 8.3; task 8.1).
//
// This module is the foundation only. The T1/T2/T3 pattern that decides when a marker is
// added and finalised, the Store_Revision check, and the acknowledgement workflow belong to
// runWrite (task 8.2) and the interrupted-operation notice (task 18.2).
//
// A marker's status is the only stored value that is ever changed in place
// (design 8.2). The change is allowed only from 'started' to 'committed', 'failed',
// 'cancelled', or 'acknowledged'; a marker in any other status is never changed again,
// and a marker is never deleted. Only status, endedAt, and failureCause change;
// operationId, kind, startedAt, and tabSession are kept. The Data Models table says
// markers are "removed in the write"; following design 8.2 (scientific lead decision Q5),
// no marker is ever removed.
import type { IsoUtc } from '../core/types.ts';
import type { OperationFailureCause, OperationMarker, OperationStatus } from './records.ts';
import type { PnssfDatabase, PnssfWriteTransaction } from './schema.ts';

/** The allowed status changes of a marker that is still 'started'. */
export type OperationStatusChange =
  | { status: 'committed'; endedAt: IsoUtc }
  | { status: 'failed'; endedAt: IsoUtc; failureCause: OperationFailureCause }
  | { status: 'cancelled'; endedAt: IsoUtc; failureCause: OperationFailureCause }
  | { status: 'acknowledged' };

const FAILURE_CAUSES: readonly string[] = [
  'stale',
  'quota',
  'constraint',
  'worker-error',
  'stall',
  'count-mismatch',
  'pair-limit',
  'cancelled',
  'unknown',
];

function isNonEmptyText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

/** Adds a new marker with status 'started' inside the caller's read-write transaction. */
export async function addOperationMarker(
  tx: PnssfWriteTransaction,
  marker: OperationMarker,
): Promise<void> {
  if (marker.status !== 'started' || 'endedAt' in marker || 'failureCause' in marker) {
    throw new Error(
      "A new operation marker must have status 'started' and no end time or failure cause. Nothing was stored.",
    );
  }
  await tx.objectStore('operations').add(marker);
}

/**
 * Changes the status of one marker that is still 'started', inside the caller's read-write
 * transaction. Refuses an unknown marker, a marker in any other status, and any change
 * not listed in OperationStatusChange; nothing is written when it refuses.
 */
export async function updateOperationStatus(
  tx: PnssfWriteTransaction,
  operationId: string,
  change: OperationStatusChange,
): Promise<void> {
  const status: unknown = change.status;
  const store = tx.objectStore('operations');
  const current = await store.get(operationId);
  if (current === undefined) {
    throw new Error('No operation marker exists with this identifier. Nothing was changed.');
  }
  if (current.status !== 'started') {
    throw new Error(
      "Only an operation marker with status 'started' can change status. Nothing was changed.",
    );
  }
  const next: OperationMarker = { ...current };
  if (status === 'committed' && 'endedAt' in change && isNonEmptyText(change.endedAt)) {
    next.status = 'committed';
    next.endedAt = change.endedAt;
  } else if (
    (status === 'failed' || status === 'cancelled') &&
    'failureCause' in change &&
    isNonEmptyText(change.endedAt) &&
    FAILURE_CAUSES.includes(change.failureCause)
  ) {
    next.status = status;
    next.endedAt = change.endedAt;
    next.failureCause = change.failureCause;
  } else if (status === 'acknowledged') {
    next.status = 'acknowledged';
  } else {
    throw new Error('This operation marker status change is not allowed. Nothing was changed.');
  }
  await store.put(next);
}

export function getOperationMarker(
  db: PnssfDatabase,
  operationId: string,
): Promise<OperationMarker | undefined> {
  return db.get('operations', operationId);
}

export function operationMarkersByStatus(
  db: PnssfDatabase,
  status: OperationStatus,
): Promise<OperationMarker[]> {
  return db.getAllFromIndex('operations', 'by_status', status);
}
