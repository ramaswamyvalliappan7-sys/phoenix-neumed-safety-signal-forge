// Start-up browser capability detection (design 8.4; ADS-15.15; task 18.4).
//
// Names each missing browser feature so the interface can state the Core_Operations it makes
// unavailable. Detection only reads the environment: it never throws, never opens a database,
// never requests a lock, never creates a channel, and never reads stored data. The
// restrictions themselves are enforced where they already live: the WriterCoordinator (no Web
// Locks or no IndexedDB means every tab is read-only), createBrowserServices (no Web Crypto or
// randomUUID means no write service), and StoreSync (no BroadcastChannel means polling).

export type CapabilityId =
  'indexeddb' | 'service-worker' | 'web-locks' | 'broadcast-channel' | 'web-crypto' | 'random-uuid';

/** The parts of the browser environment that are inspected. Every part is optional. */
export interface CapabilityEnvironment {
  indexedDB?: { open?: unknown } | null | undefined;
  BroadcastChannel?: unknown;
  navigator?: { serviceWorker?: unknown; locks?: { request?: unknown } | null } | null;
  crypto?: { subtle?: { digest?: unknown } | null; randomUUID?: unknown } | null;
  isSecureContext?: boolean | undefined;
}

export interface CapabilityReport {
  /** Missing capabilities, in a fixed order. Empty when every capability is present. */
  missing: readonly CapabilityId[];
  /** True when a missing capability needs a secure context (HTTPS or localhost). */
  secureContextRelevant: boolean;
  /** The browser's own answer; null when it does not report one. */
  secureContext: boolean | null;
}

function read<T>(getter: () => T): T | undefined {
  try {
    return getter();
  } catch {
    return undefined;
  }
}

/** Reads the current browser environment. A property that throws counts as missing. */
export function readCapabilityEnvironment(source: object = globalThis): CapabilityEnvironment {
  const g = source as Record<string, unknown>;
  return {
    indexedDB: read(() => g['indexedDB'] as CapabilityEnvironment['indexedDB']),
    BroadcastChannel: read(() => g['BroadcastChannel']),
    navigator: read(() => g['navigator'] as CapabilityEnvironment['navigator']) ?? null,
    crypto: read(() => g['crypto'] as CapabilityEnvironment['crypto']) ?? null,
    isSecureContext: read(() => g['isSecureContext'] as boolean | undefined),
  };
}

export function detectCapabilities(
  environment: CapabilityEnvironment = readCapabilityEnvironment(),
): CapabilityReport {
  const nav = read(() => environment.navigator) ?? null;
  const cryptoApi = read(() => environment.crypto) ?? null;
  const missing: CapabilityId[] = [];
  // IndexedDB and Web Locks count as present only when the function the application calls
  // (indexedDB.open, navigator.locks.request) can be called.
  if (typeof read(() => environment.indexedDB?.open) !== 'function') missing.push('indexeddb');
  const serviceWorker = read(() => nav?.serviceWorker);
  if (serviceWorker === undefined || serviceWorker === null) missing.push('service-worker');
  if (typeof read(() => nav?.locks?.request) !== 'function') missing.push('web-locks');
  if (typeof read(() => environment.BroadcastChannel) !== 'function') {
    missing.push('broadcast-channel');
  }
  if (typeof read(() => cryptoApi?.subtle?.digest) !== 'function') missing.push('web-crypto');
  if (typeof read(() => cryptoApi?.randomUUID) !== 'function') missing.push('random-uuid');
  const isSecure = read(() => environment.isSecureContext);
  return Object.freeze({
    missing: Object.freeze(missing),
    secureContextRelevant: missing.includes('web-crypto') || missing.includes('random-uuid'),
    secureContext: typeof isSecure === 'boolean' ? isSecure : null,
  });
}
