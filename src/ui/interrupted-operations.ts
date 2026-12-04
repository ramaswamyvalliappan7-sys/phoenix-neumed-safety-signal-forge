// Interrupted-operation notice state (design 8.3; ADS-20.12, ADS-20.13; task 18.2).
//
// The list is read only while this tab is the confirmed Writer_Tab (writer phase with no
// read-only reason). It is cleared at once when that confirmation ends, so no notice is shown
// before exclusive ownership is confirmed, and a read that finishes after the confirmation
// ended is discarded. Acknowledging a notice changes only its operation marker, through the
// storage function that the caller passes in.
import type { InterruptedOperation } from '../services/interrupted-operations.ts';
import type { AcknowledgeOutcome } from '../storage/index.ts';
import { copy } from './copy.ts';

/** The part of the write gate that the store reads. */
export interface InterruptedNoticeWriter {
  phase(): string;
  readOnlyReason(): string | null;
  onRoleChange(listener: () => void): () => void;
}

export type InterruptedNoticeMessage = 'read-failed' | 'acknowledge-failed' | 'acknowledged' | null;

export interface InterruptedOperationsSnapshot {
  items: readonly InterruptedOperation[];
  message: InterruptedNoticeMessage;
}

export interface InterruptedOperationsStore {
  snapshot(): InterruptedOperationsSnapshot;
  subscribe(listener: () => void): () => void;
  acknowledge(operationId: string): Promise<void>;
}

export interface InterruptedOperationsStoreDependencies {
  writer: InterruptedNoticeWriter;
  read: () => Promise<InterruptedOperation[]>;
  acknowledge: (operationId: string) => Promise<AcknowledgeOutcome>;
}

const EMPTY: InterruptedOperationsSnapshot = Object.freeze({ items: [], message: null });

/** True only while this tab is the confirmed Writer_Tab. Fails closed. */
export function isConfirmedWriterTab(writer: InterruptedNoticeWriter): boolean {
  try {
    return writer.phase() === 'writer' && writer.readOnlyReason() === null;
  } catch {
    return false;
  }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Formats a UTC ISO time as "14:05 UTC on 2 Nov 2026". Returns the fallback for an invalid time. */
export function formatUtcStart(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return copy.interruptedTimeUnknown;
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  const month = MONTHS[date.getUTCMonth()] ?? '';
  return `${hh}:${mm} UTC on ${date.getUTCDate()} ${month} ${date.getUTCFullYear()}`;
}

/** Plain-language names of the operation kinds (fixed text, no stored values). */
const KIND_LABELS: Readonly<Record<InterruptedOperation['kind'], string>> = Object.freeze({
  import: 'An import',
  'import-report': 'An import report',
  'validation-run': 'A validation run',
  'screening-run': 'A screening run',
  'review-disposition': 'A review disposition',
  'reviewer-comment': 'A reviewer comment',
  'backup-restore': 'A restore from a backup',
  'backup-replace': 'A replacement of the local data from a backup',
});

/** The notice sentence for one interrupted operation (ADS-20.13). */
export function interruptedOperationText(item: InterruptedOperation): string {
  return copy.interruptedOperationText
    .replace('{operation}', KIND_LABELS[item.kind])
    .replace('{time}', formatUtcStart(item.startedAt));
}

export function createInterruptedOperationsStore(
  deps: InterruptedOperationsStoreDependencies,
): InterruptedOperationsStore {
  let snap: InterruptedOperationsSnapshot = EMPTY;
  let active = false;
  let epoch = 0;
  const pending = new Set<string>();
  const listeners = new Set<() => void>();
  const publish = (next: InterruptedOperationsSnapshot): void => {
    snap = next;
    for (const listener of [...listeners]) listener();
  };
  const load = (forEpoch: number): void => {
    deps.read().then(
      (items) => {
        if (forEpoch === epoch && active) publish({ items, message: null });
      },
      () => {
        if (forEpoch === epoch && active) publish({ items: [], message: 'read-failed' });
      },
    );
  };
  // Starts or stops the read when the confirmed Writer_Tab state changes.
  const evaluate = (): void => {
    const confirmed = isConfirmedWriterTab(deps.writer);
    if (confirmed && !active) {
      active = true;
      epoch += 1;
      load(epoch);
    } else if (!confirmed && active) {
      active = false;
      epoch += 1;
      pending.clear();
      publish(EMPTY);
    }
  };
  deps.writer.onRoleChange(() => evaluate());
  evaluate();
  return Object.freeze({
    snapshot: () => snap,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    acknowledge: async (operationId: string): Promise<void> => {
      if (pending.has(operationId)) return;
      pending.add(operationId);
      let outcome: AcknowledgeOutcome;
      try {
        outcome = await deps.acknowledge(operationId);
      } catch {
        outcome = { kind: 'refused' };
      } finally {
        pending.delete(operationId);
      }
      if (!active) return;
      if (outcome.kind === 'acknowledged' || outcome.kind === 'already-acknowledged') {
        publish({
          items: snap.items.filter((item) => item.operationId !== operationId),
          message: 'acknowledged',
        });
      } else {
        publish({ items: snap.items, message: 'acknowledge-failed' });
      }
    },
  });
}
