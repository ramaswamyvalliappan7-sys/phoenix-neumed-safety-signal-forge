// Persistent-storage request (design 8.4; ADS-15.13, ADS-15.17; task 18.4).
import { describe, expect, it, vi } from 'vitest';
import {
  createPersistenceMonitor,
  persistenceWarningNeeded,
  type StorageManagerLike,
} from '../../../src/services/platform/storage-persistence.ts';

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

function storage(persisted: boolean | 'reject' | 'throw', persist: boolean | 'reject' | 'throw') {
  const persistedFn = vi.fn((): Promise<boolean> => {
    if (persisted === 'throw') throw new Error('persisted failed');
    return persisted === 'reject' ? Promise.reject(new Error('no')) : Promise.resolve(persisted);
  });
  const persistFn = vi.fn((): Promise<boolean> => {
    if (persist === 'throw') throw new Error('persist failed');
    return persist === 'reject' ? Promise.reject(new Error('no')) : Promise.resolve(persist);
  });
  const manager: StorageManagerLike = { persisted: persistedFn, persist: persistFn };
  return { manager, persistedFn, persistFn };
}

describe('persistence monitor', () => {
  it('makes no request before a commit is confirmed', async () => {
    const { manager, persistedFn, persistFn } = storage(false, true);
    const monitor = createPersistenceMonitor(manager);
    await settle();
    expect(monitor.status()).toBe('not-checked');
    expect(persistedFn).not.toHaveBeenCalled();
    expect(persistFn).not.toHaveBeenCalled();
  });

  it('checks persisted() first, then requests persistence once, and records "persistent"', async () => {
    const { manager, persistedFn, persistFn } = storage(false, true);
    const monitor = createPersistenceMonitor(manager);
    monitor.noteCommitted();
    await settle();
    expect(persistedFn.mock.invocationCallOrder[0]).toBeLessThan(
      persistFn.mock.invocationCallOrder[0] ?? 0,
    );
    expect(monitor.status()).toBe('persistent');
    expect(persistenceWarningNeeded(monitor.status())).toBe(false);
  });

  it('does not request again when persisted() already reports true', async () => {
    const { manager, persistFn } = storage(true, true);
    const monitor = createPersistenceMonitor(manager);
    monitor.noteCommitted();
    await settle();
    expect(persistFn).not.toHaveBeenCalled();
    expect(monitor.status()).toBe('persistent');
  });

  it('records "refused" and needs the warning when persist() answers false', async () => {
    const { manager } = storage(false, false);
    const monitor = createPersistenceMonitor(manager);
    monitor.noteCommitted();
    await settle();
    expect(monitor.status()).toBe('refused');
    expect(persistenceWarningNeeded(monitor.status())).toBe(true);
  });

  it('is "unavailable" at once when the Storage API is absent, and never throws on commit', async () => {
    const monitor = createPersistenceMonitor(null);
    expect(monitor.status()).toBe('unavailable');
    expect(() => monitor.noteCommitted()).not.toThrow();
    await settle();
    expect(monitor.status()).toBe('unavailable');
    expect(persistenceWarningNeeded('unavailable')).toBe(true);
  });

  it('is "unavailable" when the Storage API has no persist function', async () => {
    const monitor = createPersistenceMonitor({ persisted: () => Promise.resolve(false) });
    monitor.noteCommitted();
    await settle();
    expect(monitor.status()).toBe('unavailable');
  });

  it.each([
    ['persisted() rejects', 'reject', true, 'persistent'],
    ['persisted() throws', 'throw', false, 'refused'],
    ['persist() rejects', false, 'reject', 'check-failed'],
    ['persist() throws', false, 'throw', 'check-failed'],
  ] as const)('%s without an unhandled error', async (_name, persisted, persist, expected) => {
    const { manager } = storage(persisted, persist);
    const monitor = createPersistenceMonitor(manager);
    expect(() => monitor.noteCommitted()).not.toThrow();
    await settle();
    expect(monitor.status()).toBe(expected);
  });

  it('asks the browser only once however many commits follow', async () => {
    const { manager, persistedFn, persistFn } = storage(false, false);
    const monitor = createPersistenceMonitor(manager);
    for (let i = 0; i < 5; i += 1) monitor.noteCommitted();
    await settle();
    monitor.noteCommitted();
    await settle();
    expect(persistedFn).toHaveBeenCalledTimes(1);
    expect(persistFn).toHaveBeenCalledTimes(1);
  });

  it('notifies subscribers of a change and stops after unsubscribe', async () => {
    const { manager } = storage(false, true);
    const monitor = createPersistenceMonitor(manager);
    const listener = vi.fn();
    const unsubscribe = monitor.subscribe(listener);
    monitor.noteCommitted();
    await settle();
    // not-persistent (observed), then persistent (after the request)
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    expect(() => monitor.noteCommitted()).not.toThrow();
  });

  it('does not store anything in localStorage or sessionStorage', async () => {
    const { manager } = storage(false, true);
    const monitor = createPersistenceMonitor(manager);
    monitor.noteCommitted();
    await settle();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });
});
