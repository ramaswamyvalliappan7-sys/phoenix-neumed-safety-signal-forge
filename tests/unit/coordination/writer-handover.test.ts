// @vitest-environment node
// Task 18.1: queued lock request, handover offer, acceptance only after a successful data
// reload, decline and release, and lock loss during the handover (design 8.1; ADS-20.6).
// Several coordinators sharing one simulated lock manager stand for tabs of one profile.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createStoreChannel,
  createWriterCoordinator,
  type WriterCoordinator,
  type WriterLockManager,
} from '../../../src/coordination/index.ts';
import { createBroadcastHub } from '../../support/broadcast.ts';
import { createSimulatedLockManager, flush } from '../../support/lock-manager.ts';

const started: WriterCoordinator[] = [];
function tab(locks: WriterLockManager, reloadData?: () => Promise<void>) {
  const c = createWriterCoordinator(reloadData === undefined ? { locks } : { locks, reloadData });
  started.push(c);
  return c;
}
afterEach(() => {
  for (const c of started.splice(0)) c.stop();
});
function deferred() {
  let resolve: () => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
/** A writer tab and a queued second tab that has just been offered the lock. */
async function offeredSecondTab(reloadData?: () => Promise<void>) {
  const locks = createSimulatedLockManager();
  const first = tab(locks);
  await first.start();
  const second = tab(locks, reloadData);
  await second.start();
  first.stop();
  await flush();
  expect(second.offerAvailable()).toBe(true);
  return { locks, first, second };
}
function expectNeverWritable(c: WriterCoordinator): void {
  expect(c.role()).toBe('read-only');
  expect(c.readOnlyReason()).not.toBeNull();
}

describe('queued request and offer', () => {
  it('a queued tab stays read-only until it actually receives the lock', async () => {
    const locks = createSimulatedLockManager();
    const first = tab(locks);
    await first.start();
    const second = tab(locks);
    await second.start();
    expect(second.phase()).toBe('read-only');
    expect(second.offerAvailable()).toBe(false);
    expectNeverWritable(second);
    expect(locks.requests.map((r) => r.options.ifAvailable)).toEqual([true, true, undefined]);
  });

  it('an offered tab holds the lock but cannot write: role read-only, reason set', async () => {
    const { second } = await offeredSecondTab(() => Promise.resolve());
    expect(second.phase()).toBe('offered');
    expectNeverWritable(second);
  });

  it('announces the offer to role listeners as read-only, never as writer', async () => {
    const locks = createSimulatedLockManager();
    const first = tab(locks);
    await first.start();
    const second = tab(locks);
    const seen: string[] = [];
    second.onRoleChange((role) => seen.push(role));
    await second.start();
    first.stop();
    await flush();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((role) => role === 'read-only')).toBe(true);
  });

  it('a tab that was stopped while queued is never offered the lock', async () => {
    const locks = createSimulatedLockManager();
    const first = tab(locks);
    await first.start();
    const second = tab(locks);
    await second.start();
    second.stop();
    first.stop();
    await flush();
    expect(locks.isHeld('pnssf-writer')).toBe(false);
    expect(second.phase()).toBe('stopped');
    expect(second.offerAvailable()).toBe(false);
  });
});

