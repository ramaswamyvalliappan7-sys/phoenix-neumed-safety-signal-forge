// WriterCoordinator.onRoleChange (design 8.1; task 11.1 status bar). Listeners only observe:
// they are told about every change of phase or reason and cannot change the role.
import { describe, expect, it } from 'vitest';
import {
  createWriterCoordinator,
  type WriterCoordinator,
} from '../../../src/coordination/index.ts';
import {
  createManualLockManager,
  createSimulatedLockManager,
  flush,
} from '../../support/lock-manager.ts';

const WRITER_LOCK = { name: 'pnssf-writer', mode: 'exclusive' };

function record(c: WriterCoordinator) {
  const seen: string[] = [];
  const off = c.onRoleChange((role) => {
    seen.push(`${role}:${c.phase()}:${c.readOnlyReason() ?? 'none'}`);
  });
  return { seen, off };
}

describe('WriterCoordinator.onRoleChange', () => {
  it('reports requesting, writer, and the end of the lock, each once', async () => {
    const locks = createManualLockManager();
    const c = createWriterCoordinator({ locks });
    const { seen } = record(c);
    expect(seen).toEqual([]);
    void c.start();
    void c.start();
    expect(seen).toEqual(['read-only:requesting:lock-request-failed']);
    locks.answer(WRITER_LOCK);
    expect(seen).toEqual(['read-only:requesting:lock-request-failed', 'writer:writer:none']);
    locks.finish(false);
    await flush();
    expect(seen.at(-1)).toBe('read-only:read-only:lock-request-failed');
    expect(seen).toHaveLength(3);
  });

  it('reports a lock held elsewhere, missing Web Locks, and missing IndexedDB', async () => {
    const shared = createSimulatedLockManager();
    const first = createWriterCoordinator({ locks: shared });
    await first.start();
    const second = createWriterCoordinator({ locks: shared });
    const a = record(second);
    await second.start();
    expect(a.seen.at(-1)).toBe('read-only:read-only:lock-held-elsewhere');
    first.stop();

    const noLocks = createWriterCoordinator({ locks: undefined });
    const b = record(noLocks);
    await noLocks.start();
    expect(b.seen).toEqual(['read-only:read-only:no-web-locks']);

    const noDb = createWriterCoordinator({ locks: shared, indexedDbAvailable: false });
    const d = record(noDb);
    await noDb.start();
    expect(d.seen).toEqual(['read-only:read-only:no-indexeddb']);
  });

  it('reports stop() and stops reporting after the listener is removed', async () => {
    const shared = createSimulatedLockManager();
    const c = createWriterCoordinator({ locks: shared });
    const { seen, off } = record(c);
    await c.start();
    expect(c.role()).toBe('writer');
    c.stop();
    expect(seen.at(-1)).toBe('read-only:stopped:lock-request-failed');
    await flush();
    expect(shared.isHeld('pnssf-writer')).toBe(false);
    const count = seen.length;
    off();
    c.stop();
    expect(seen).toHaveLength(count);

    const other = createWriterCoordinator({ locks: shared });
    const r = record(other);
    r.off();
    await other.start();
    expect(r.seen).toEqual([]);
    other.stop();
  });

  it('a throwing listener cannot change the role or release the lock', async () => {
    const shared = createSimulatedLockManager();
    const c = createWriterCoordinator({ locks: shared });
    c.onRoleChange(() => {
      throw new Error('listener failure');
    });
    const { seen } = record(c);
    await c.start();
    expect(c.role()).toBe('writer');
    expect(shared.isHeld('pnssf-writer')).toBe(true);
    expect(seen.at(-1)).toBe('writer:writer:none');
    c.stop();
  });
});
