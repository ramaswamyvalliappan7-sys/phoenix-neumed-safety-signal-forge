// Start-up persistence status (design 8.4; ADS-15.13, ADS-15.17; task 18.4 corrections).
import { describe, expect, it, vi } from 'vitest';
import {
  createPersistenceMonitor,
  persistenceWarningNeeded,
  type PersistenceStatus,
} from '../../../src/services/platform/storage-persistence.ts';

async function settle(): Promise<void> {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

function fake(persisted: boolean | 'reject', persist: boolean) {
  const persistedFn = vi.fn(() =>
    persisted === 'reject' ? Promise.reject(new Error('no')) : Promise.resolve(persisted),
  );
  const persistFn = vi.fn(() => Promise.resolve(persist));
  return { manager: { persisted: persistedFn, persist: persistFn }, persistedFn, persistFn };
}

describe('start-up observation', () => {
  it('reports a non-persistent store before any write and never calls persist()', async () => {
    const { manager, persistedFn, persistFn } = fake(false, true);
    const monitor = createPersistenceMonitor(manager);
    monitor.observe();
    await settle();
    expect(monitor.status()).toBe('not-persistent');
    expect(persistenceWarningNeeded(monitor.status())).toBe(true);
    expect(persistedFn).toHaveBeenCalledTimes(1);
    expect(persistFn).not.toHaveBeenCalled();
  });

  it('reports an already persistent store without a warning, and never requests', async () => {
    const { manager, persistFn } = fake(true, true);
    const monitor = createPersistenceMonitor(manager);
    monitor.observe();
    await settle();
    expect(monitor.status()).toBe('persistent');
    expect(persistenceWarningNeeded(monitor.status())).toBe(false);
    monitor.noteCommitted();
    await settle();
    expect(persistFn).not.toHaveBeenCalled();
  });

  it('shows the check-failed warning when persisted() rejects, without requesting', async () => {
    const { manager, persistFn } = fake('reject', true);
    const monitor = createPersistenceMonitor(manager);
    monitor.observe();
    await settle();
    expect(monitor.status()).toBe('check-failed');
    expect(persistFn).not.toHaveBeenCalled();
  });

  it('shows the unavailable warning when the Storage API is absent', () => {
    const monitor = createPersistenceMonitor(null);
    expect(() => monitor.observe()).not.toThrow();
    expect(monitor.status()).toBe('unavailable');
    expect(persistenceWarningNeeded(monitor.status())).toBe(true);
  });

  it('shows the unavailable warning when the Storage API has neither function', async () => {
    const monitor = createPersistenceMonitor({});
    monitor.observe();
    await settle();
    expect(monitor.status()).toBe('unavailable');
  });

  it('stays unchecked when only persist() exists, until the first commit', async () => {
    const persist = vi.fn(() => Promise.resolve(true));
    const monitor = createPersistenceMonitor({ persist });
    monitor.observe();
    await settle();
    expect(monitor.status()).toBe('not-checked');
    expect(persist).not.toHaveBeenCalled();
    monitor.noteCommitted();
    await settle();
    expect(monitor.status()).toBe('persistent');
  });

  it('reads persisted() once however often it is observed', async () => {
    const { manager, persistedFn } = fake(false, true);
    const monitor = createPersistenceMonitor(manager);
    monitor.observe();
    monitor.observe();
    await settle();
    expect(persistedFn).toHaveBeenCalledTimes(1);
  });
});

describe('start-up check and first commit together', () => {
  it('requests once after a non-persistent start-up, with no contradictory status', async () => {
    const { manager, persistedFn, persistFn } = fake(false, true);
    const monitor = createPersistenceMonitor(manager);
    const seen: PersistenceStatus[] = [];
    monitor.subscribe(() => seen.push(monitor.status()));
    monitor.observe();
    monitor.noteCommitted();
    monitor.noteCommitted();
    await settle();
    monitor.noteCommitted();
    await settle();
    expect(persistedFn).toHaveBeenCalledTimes(1);
    expect(persistFn).toHaveBeenCalledTimes(1);
    expect(seen).toEqual(['not-persistent', 'persistent']);
  });

  it('records "refused" after a non-persistent start-up when the request is declined', async () => {
    const { manager, persistFn } = fake(false, false);
    const monitor = createPersistenceMonitor(manager);
    monitor.observe();
    await settle();
    monitor.noteCommitted();
    await settle();
    expect(persistFn).toHaveBeenCalledTimes(1);
    expect(monitor.status()).toBe('refused');
  });

  it('a commit before the start-up check finishes does not skip the request', async () => {
    const { manager, persistFn } = fake(false, true);
    const monitor = createPersistenceMonitor(manager);
    monitor.noteCommitted();
    monitor.observe();
    await settle();
    expect(persistFn).toHaveBeenCalledTimes(1);
    expect(monitor.status()).toBe('persistent');
  });
});
