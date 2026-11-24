// @vitest-environment node
// Unit tests for the browser adapters (src/services/platform) and the deterministic
// test fakes (tests/support/fakes.ts). Node provides the same Web Crypto API
// (crypto.randomUUID and crypto.subtle) as browsers in a secure context.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { isIdentifier, isRecordId } from '../../src/core/ids.ts';
import {
  createBrowserClock,
  createBrowserHasher,
  createBrowserIdGenerator,
} from '../../src/services/platform/index.ts';
import {
  createFixedStepClock,
  createRecordingHasher,
  createSequentialIdGenerator,
} from '../support/fakes.ts';

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

// Published SHA-256 test vectors (FIPS 180-2 examples for "abc", and the empty string).
const SHA256_EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const SHA256_ABC = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

describe('browser IdGenerator adapter', () => {
  it('returns <prefix>_<UUID v4> identifiers that pass the format check', () => {
    const ids = createBrowserIdGenerator();
    for (let i = 0; i < 50; i += 1) {
      expect(isRecordId(ids.next('rec'))).toBe(true);
      expect(isIdentifier('bat', ids.next('bat'))).toBe(true);
    }
  });

  it('uses the injected randomUUID source and nothing else', () => {
    const ids = createBrowserIdGenerator({
      randomUUID: () => '3f2b8c1e-9a4d-4e6f-8b2a-1c3d5e7f9a0b',
    });
    expect(ids.next('rec')).toBe('rec_3f2b8c1e-9a4d-4e6f-8b2a-1c3d5e7f9a0b');
  });

  it('refuses to start when crypto.randomUUID is unavailable', () => {
    expect(() => createBrowserIdGenerator({} as Pick<Crypto, 'randomUUID'>)).toThrow(
      'crypto.randomUUID is not available',
    );
  });
});

describe('browser Hasher adapter', () => {
  it('matches published SHA-256 test vectors as lower-case hexadecimal', async () => {
    const hasher = createBrowserHasher();
    expect(await hasher.sha256Hex('')).toBe(SHA256_EMPTY);
    expect(await hasher.sha256Hex('abc')).toBe(SHA256_ABC);
  });

  it('hashes the UTF-8 bytes of non-ASCII text', async () => {
    const text = 'Synthetic caf\u00e9 \u{1F48A} e\u0301';
    const expected = createHash('sha256').update(text, 'utf8').digest('hex');
    expect(await createBrowserHasher().sha256Hex(text)).toBe(expected);
  });

  it('refuses to start when Web Crypto is unavailable', () => {
    expect(() => createBrowserHasher({} as Pick<SubtleCrypto, 'digest'>)).toThrow(
      'Web Crypto SHA-256 is not available',
    );
  });
});

describe('browser Clock adapter', () => {
  it('returns UTC ISO 8601 with milliseconds', () => {
    expect(createBrowserClock().nowUtc()).toMatch(ISO_UTC);
    expect(createBrowserClock(() => Date.UTC(2026, 10, 2, 14, 5, 9, 123)).nowUtc()).toBe(
      '2026-11-02T14:05:09.123Z',
    );
  });
});

describe('deterministic fakes', () => {
  it('sequential IdGenerator gives valid, distinct, repeatable identifiers', () => {
    const first = createSequentialIdGenerator();
    const second = createSequentialIdGenerator();
    const a = [first.next('rec'), first.next('bat'), first.next('rec')];
    const b = [second.next('rec'), second.next('bat'), second.next('rec')];
    expect(a).toEqual(b);
    expect(a).toEqual([
      'rec_00000000-0000-4000-8000-000000000001',
      'bat_00000000-0000-4000-8000-000000000002',
      'rec_00000000-0000-4000-8000-000000000003',
    ]);
    expect(new Set(a).size).toBe(3);
    expect(isRecordId(a[0])).toBe(true);
    expect(isIdentifier('bat', a[1])).toBe(true);
    expect(first.issued).toEqual(a);
  });

  it('fixed-step Clock returns the start time and then advances by the step', () => {
    const clock = createFixedStepClock('2026-11-02T14:05:09.123Z', 1500);
    expect([clock.nowUtc(), clock.nowUtc(), clock.nowUtc()]).toEqual([
      '2026-11-02T14:05:09.123Z',
      '2026-11-02T14:05:10.623Z',
      '2026-11-02T14:05:12.123Z',
    ]);
    const frozen = createFixedStepClock('2026-11-02T00:00:00.000Z', 0);
    expect(frozen.nowUtc()).toBe(frozen.nowUtc());
    expect(() => createFixedStepClock('2026-11-02 14:05')).toThrow();
  });

  it('recording Hasher matches the browser adapter and records inputs', async () => {
    const fake = createRecordingHasher();
    const real = createBrowserHasher();
    for (const text of ['', 'abc', 'caf\u00e9 \u{1F48A}']) {
      expect(await fake.sha256Hex(text)).toBe(await real.sha256Hex(text));
    }
    expect(fake.inputs).toEqual(['', 'abc', 'caf\u00e9 \u{1F48A}']);
  });
});
