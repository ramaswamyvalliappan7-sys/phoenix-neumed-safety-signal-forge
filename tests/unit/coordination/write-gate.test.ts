// Task 18.2 unit tests for the write gate (design 8.1; ADS-15.11). The real WriterCoordinator
// runs against the simulated lock manager; the gate may only take write capability away.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createWriterCoordinator,
  createWriteGate,
  WRITER_LOCK_NAME,
  type WriteGate,
  type WriterCoordinator,
} from '../../../src/coordination/index.ts';
import { createSimulatedLockManager, flush } from '../../support/lock-manager.ts';

const made: WriterCoordinator[] = [];
afterEach(() => {
  for (const c of made.splice(0)) c.stop();
});

async function writerGate(): Promise<{
  coordinator: WriterCoordinator;
  gate: WriteGate;
  locks: ReturnType<typeof createSimulatedLockManager>;
}> {
  const locks = createSimulatedLockManager();
  const coordinator = createWriterCoordinator({ locks, reloadData: () => Promise.resolve() });
  made.push(coordinator);
  const gate = createWriteGate(coordinator);
  await gate.start();
  await flush();
  return { coordinator, gate, locks };
}

describe('write gate (task 18.2)', () => {
  it('passes the coordinator state through until a newer version is opened', async () => {
    const { gate } = await writerGate();
    expect(gate.role()).toBe('writer');
    expect(gate.readOnlyReason()).toBeNull();
    expect(gate.phase()).toBe('writer');
    expect(gate.revoked()).toBe(false);
  });

  it('revokes write capability at once, releases the lock, and tells listeners the new role', async () => {
    const { gate, locks } = await writerGate();
    const seen: string[] = [];
    gate.onRoleChange((role) => seen.push(role));
    gate.revokeForNewerVersion();
    expect(gate.role()).toBe('read-only');
    expect(gate.readOnlyReason()).toBe('newer-version-opened');
    expect(gate.revoked()).toBe(true);
    await flush();
    expect(locks.isHeld(WRITER_LOCK_NAME)).toBe(false);
    expect(seen).toContain('read-only');
  });

  it('is idempotent and never becomes writable again', async () => {
    const { gate } = await writerGate();
    const listener = vi.fn();
    gate.onRoleChange(listener);
    gate.revokeForNewerVersion();
    const calls = listener.mock.calls.length;
    gate.revokeForNewerVersion();
    expect(listener.mock.calls.length).toBe(calls);
    expect(gate.role()).toBe('read-only');
    expect(gate.offerAvailable()).toBe(false);
  });

  it('refuses a handover after the revocation even when an offer had been made', async () => {
    const locks = createSimulatedLockManager();
    const first = createWriterCoordinator({ locks });
    const reloadData = vi.fn(() => Promise.resolve());
    const second = createWriterCoordinator({ locks, reloadData });
    made.push(first, second);
    await first.start();
    await second.start();
    const gate = createWriteGate(second);
    first.stop();
    await flush();
    expect(gate.offerAvailable()).toBe(true);
    gate.revokeForNewerVersion();
    await expect(gate.acceptWriterRole()).rejects.toThrow();
    expect(reloadData).not.toHaveBeenCalled();
    expect(gate.role()).toBe('read-only');
  });

  it('keeps the other listeners working when one listener throws, and unsubscribe stops calls', async () => {
    const { gate } = await writerGate();
    const good = vi.fn();
    gate.onRoleChange(() => {
      throw new Error('listener failure');
    });
    const unsubscribe = gate.onRoleChange(good);
    gate.revokeForNewerVersion();
    expect(good).toHaveBeenCalledWith('read-only');
    unsubscribe();
    const count = good.mock.calls.length;
    gate.onRoleChange(() => undefined);
    expect(good.mock.calls.length).toBe(count);
  });
});