describe('acceptance only after the reload (ADS-20.6)', () => {
  it('stays read-only while the reload is pending, then becomes the writer', async () => {
    const reload = deferred();
    const { second } = await offeredSecondTab(() => reload.promise);
    const accepted = second.acceptWriterRole();
    await flush();
    expectNeverWritable(second);
    expect(second.phase()).toBe('offered');
    reload.resolve();
    await accepted;
    expect(second.role()).toBe('writer');
    expect(second.readOnlyReason()).toBeNull();
  });

  it('a failed reload leaves the tab read-only with the offer open; a retry can succeed', async () => {
    const reload = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('unreadable'))
      .mockResolvedValue(undefined);
    const { second } = await offeredSecondTab(reload);
    await expect(second.acceptWriterRole()).rejects.toThrow('unreadable');
    expectNeverWritable(second);
    expect(second.offerAvailable()).toBe(true);
    await second.acceptWriterRole();
    expect(second.role()).toBe('writer');
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('without a reload function the offer cannot be accepted (fail closed)', async () => {
    const { second } = await offeredSecondTab();
    await expect(second.acceptWriterRole()).rejects.toThrow();
    expectNeverWritable(second);
  });

  it('refuses to accept when no offer is open', async () => {
    const locks = createSimulatedLockManager();
    const first = tab(locks, () => Promise.resolve());
    await first.start();
    await expect(first.acceptWriterRole()).rejects.toThrow();
    const second = tab(locks, () => Promise.resolve());
    await second.start();
    await expect(second.acceptWriterRole()).rejects.toThrow();
    expectNeverWritable(second);
  });

  it('a second accept while the reload runs shares the first one (one reload)', async () => {
    const reload = deferred();
    const fn = vi.fn(() => reload.promise);
    const { second } = await offeredSecondTab(fn);
    const a = second.acceptWriterRole();
    const b = second.acceptWriterRole();
    reload.resolve();
    await Promise.all([a, b]);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('the lock during the asynchronous handover', () => {
  it('decline while the reload is pending: the tab never becomes writable and the lock is released', async () => {
    const reload = deferred();
    const { locks, second } = await offeredSecondTab(() => reload.promise);
    const accepted = second.acceptWriterRole();
    const outcome = accepted.then(
      () => 'accepted',
      () => 'rejected',
    );
    second.declineWriterRole();
    reload.resolve();
    expect(await outcome).toBe('rejected');
    await flush();
    expectNeverWritable(second);
    expect(second.phase()).toBe('read-only');
    expect(locks.isHeld('pnssf-writer')).toBe(false);
  });

  it('stop while the reload is pending: the tab never becomes writable', async () => {
    const reload = deferred();
    const { locks, second } = await offeredSecondTab(() => reload.promise);
    const outcome = second.acceptWriterRole().then(
      () => 'accepted',
      () => 'rejected',
    );
    second.stop();
    reload.resolve();
    expect(await outcome).toBe('rejected');
    await flush();
    expect(second.phase()).toBe('stopped');
    expectNeverWritable(second);
    expect(locks.isHeld('pnssf-writer')).toBe(false);
  });

  it('lock lost while the reload is pending: the tab never becomes writable', async () => {
    const reload = deferred();
    const { locks, second } = await offeredSecondTab(() => reload.promise);
    const outcome = second.acceptWriterRole().then(
      () => 'accepted',
      () => 'rejected',
    );
    locks.endHeldLock('pnssf-writer');
    await flush();
    reload.resolve();
    expect(await outcome).toBe('rejected');
    expectNeverWritable(second);
    expect(second.offerAvailable()).toBe(false);
  });

  it('lock lost after acceptance makes the tab read-only at once', async () => {
    const { locks, second } = await offeredSecondTab(() => Promise.resolve());
    await second.acceptWriterRole();
    expect(second.role()).toBe('writer');
    locks.endHeldLock('pnssf-writer');
    await flush();
    expectNeverWritable(second);
  });

  it('a reload that fails after the lock was lost cannot enable editing', async () => {
    const reload = deferred();
    const { locks, second } = await offeredSecondTab(() => reload.promise);
    const outcome = second.acceptWriterRole().then(
      () => 'accepted',
      () => 'rejected',
    );
    locks.endHeldLock('pnssf-writer');
    await flush();
    reload.reject(new Error('unreadable'));
    expect(await outcome).toBe('rejected');
    expectNeverWritable(second);
  });
});

describe('decline passes the lock on', () => {
  it('releases the lock so that the next queued tab is offered it, without queueing again', async () => {
    const locks = createSimulatedLockManager();
    const first = tab(locks);
    await first.start();
    const second = tab(locks, () => Promise.resolve());
    await second.start();
    const third = tab(locks, () => Promise.resolve());
    await third.start();
    const requestsBefore = locks.requests.length;
    first.stop();
    await flush();
    expect(second.offerAvailable()).toBe(true);
    expect(third.offerAvailable()).toBe(false);
    second.declineWriterRole();
    await flush();
    expect(third.offerAvailable()).toBe(true);
    expectNeverWritable(second);
    expect(second.offerAvailable()).toBe(false);
    expect(locks.requests.length).toBe(requestsBefore);
    await third.acceptWriterRole();
    expect(third.role()).toBe('writer');
    expectNeverWritable(second);
  });

  it('declining with nobody waiting leaves the lock free and the tab read-only', async () => {
    const { locks, second } = await offeredSecondTab(() => Promise.resolve());
    second.declineWriterRole();
    await flush();
    expect(locks.isHeld('pnssf-writer')).toBe(false);
    expectNeverWritable(second);
  });

  it('declining without an offer does nothing', async () => {
    const locks = createSimulatedLockManager();
    const first = tab(locks);
    await first.start();
    first.declineWriterRole();
    expect(first.role()).toBe('writer');
  });
});

describe('commit notifications through the coordinator (ADS-20.3)', () => {
  it('notifyCommitted posts only the revision and the kind; the other tab hears it', () => {
    const hub = createBroadcastHub();
    const locks = createSimulatedLockManager();
    const a = createWriterCoordinator({ locks, channel: createStoreChannel(() => hub.open()) });
    const b = createWriterCoordinator({ locks, channel: createStoreChannel(() => hub.open()) });
    started.push(a, b);
    const heard: Array<[number, string]> = [];
    const stop = b.onRemoteCommit((revision, kind) => heard.push([revision, kind]));
    a.notifyCommitted(4, 'review-disposition');
    expect(hub.posted).toEqual([{ type: 'commit', revision: 4, kind: 'review-disposition' }]);
    expect(heard).toEqual([[4, 'review-disposition']]);
    stop();
    a.notifyCommitted(5, 'import');
    expect(heard).toHaveLength(1);
  });

  it('without a channel nothing is posted and nothing fails', () => {
    const c = createWriterCoordinator({ locks: createSimulatedLockManager() });
    started.push(c);
    expect(() => c.notifyCommitted(1, 'import')).not.toThrow();
    expect(c.onRemoteCommit(() => undefined)()).toBeUndefined();
  });

  it('a failing channel never throws out of notifyCommitted', () => {
    const hub = createBroadcastHub();
    const raw = hub.open();
    raw.failNextPosts(2);
    const c = createWriterCoordinator({
      locks: createSimulatedLockManager(),
      channel: createStoreChannel(() => raw),
    });
    started.push(c);
    expect(() => c.notifyCommitted(1, 'import')).not.toThrow();
  });
});
