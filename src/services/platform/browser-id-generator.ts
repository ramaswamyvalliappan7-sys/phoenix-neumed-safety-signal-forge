// Browser adapter for the IdGenerator interface (design 1; INT-3.11, ADS-1.2).
//
// Identifiers are `<prefix>_<random UUID version 4>` from crypto.randomUUID().
// They are never derived from a Case_Reference, a file name, or any other
// content. crypto.randomUUID requires a secure context (HTTPS or localhost).

import type { IdGenerator } from '../../core/types.ts';

export type RandomUuidSource = Pick<Crypto, 'randomUUID'>;

export function createBrowserIdGenerator(
  source: RandomUuidSource = globalThis.crypto,
): IdGenerator {
  if (typeof source?.randomUUID !== 'function') {
    throw new Error('crypto.randomUUID is not available. A secure connection is required.');
  }
  return {
    next<P extends string>(prefix: P): `${P}_${string}` {
      return `${prefix}_${source.randomUUID()}`;
    },
  };
}
