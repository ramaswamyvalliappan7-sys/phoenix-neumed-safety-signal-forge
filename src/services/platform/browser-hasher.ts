// Browser adapter for the Hasher interface (design 1).
//
// SHA-256 through the Web Crypto API (crypto.subtle.digest) over the UTF-8
// bytes of the text, returned as 64 lower-case hexadecimal characters.
// crypto.subtle requires a secure context (HTTPS or localhost).

import type { Hasher } from '../../core/types.ts';

export type DigestSource = Pick<SubtleCrypto, 'digest'>;

export function createBrowserHasher(
  subtle: DigestSource | undefined = globalThis.crypto?.subtle,
): Hasher {
  if (typeof subtle?.digest !== 'function') {
    throw new Error('Web Crypto SHA-256 is not available. A secure connection is required.');
  }
  const encoder = new TextEncoder();
  return {
    async sha256Hex(text: string): Promise<string> {
      const digest = await subtle.digest('SHA-256', encoder.encode(text));
      return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(
        '',
      );
    },
  };
}
