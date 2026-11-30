// The crypto services every Write_Operation needs (design 8.4; ADS-15.15; task 18.4).
//
// Record identifiers come from crypto.randomUUID and hashes from Web Crypto (SubtleCrypto).
// Both need a secure context. When either is missing this returns null, and the application
// then creates no write service at all: import, validation, screening, review dispositions,
// and comments are unavailable, instead of failing part-way through a write.

import type { Hasher, IdGenerator } from '../../core/types.ts';
import { createBrowserHasher } from './browser-hasher.ts';
import { createBrowserIdGenerator } from './browser-id-generator.ts';

export interface WriteCrypto {
  ids: IdGenerator;
  hasher: Hasher;
}

export function createWriteCrypto(): WriteCrypto | null {
  try {
    return { ids: createBrowserIdGenerator(), hasher: createBrowserHasher() };
  } catch {
    return null;
  }
}
