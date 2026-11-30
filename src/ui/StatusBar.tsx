import { useCallback, useSyncExternalStore } from 'react';
import type { ReadOnlyReason } from '../core/types.ts';
import type { CoordinatorPhase, WriterCoordinator } from '../coordination/index.ts';
import type { Announcement } from './announcer.ts';
import { copy } from './copy.ts';

// Status bar of the persistent chrome (design 12.3 item 2, 8.1; ADS-20.4, ADS-20.5;
// task 11.1). It is the application's polite live region. It only reads the state of the
// WriterCoordinator; it never requests, holds, or releases the Writer_Lock itself.
//
// Extension points for later tasks: the offline status, the persistent-storage warning,
// and the update-available notice are added as further items in this region.

/** The part of the WriterCoordinator that the status bar reads. */
export type WriterStatusSource = Pick<
  WriterCoordinator,
  'phase' | 'readOnlyReason' | 'onRoleChange'
>;

const REASON_TEXT: Record<ReadOnlyReason, string> = {
  'no-web-locks': copy.readOnlyReasonNoWebLocks,
  'lock-held-elsewhere': copy.readOnlyReasonLockHeldElsewhere,
  'lock-request-failed': copy.readOnlyReasonLockRequestFailed,
  'no-indexeddb': copy.readOnlyReasonNoIndexedDb,
  'newer-version-opened': copy.readOnlyReasonNewerVersion,
};

export interface WriterState {
  phase: CoordinatorPhase;
  reason: ReadOnlyReason | null;
}

// Fails closed: if the coordinator cannot be read, the tab is shown as read-only.
function readState(writer: WriterStatusSource): string {
  try {
    return `${writer.phase()}|${writer.readOnlyReason() ?? ''}`;
  } catch {
    return 'read-only|lock-request-failed';
  }
}

function parseState(snapshot: string): WriterState {
  const [phase, reason] = snapshot.split('|') as [CoordinatorPhase, string];
  return { phase, reason: reason === '' ? null : (reason as ReadOnlyReason) };
}

/**
 * The current writer state of this tab, read from the WriterCoordinator (fails closed to
 * read-only). Pages use it to make write controls unavailable (design 8.1; ADS-20.5).
 */
export function useWriterState(writer: WriterStatusSource): WriterState {
  const subscribe = useCallback(
    (onChange: () => void) => writer.onRoleChange(() => onChange()),
    [writer],
  );
  const getSnapshot = useCallback(() => readState(writer), [writer]);
  return parseState(useSyncExternalStore(subscribe, getSnapshot));
}

/** True only when the coordinator has confirmed the Writer_Lock for this tab. */
export function isConfirmedWriter({ phase, reason }: WriterState): boolean {
  return phase === 'writer' && reason === null;
}

/** The plain-language text of a read-only reason. */
export function readOnlyReasonText(reason: ReadOnlyReason | null): string {
  return REASON_TEXT[reason ?? 'lock-request-failed'];
}

export function StatusBar({
  writer,
  announcement = null,
  notice = null,
}: {
  writer: WriterStatusSource;
  /** One line about a screening run in another tab (task 18.1). */
  notice?: string | null;
  /** The latest page announcement (task 11.2), read in this polite live region. */
  announcement?: Announcement | null;
}) {
  const { phase, reason } = useWriterState(writer);

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={copy.statusBarLabel}
      className="border-b border-slate-200 bg-white px-4 py-2 text-sm"
    >
      <div className="mx-auto max-w-7xl">
        <WriterStatusText phase={phase} reason={reason} />
        {notice !== null && notice !== '' && <p className="mt-1">{notice}</p>}
        {announcement !== null && (
          <p key={announcement.id} className="mt-1 font-medium">
            {announcement.text}
          </p>
        )}
      </div>
    </div>
  );
}

function WriterStatusText({ phase, reason }: WriterState) {
  // Writer only when the coordinator has confirmed the lock (phase 'writer', no reason).
  if (phase === 'writer' && reason === null) {
    return (
      <p>
        <strong className="font-semibold">{copy.writerStatus}.</strong> {copy.writerExplanation}
      </p>
    );
  }
  // The lock request has not been answered yet; no reason has been determined.
  if (phase === 'not-started' || phase === 'requesting') {
    return (
      <p>
        <strong className="font-semibold">{copy.readOnlyStatus}.</strong> {copy.readOnlyChecking}
      </p>
    );
  }
  return (
    <p>
      <strong className="font-semibold">{copy.readOnlyStatus}.</strong> {copy.readOnlyExplanation}{' '}
      {copy.readOnlyReasonLabel} {REASON_TEXT[reason ?? 'lock-request-failed']}
    </p>
  );
}
