// Unit tests for identifier formats and Pair_Keys (design 1; INT-3.11, ADS-1.2, ADS-2.3, ADS-19.1).
import { describe, expect, it } from 'vitest';
import {
  CONFIGURATION_VERSION_PATTERN,
  UUID_ID_PATTERN,
  UUID_ID_PREFIXES,
  isBatchId,
  isConfigurationVersion,
  isIdentifier,
  isRecordId,
  makePairKey,
} from '../../src/core/ids.ts';
import type { RecordId } from '../../src/core/types.ts';

const UUID = '3f2b8c1e-9a4d-4e6f-8b2a-1c3d5e7f9a0b';

describe('identifier formats', () => {
  it('accepts every UUID-based prefix with a lower-case UUID version 4', () => {
    for (const prefix of UUID_ID_PREFIXES) {
      expect(UUID_ID_PATTERN.test(`${prefix}_${UUID}`)).toBe(true);
      expect(isIdentifier(prefix, `${prefix}_${UUID}`)).toBe(true);
    }
  });

  it('accepts each RFC 4122 variant digit 8, 9, a, and b', () => {
    for (const variant of ['8', '9', 'a', 'b']) {
      expect(isRecordId(`rec_3f2b8c1e-9a4d-4e6f-${variant}b2a-1c3d5e7f9a0b`)).toBe(true);
    }
  });

  it.each([
    ['unknown prefix', `xyz_${UUID}`],
    ['missing prefix', UUID],
    ['upper-case prefix', `REC_${UUID}`],
    ['upper-case hexadecimal', `rec_${UUID.toUpperCase()}`],
    ['UUID version 1', 'rec_3f2b8c1e-9a4d-1e6f-8b2a-1c3d5e7f9a0b'],
    ['invalid variant digit', 'rec_3f2b8c1e-9a4d-4e6f-cb2a-1c3d5e7f9a0b'],
    ['UUID without hyphens', 'rec_3f2b8c1e9a4d4e6f8b2a1c3d5e7f9a0b'],
    ['leading space', ` rec_${UUID}`],
    ['trailing newline', `rec_${UUID}\n`],
    ['non-hexadecimal character', 'rec_3f2b8c1e-9a4d-4e6f-8b2a-1c3d5e7f9a0g'],
    ['empty string', ''],
  ])('rejects an identifier with %s', (_label, value) => {
    expect(UUID_ID_PATTERN.test(value)).toBe(false);
    expect(isRecordId(value)).toBe(false);
  });

  it('rejects non-string values', () => {
    for (const value of [undefined, null, 42, {}, [`rec_${UUID}`]]) {
      expect(isRecordId(value)).toBe(false);
      expect(isConfigurationVersion(value)).toBe(false);
    }
  });

  it('checks that the prefix matches the expected identifier kind', () => {
    expect(isRecordId(`bat_${UUID}`)).toBe(false);
    expect(isBatchId(`bat_${UUID}`)).toBe(true);
    expect(isBatchId(`rec_${UUID}`)).toBe(false);
    expect(isIdentifier('run', `val_${UUID}`)).toBe(false);
  });

  it('accepts a Configuration_Version of cfg_ and 16 lower-case hexadecimal characters only', () => {
    expect(CONFIGURATION_VERSION_PATTERN.test('cfg_0123456789abcdef')).toBe(true);
    expect(isConfigurationVersion('cfg_0123456789abcdef')).toBe(true);
    for (const bad of [
      'cfg_0123456789abcde',
      'cfg_0123456789abcdef0',
      'cfg_0123456789ABCDEF',
      'cfg_0123456789abcdeg',
      'sev_0123456789abcdef',
      'cfg_0123456789abcdef ',
    ]) {
      expect(isConfigurationVersion(bad)).toBe(false);
    }
  });
});

describe('makePairKey', () => {
  const lower: RecordId = 'rec_00000000-0000-4000-8000-000000000001';
  const higher: RecordId = 'rec_00000000-0000-4000-8000-000000000002';

  it('puts the lower Record_ID first and joins with "|"', () => {
    expect(makePairKey(lower, higher)).toBe(`${lower}|${higher}`);
    expect(makePairKey(higher, lower)).toBe(`${lower}|${higher}`);
  });

  it('uses UTF-16 code-unit order, not locale order', () => {
    // Code units: "B" (0x42) < "a" (0x61), although many locales sort "a" before "B".
    const a = 'rec_a' as RecordId;
    const b = 'rec_B' as RecordId;
    expect(makePairKey(a, b)).toBe('rec_B|rec_a');
    // A surrogate pair (U+1F48A, code unit 0xD83D) sorts before U+FFFD (0xFFFD) by code unit,
    // although its code point is higher.
    const astral = 'rec_\u{1F48A}' as RecordId;
    const bmp = 'rec_\uFFFD' as RecordId;
    expect(makePairKey(bmp, astral)).toBe(`${astral}|${bmp}`);
  });

  it('refuses identical Record_IDs', () => {
    expect(() => makePairKey(lower, lower)).toThrow(
      'makePairKey requires two different Record_IDs.',
    );
  });
});
