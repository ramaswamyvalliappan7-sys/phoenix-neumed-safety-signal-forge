// Reader of interrupted operations (design 8.3; ADS-20.12, ADS-20.13; task 18.2).
//
// An operation marker that is still 'started' and belongs to another tab session is listed.
// Markers of this tab are never listed, because this tab may still be running them. Only the
// fields the notice needs leave this module: the operation kind, the start time, and the
// marker identifier used for acknowledgement. No case data is read.
//
// Residual limit: a marker of another tab is listed whenever it is 'started'. A live writer
// normally cannot coexist with this tab, because only one tab holds the Writer_Lock, so a
// 'started' marker of another tab is normally a genuinely interrupted operation. A writer
// whose lock the browser ended while the tab stayed open could still have a running operation;
// that case is documented as a limitation, not detected.
import type { IsoUtc, WriteKind } from '../core/types.ts';
import { operationMarkersByStatus, type PnssfDatabase } from '../storage/index.ts';

export interface InterruptedOperation {
  operationId: string;
  kind: WriteKind;
  startedAt: IsoUtc;
}

export interface InterruptedOperationsDependencies {
  openDatabase: () => Promise<PnssfDatabase>;
  /** The tab session of this tab; its own markers are never listed. */
  ownTabSession: string;
}

/** Creates the reader. It writes nothing; the notice requests acknowledgement separately. */
export function createInterruptedOperationsReader(
  deps: InterruptedOperationsDependencies,
): () => Promise<InterruptedOperation[]> {
  return async () => {
    const db = await deps.openDatabase();
    const markers = await operationMarkersByStatus(db, 'started');
    return markers
      .filter((marker) => marker.tabSession !== deps.ownTabSession)
      .map((marker) => ({
        operationId: marker.operationId,
        kind: marker.kind,
        startedAt: marker.startedAt,
      }))
      .sort((a, b) => (a.startedAt < b.startedAt ? -1 : a.startedAt > b.startedAt ? 1 : 0));
  };
}
