// Browser-only adapters for the injected core services. These live outside
// src/core so that the core stays free of browser APIs (design, Layers).

export { createBrowserIdGenerator, type RandomUuidSource } from './browser-id-generator.ts';
export { createBrowserHasher, type DigestSource } from './browser-hasher.ts';
export { createBrowserClock } from './browser-clock.ts';
export { createBrowserScreeningWorker } from './browser-screening-worker.ts';
export * from './capabilities.ts';
export * from './storage-persistence.ts';
export * from './write-crypto.ts';
export { createBrowserDownload, OBJECT_URL_REVOKE_DELAY_MS } from './browser-download.ts';
