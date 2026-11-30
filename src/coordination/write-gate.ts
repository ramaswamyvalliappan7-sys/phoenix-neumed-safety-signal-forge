// Write gate (design 8.1; ADS-15.11, ADS-20.1; task 18.2).
//
// The gate wraps this tab's WriterCoordinator. Normally it passes every call through. After
// a newer version of the database is opened in another tab (versionchange), the gate revokes
// this tab's write capability for good: it reports a read-only tab with the reason
// 'newer-version-opened', refuses handover acceptance, and stops the coordinator, which
// releases the Writer_Lock. Every writer check (runWrite, the status bar, the write controls)
// reads the gate, so none of them can write through an outdated connection.
//
// The gate never grants permission to write. It can only take permission away.
import type { ReadOnlyReason, TabRole } from '../core/types.ts';
import type { WriterCoordinator } from './writer-coordinator.ts';

/** A WriterCoordinator whose write capability can be revoked after a newer database version. */
export type WriteGate = WriterCoordinator & {
  /** Revokes write capability at once and releases the lock. Idempotent. */
  revokeForNewerVersion(): void;
  /** True after revokeForNewerVersion(); never becomes false again. */
  revoked(): boolean;
};

export function createWriteGate(coordinator: WriterCoordinator): WriteGate {
  let isRevoked = false;
  const listeners = new Set<(role: TabRole) => void>();
  const roleNow = (): TabRole => (isRevoked ? 'read-only' : coordinator.role());
  const emit = (): void => {
    const role = roleNow();
    for (const listener of [...listeners]) {
      try {
        listener(role);
      } catch {
        // A failing listener must not affect the other listeners or the gate.
      }
    }
  };
  coordinator.onRoleChange(() => emit());
  const gate: WriteGate = {
    role: roleNow,
    readOnlyReason: (): ReadOnlyReason | null =>
      isRevoked ? 'newer-version-opened' : coordinator.readOnlyReason(),
    phase: () => coordinator.phase(),
    start: () => coordinator.start(),
    stop: () => coordinator.stop(),
    onRoleChange: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    offerAvailable: () => !isRevoked && coordinator.offerAvailable(),
    acceptWriterRole: () =>
      isRevoked
        ? Promise.reject(new Error('This tab cannot enable editing after a newer version opened.'))
        : coordinator.acceptWriterRole(),
    declineWriterRole: () => coordinator.declineWriterRole(),
    notifyCommitted: (revision, kind) => coordinator.notifyCommitted(revision, kind),
    onRemoteCommit: (callback) => coordinator.onRemoteCommit(callback),
    revokeForNewerVersion: () => {
      if (isRevoked) return;
      isRevoked = true;
      try {
        coordinator.stop();
      } catch {
        // stop() does not throw; the revocation stands either way.
      }
      emit();
    },
    revoked: () => isRevoked,
  };
  return Object.freeze(gate);
}
