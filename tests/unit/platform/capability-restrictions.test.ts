// Capability restrictions are enforced where the work happens (design 8.4; ADS-15.15;
// task 18.4): not only reported by the capability detector.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  browserWriterLockManager,
  createStoreChannel,
  createStoreSync,
  createWriterCoordinator,
  createWriteGate,
  POLL_INTERVAL_MS,
} from '../../../src/coordination/index.ts';
import { createWriteCrypto } from '../../../src/services/platform/write-crypto.ts';
import { createBrowserHasher } from '../../../src/services/platform/browser-hasher.ts';
import { createBrowserIdGenerator } from '../../../src/services/platform/browser-id-generator.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Web Crypto and crypto.randomUUID', () => {
  it('provide the write services when both exist', () => {
    vi.stubGlobal('crypto', {
      subtle: { digest: () => Promise.resolve(new ArrayBuffer(0)) },
      randomUUID: () => 'x',
    });
    const services = createWriteCrypto();
    expect(services).not.toBeNull();
    expect(services?.ids.next('rec')).toBe('rec_x');
  });

  it('give no write services when randomUUID is missing, and say a secure connection is needed', () => {
    vi.stubGlobal('crypto', { subtle: { digest: () => Promise.resolve(new ArrayBuffer(0)) } });
    expect(createWriteCrypto()).toBeNull();
    expect(() => createBrowserIdGenerator()).toThrow(/secure connection/);
  });

  it('give no write services when Web Crypto subtle is missing, and say a secure connection is needed', () => {
    vi.stubGlobal('crypto', { randomUUID: () => 'x' });
    expect(createWriteCrypto()).toBeNull();
    expect(() => createBrowserHasher()).toThrow(/secure connection/);
  });

  it('give no write services and no exception when crypto is absent altogether', () => {
    vi.stubGlobal('crypto', undefined);
    expect(createWriteCrypto()).toBeNull();
  });
});

describe('Web Locks missing', () => {
  it.each([
    ['navigator.locks absent', {}],
    ['navigator.locks without request', { locks: {} }],
  ])('%s: no confirmed writer, so the tab is read-only', async (_name, nav) => {
    vi.stubGlobal('navigator', nav);
    expect(browserWriterLockManager()).toBeNull();
    const writer = createWriteGate(
      createWriterCoordinator({ locks: browserWriterLockManager(), indexedDbAvailable: true }),
    );
    await writer.start();
    expect(writer.role()).toBe('read-only');
    expect(writer.readOnlyReason()).toBe('no-web-locks');
  });
});

describe('IndexedDB missing', () => {
  it('leaves the tab read-only even when locks exist', async () => {
    const request = vi.fn();
    const writer = createWriterCoordinator({
      locks: { request } as never,
      indexedDbAvailable: false,
    });
    await writer.start();
    expect(writer.role()).toBe('read-only');
    expect(writer.readOnlyReason()).toBe('no-indexeddb');
    expect(request).not.toHaveBeenCalled();
  });
});

describe('BroadcastChannel missing', () => {
  it('gives no channel and keeps revision polling (focus and every 10 seconds)', async () => {
    vi.useFakeTimers();
    const channel = createStoreChannel(() => {
      throw new Error('BroadcastChannel is not defined');
    });
    expect(channel).toBeNull();
    const readRevision = vi.fn(() => Promise.resolve(1));
    const sync = createStoreSync({
      channel,
      readRevision,
      isWriter: () => false,
      onChanged: () => undefined,
      focusTarget: null,
    });
    sync.start();
    await vi.advanceTimersByTimeAsync(0);
    const afterStart = readRevision.mock.calls.length;
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 2);
    expect(readRevision.mock.calls.length).toBe(afterStart + 2);
    sync.dispose();
  });
});
