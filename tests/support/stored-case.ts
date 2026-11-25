// Builders for StoredCase values used by the validation tests (task 4.1).
// Every value is invented. Rows go through the real screenRow, mapRow, and
// normalizeIntake steps, so the cases look exactly like imported cases.
import { mapRow } from '../../src/core/intake/map-row.ts';
import { normalizeIntake } from '../../src/core/intake/normalize.ts';
import { screenRow } from '../../src/core/privacy/screen.ts';
import type { BatchId, RecordId, StoredCase } from '../../src/core/types.ts';
import { SYNTHETIC_ROW } from './case-file.ts';

export const TEST_RECORD_ID: RecordId = 'rec_00000000-0000-4000-8000-000000000001';
export const TEST_BATCH_ID: BatchId = 'bat_00000000-0000-4000-8000-000000000002';

/** Screens and maps one row of column values into a StoredCase (row number 2 by default). */
export function storedCaseFromValues(
  values: Readonly<Record<string, string>>,
  rowNumber = 2,
): StoredCase {
  const result = mapRow(screenRow(values), rowNumber);
  if (result.kind !== 'case') throw new Error(`Expected a case, got ${result.kind}.`);
  const { normalizations } = normalizeIntake(result.draft);
  return {
    ...result.draft,
    recordId: TEST_RECORD_ID,
    batchId: TEST_BATCH_ID,
    importedAt: '2026-11-02T14:05:09.123Z',
    normalizations,
  };
}

/** The complete invented baseline row with some columns changed. */
export function storedCase(overrides: Readonly<Record<string, string>> = {}): StoredCase {
  return storedCaseFromValues({ ...SYNTHETIC_ROW, ...overrides });
}

/** Freezes a value and everything inside it, so that any write throws in strict mode. */
export function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}
