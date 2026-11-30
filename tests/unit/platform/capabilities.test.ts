// Start-up capability detection (design 8.4; ADS-15.15; task 18.4).
import { describe, expect, it } from 'vitest';
import {
  detectCapabilities,
  readCapabilityEnvironment,
  type CapabilityEnvironment,
} from '../../../src/services/platform/capabilities.ts';

class FakeChannel {}

function fullEnvironment(): CapabilityEnvironment {
  return {
    indexedDB: { open: () => undefined },
    BroadcastChannel: FakeChannel,
    navigator: { serviceWorker: {}, locks: { request: () => undefined } },
    crypto: { subtle: { digest: () => undefined }, randomUUID: () => 'x' },
    isSecureContext: true,
  };
}

describe('detectCapabilities', () => {
  it('reports nothing missing when every capability is present', () => {
    const report = detectCapabilities(fullEnvironment());
    expect(report.missing).toEqual([]);
    expect(report.secureContextRelevant).toBe(false);
    expect(report.secureContext).toBe(true);
  });

  const single: Array<[string, (e: CapabilityEnvironment) => void, string]> = [
    ['IndexedDB absent', (e) => delete e.indexedDB, 'indexeddb'],
    ['IndexedDB object without open', (e) => (e.indexedDB = {}), 'indexeddb'],
    ['IndexedDB null', (e) => (e.indexedDB = null), 'indexeddb'],
    [
      'Service Worker absent',
      (e) => (e.navigator = { locks: { request: () => 1 } }),
      'service-worker',
    ],
    ['Web Locks absent', (e) => (e.navigator = { serviceWorker: {} }), 'web-locks'],
    [
      'Web Locks object without request',
      (e) => (e.navigator = { serviceWorker: {}, locks: {} }),
      'web-locks',
    ],
    ['BroadcastChannel absent', (e) => delete e.BroadcastChannel, 'broadcast-channel'],
    ['Web Crypto subtle absent', (e) => (e.crypto = { randomUUID: () => 'x' }), 'web-crypto'],
    [
      'subtle without digest',
      (e) => (e.crypto = { subtle: {}, randomUUID: () => 'x' }),
      'web-crypto',
    ],
    ['randomUUID absent', (e) => (e.crypto = { subtle: { digest: () => 1 } }), 'random-uuid'],
  ];
  it.each(single)('%s is the only missing capability', (_name, remove, id) => {
    const environment = fullEnvironment();
    remove(environment);
    expect(detectCapabilities(environment).missing).toEqual([id]);
  });

  it('reports several missing capabilities in a fixed order', () => {
    const report = detectCapabilities({ isSecureContext: false });
    expect(report.missing).toEqual([
      'indexeddb',
      'service-worker',
      'web-locks',
      'broadcast-channel',
      'web-crypto',
      'random-uuid',
    ]);
    expect(report.secureContextRelevant).toBe(true);
    expect(report.secureContext).toBe(false);
  });

  it('reports a plain-HTTP style environment: only the crypto pair is secure-context related', () => {
    const environment = fullEnvironment();
    environment.crypto = null;
    environment.isSecureContext = false;
    const report = detectCapabilities(environment);
    expect(report.missing).toEqual(['web-crypto', 'random-uuid']);
    expect(report.secureContextRelevant).toBe(true);
    expect(report.secureContext).toBe(false);
  });

  it('reports no secure-context answer when the browser gives none', () => {
    const environment = fullEnvironment();
    delete environment.isSecureContext;
    expect(detectCapabilities(environment).secureContext).toBeNull();
  });

  it('does not call any detected function (no side effects)', () => {
    let calls = 0;
    const spy = () => {
      calls += 1;
    };
    detectCapabilities({
      indexedDB: { open: spy },
      BroadcastChannel: spy,
      navigator: { serviceWorker: {}, locks: { request: spy } },
      crypto: { subtle: { digest: spy }, randomUUID: spy },
    });
    expect(calls).toBe(0);
  });

  it('treats getters that throw as missing, without throwing', () => {
    const throwing = (): never => {
      throw new Error('blocked');
    };
    const source = {};
    for (const key of ['indexedDB', 'BroadcastChannel', 'navigator', 'crypto', 'isSecureContext']) {
      Object.defineProperty(source, key, { get: throwing });
    }
    const report = detectCapabilities(readCapabilityEnvironment(source));
    expect(report.missing).toHaveLength(6);
    expect(report.secureContext).toBeNull();
  });

  it('treats nested getters that throw as missing, without throwing', () => {
    const throwing = (): never => {
      throw new Error('blocked');
    };
    const nav = {};
    Object.defineProperty(nav, 'serviceWorker', { get: throwing });
    Object.defineProperty(nav, 'locks', { get: throwing });
    const cryptoApi = {};
    Object.defineProperty(cryptoApi, 'subtle', { get: throwing });
    Object.defineProperty(cryptoApi, 'randomUUID', { get: throwing });
    const environment = fullEnvironment();
    environment.navigator = nav;
    environment.crypto = cryptoApi;
    expect(detectCapabilities(environment).missing).toEqual([
      'service-worker',
      'web-locks',
      'web-crypto',
      'random-uuid',
    ]);
  });

  it('reads the real test environment without throwing', () => {
    expect(() => detectCapabilities()).not.toThrow();
  });
});
