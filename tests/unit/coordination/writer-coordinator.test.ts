// @vitest-environment node
// Task 8.3: the basic WriterCoordinator (design 8.1; ADS-20.1, ADS-20.2, ADS-20.4,
// ADS-20.15). Unit tests with simulated lock managers: several coordinators sharing one
// simulated manager stand for several tabs of one browser profile. The runWrite
// integration is in tests/integration/writer-coordinator.test.ts.
//
// Limits: these are simulations. They do not show how a particular browser schedules lock
// callbacks or ends locks; one test also runs against Node's own Web Locks implementation
// when the Node version provides it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  WRITER_LOCK_NAME,
  browserWriterLockManager,
  createWriterCoordinator,
  readOnlyNotice,
  type WriterCoordinator,
  type WriterLockManager,
} from '../../../src/coordination/index.ts';
import { copy } from '../../../src/ui/copy.ts';
import {
  createManualLockManager,
  createSimulatedLockManager,
  flush,
} from '../../support/lock-manager.ts';
const started: WriterCoordinator[] = [];
function tab(locks: WriterLockManager | null | undefined, indexedDbAvailable?: boolean) {
  const c = createWriterCoordinator(
    indexedDbAvailable === undefined ? { locks } : { locks, indexedDbAvailable },
  );
  started.push(c);
  return c;
}
afterEach(() => {
  for (const c of started.splice(0)) c.stop();
  vi.unstubAllGlobals();
});
function expectReadOnly(c: WriterCoordinator, reason: string): void {
  expect(c.role()).toBe('read-only');
  expect(c.readOnlyReason()).toBe(reason);
}
describe('initial state fails closed', () => {
  it('is read-only with a non-null reason before start()', () => {
    const c = tab(createSimulatedLockManager());
    expect(c.phase()).toBe('not-started');
    expectReadOnly(c, 'lock-request-failed');
  });
  it('is read-only while the lock request is pending', () => {
    const locks = createManualLockManager();
    const c = tab(locks);
    void c.start();
    expect(c.phase()).toBe('requesting');
    expectReadOnly(c, 'lock-request-failed');
  });
});
describe('one writer (ADS-20.1, ADS-20.2)', () => {
  it('requests pnssf-writer exclusively in "if available" mode and becomes the Writer_Tab', async () => {
    const locks = createSimulatedLockManager();
    const c = tab(locks);
    expect(await c.start()).toEqual({ role: 'writer', reason: null });
    expect(c.role()).toBe('writer');
    expect(c.readOnlyReason()).toBeNull();
    expect(c.phase()).toBe('writer');
    expect(locks.requests).toEqual([
      { name: 'pnssf-writer', options: { mode: 'exclusive', ifAvailable: true } },
    ]);
    expect(WRITER_LOCK_NAME).toBe('pnssf-writer');
  });
  it('keeps the lock held for as long as it reports writer', async () => {
    const locks = createSimulatedLockManager();
    const c = tab(locks);
    await c.start();
    await flush();
    expect(locks.isHeld('pnssf-writer')).toBe(true);
    expect(c.role()).toBe('writer');
  });
  it('exactly one of many tabs started together becomes the writer', async () => {
    const locks = createSimulatedLockManager();
    const tabs = Array.from({ length: 6 }, () => tab(locks));
    const outcomes = await Promise.all(tabs.map((t) => t.start()));
    expect(outcomes.filter((o) => o.role === 'writer')).toHaveLength(1);
    expect(tabs.filter((t) => t.role() === 'writer')).toHaveLength(1);
    for (const t of tabs.filter((x) => x.role() !== 'writer')) {
      expectReadOnly(t, 'lock-held-elsewhere');
    }
  });
});
describe('second tab is read-only (ADS-20.15)', () => {
  it('opens a second tab as read-only and keeps the existing Writer_Tab', async () => {
    const locks = createSimulatedLockManager();
    const first = tab(locks);
    await first.start();
    const second = tab(locks);
    expect(await second.start()).toEqual({ role: 'read-only', reason: 'lock-held-elsewhere' });
    expectReadOnly(second, 'lock-held-elsewhere');
    expect(first.role()).toBe('writer');
    expect(locks.isHeld('pnssf-writer')).toBe(true);
  });
  it('places one queued request; after the writer stops the second tab is offered the lock but stays read-only (task 18.1)', async () => {
    const locks = createSimulatedLockManager();
    const first = tab(locks);
    await first.start();
    const second = tab(locks);
    await second.start();
    expectReadOnly(second, 'lock-held-elsewhere');
    first.stop();
    await flush();
    expect(locks.isHeld('pnssf-writer')).toBe(true);
    expect(second.phase()).toBe('offered');
    expect(second.offerAvailable()).toBe(true);
    expect(second.role()).toBe('read-only');
    expect(second.readOnlyReason()).not.toBeNull();
    expect(locks.requests).toHaveLength(3);
    expect(locks.requests[2]?.options.ifAvailable).toBeUndefined();
  });
});
describe('missing Web Locks makes the tab read-only (ADS-20.4)', () => {
  it.each([
    ['undefined', undefined],
    ['null', null],
    ['an object without request', {} as WriterLockManager],
    ['a non-function request', { request: 'no' } as unknown as WriterLockManager],
  ])('lock manager is %s', async (_label, locks) => {
    const c = tab(locks);
    expect(await c.start()).toEqual({ role: 'read-only', reason: 'no-web-locks' });
    expectReadOnly(c, 'no-web-locks');
  });
  it('a lock manager whose request cannot be read', async () => {
    const locks = Object.defineProperty({}, 'request', {
      get() {
        throw new Error('blocked');
      },
    }) as WriterLockManager;
    const c = tab(locks);
    await c.start();
    expectReadOnly(c, 'no-web-locks');
  });
  it('browserWriterLockManager returns null without navigator.locks', () => {
    vi.stubGlobal('navigator', {});
    expect(browserWriterLockManager()).toBeNull();
    vi.stubGlobal('navigator', { locks: {} });
    expect(browserWriterLockManager()).toBeNull();
    vi.stubGlobal('navigator', undefined);
    expect(browserWriterLockManager()).toBeNull();
    vi.stubGlobal(
      'navigator',
      Object.defineProperty({}, 'locks', {
        get() {
          throw new Error('blocked');
        },
      }),
    );
    expect(browserWriterLockManager()).toBeNull();
  });
  it('a tab using browserWriterLockManager without navigator.locks is read-only', async () => {
    vi.stubGlobal('navigator', {});
    const c = tab(browserWriterLockManager());
    await c.start();
    expectReadOnly(c, 'no-web-locks');
  });
  it('IndexedDB unavailable: read-only and no lock is requested', async () => {
    const locks = createSimulatedLockManager();
    const c = tab(locks, false);
    expect(await c.start()).toEqual({ role: 'read-only', reason: 'no-indexeddb' });
    expect(locks.requests).toEqual([]);
  });
});
describe('failed lock requests make the tab read-only (ADS-20.4)', () => {
  it('request throws synchronously', async () => {
    const c = tab({
      request: () => {
        throw new Error('refused');
      },
    });
    await c.start();
    expectReadOnly(c, 'lock-request-failed');
  });
  it('request rejects before the callback runs (no unhandled rejection)', async () => {
    const c = tab({ request: () => Promise.reject(new Error('refused')) });
    expect(await c.start()).toEqual({ role: 'read-only', reason: 'lock-request-failed' });
  });
  it('a lock that is not the exclusive pnssf-writer lock is not accepted and is released', async () => {
    for (const lock of [
      { name: 'pnssf-writer', mode: 'shared' },
      { name: 'other', mode: 'exclusive' },
    ]) {
      const locks = createManualLockManager();
      const c = tab(locks);
      const pending = c.start();
      expect(locks.answer(lock)).toBeUndefined();
      expect(await pending).toEqual({ role: 'read-only', reason: 'lock-request-failed' });
    }
  });
  it('a request that ends while writing makes the tab read-only at once', async () => {
    const locks = createSimulatedLockManager();
    const c = tab(locks);
    await c.start();
    locks.endHeldLock('pnssf-writer');
    await flush();
    expectReadOnly(c, 'lock-request-failed');
    expect(c.phase()).toBe('read-only');
  });
  it('a request that resolves without holding the lock makes the tab read-only', async () => {
    const locks = createManualLockManager();
    const c = tab(locks);
    const pending = c.start();
    locks.answer({ name: 'pnssf-writer', mode: 'exclusive' });
    expect(await pending).toEqual({ role: 'writer', reason: null });
    locks.finish(true);
    await flush();
    expectReadOnly(c, 'lock-request-failed');
  });
});
describe('release and lifecycle', () => {
  it('stop() makes the writer read-only at once and then releases the lock', async () => {
    const locks = createSimulatedLockManager();
    const c = tab(locks);
    await c.start();
    c.stop();
    expect(c.phase()).toBe('stopped');
    expectReadOnly(c, 'lock-request-failed');
    await flush();
    expect(locks.isHeld('pnssf-writer')).toBe(false);
    const next = tab(locks);
    expect(await next.start()).toEqual({ role: 'writer', reason: null });
  });
  it('repeated stop() calls are harmless', async () => {
    const locks = createSimulatedLockManager();
    const c = tab(locks);
    await c.start();
    c.stop();
    expect(() => {
      c.stop();
      c.stop();
    }).not.toThrow();
    expectReadOnly(c, 'lock-request-failed');
  });
  it('stop() before start(): start() requests nothing and stays read-only', async () => {
    const locks = createSimulatedLockManager();
    const c = tab(locks);
    c.stop();
    expect(await c.start()).toEqual({ role: 'read-only', reason: 'lock-request-failed' });
    expect(locks.requests).toEqual([]);
  });
  it('stop() after an unsuccessful start keeps the original reason', async () => {
    const locks = createSimulatedLockManager();
    await tab(locks).start();
    const second = tab(locks);
    await second.start();
    second.stop();
    expectReadOnly(second, 'lock-held-elsewhere');
  });
  it('stop() during a pending start ends start-up; a late lock is released at once', async () => {
    const locks = createManualLockManager();
    const c = tab(locks);
    const pending = c.start();
    c.stop();
    expect(await pending).toEqual({ role: 'read-only', reason: 'lock-request-failed' });
    expect(locks.answer({ name: 'pnssf-writer', mode: 'exclusive' })).toBeUndefined();
    locks.finish(true);
    await flush();
    expect(c.phase()).toBe('stopped');
    expectReadOnly(c, 'lock-request-failed');
  });
  it('a stopped coordinator cannot be restarted', async () => {
    const locks = createSimulatedLockManager();
    const c = tab(locks);
    await c.start();
    c.stop();
    expect(await c.start()).toEqual({ role: 'writer', reason: null }); // the same earlier promise
    expect(c.role()).toBe('read-only');
    expect(locks.requests).toHaveLength(1);
  });
  it('repeated start() calls return one promise and make one request', async () => {
    const locks = createSimulatedLockManager();
    const c = tab(locks);
    const a = c.start();
    const b = c.start();
    expect(a).toBe(b);
    await a;
    expect(locks.requests).toHaveLength(1);
  });
  it('a second callback call cannot change the role', async () => {
    const locks = createManualLockManager();
    const c = tab(locks);
    const pending = c.start();
    locks.answer(null);
    await pending;
    // The next answer belongs to the queued request (task 18.1). Even a valid lock only
    // makes an offer: the tab is never writable without acceptWriterRole().
    expect(locks.calls).toBe(2);
    locks.answer({ name: 'pnssf-writer', mode: 'exclusive' });
    expect(c.phase()).toBe('offered');
    expect(c.role()).toBe('read-only');
  });
});
describe('public interface', () => {
  it('offers no way to set the role and cannot be modified', () => {
    const c = tab(createSimulatedLockManager());
    expect(Object.keys(c).sort()).toEqual(
      [
        'acceptWriterRole',
        'declineWriterRole',
        'notifyCommitted',
        'offerAvailable',
        'onRemoteCommit',
        'onRoleChange',
        'phase',
        'readOnlyReason',
        'role',
        'start',
        'stop',
      ].sort(),
    );
    expect(Object.isFrozen(c)).toBe(true);
    expect(() => {
      (c as unknown as { role: () => string }).role = () => 'writer';
    }).toThrow(TypeError);
    expect(c.role()).toBe('read-only');
  });
});
describe('read-only wording (ADS-20.4)', () => {
  it('uses the exact required strings from copy.ts', () => {
    expect(copy.readOnlyStatus).toBe('Read-only in this tab');
    expect(copy.readOnlyExplanation).toBe(
      'Editing is unavailable in this tab because exclusive access could not be confirmed.',
    );
  });
  it('gives the notice in every read-only tab and none in the Writer_Tab', async () => {
    const locks = createSimulatedLockManager();
    const writer = tab(locks);
    expect(readOnlyNotice(writer)).not.toBeNull(); // not started yet
    await writer.start();
    const other = tab(locks);
    await other.start();
    const missing = tab(undefined);
    await missing.start();
    const expected = {
      status: 'Read-only in this tab',
      explanation:
        'Editing is unavailable in this tab because exclusive access could not be confirmed.',
    };
    expect(readOnlyNotice(writer)).toBeNull();
    expect(readOnlyNotice(other)).toEqual(expected);
    expect(readOnlyNotice(missing)).toEqual(expected);
    writer.stop();
    expect(readOnlyNotice(writer)).toEqual(expected);
  });
  it('fails closed when the role cannot be read', () => {
    const broken = {
      role: (): 'writer' => {
        throw new Error('unavailable');
      },
      readOnlyReason: () => null,
    };
    expect(readOnlyNotice(broken)).not.toBeNull();
  });
});
const nodeLocks = browserWriterLockManager();
describe('against a real Web Locks implementation (Node navigator.locks)', () => {
  it.runIf(nodeLocks !== null)('one writer, second tab read-only, release on stop', async () => {
    const first = tab(nodeLocks);
    const second = tab(nodeLocks);
    expect(await first.start()).toEqual({ role: 'writer', reason: null });
    expect(await second.start()).toEqual({ role: 'read-only', reason: 'lock-held-elsewhere' });
    first.stop();
    await new Promise((r) => setTimeout(r, 0));
    // The queued second tab now holds the lock as an offer; the third tab sees it held.
    expect(second.phase()).toBe('offered');
    const third = tab(nodeLocks);
    expect(await third.start()).toEqual({ role: 'read-only', reason: 'lock-held-elsewhere' });
    second.stop();
    await new Promise((r) => setTimeout(r, 0));
    expect(third.phase()).toBe('offered');
  });
});
