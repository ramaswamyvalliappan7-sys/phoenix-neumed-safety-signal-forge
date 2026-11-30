// Deterministic checks of the screening benchmark dataset (task 14.3). No timing is
// measured here; the benchmark itself runs with `npm run bench:screening`.
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_VALIDATION_CONFIG_FILE,
  createValidationConfig,
  validateCase,
} from '../../src/core/validation/index.ts';
import type { IsoDate } from '../../src/core/types.ts';
import {
  BENCHMARK_RECORD_COUNT,
  NEAR_COPY_INTERVAL,
  SAMPLE_FILES,
  buildBenchmarkCases,
  buildBenchmarkRows,
  readSampleRows,
} from '../bench/dataset.ts';
import { createRecordingHasher } from '../support/fakes.ts';

const SAMPLE_COUNT = 18;

describe('screening benchmark dataset', () => {
  const sample = readSampleRows();
  const rows = buildBenchmarkRows();
  const cases = buildBenchmarkCases();

  it('reads both accepted sample files without parse errors', () => {
    expect(sample.perFile).toEqual([16, 2]);
    expect(sample.rows).toHaveLength(SAMPLE_COUNT);
  });

  it('refuses to start when a sample file has a parse error', () => {
    const malformed = (): string => 'case_reference,narrative\n"DSS-0001,unterminated quote\n';
    expect(() => readSampleRows(malformed)).toThrow(/Benchmark refused: .*parse error/);
    expect(() =>
      readSampleRows((file) => (file === SAMPLE_FILES[1] ? malformed() : 'a,b\n1,2\n')),
    ).toThrow(new RegExp(`Benchmark refused: ${SAMPLE_FILES[1]}`));
  });

  it('builds exactly 500 cases with no redacted value', () => {
    expect(rows).toHaveLength(BENCHMARK_RECORD_COUNT);
    expect(cases).toHaveLength(BENCHMARK_RECORD_COUNT);
    expect(JSON.stringify(cases)).not.toContain('[REDACTED]');
  });

  it('passes the accepted case validation rules with no Error finding in any generated case', async () => {
    const config = await createValidationConfig(
      DEFAULT_VALIDATION_CONFIG_FILE,
      createRecordingHasher(),
    );
    const referenceDate = '2026-11-30' as IsoDate;
    const generatedErrors = cases
      .slice(SAMPLE_COUNT)
      .flatMap((c) => validateCase(c, config, referenceDate))
      .filter((f) => f.severity === 'Error');
    expect(generatedErrors).toEqual([]);
    // The sample-set cases are validated too; their findings are the accepted ones.
    for (const c of cases.slice(0, SAMPLE_COUNT)) {
      expect(() => validateCase(c, config, referenceDate)).not.toThrow();
    }
  });

  it('gives every case a unique Record_ID', () => {
    expect(new Set(cases.map((c) => c.recordId)).size).toBe(BENCHMARK_RECORD_COUNT);
  });

  it('generates unique Case_References and keeps the sample set repeats', () => {
    const generated = rows.slice(SAMPLE_COUNT).map((r) => r.case_reference);
    expect(new Set(generated).size).toBe(generated.length);
    const sampleRefs = rows.slice(0, SAMPLE_COUNT).map((r) => r.case_reference);
    expect(sampleRefs).toEqual(sample.rows.map((r) => r.case_reference));
    expect(new Set(sampleRefs).size).toBeLessThan(sampleRefs.length);
    expect(generated.some((ref) => ref !== undefined && sampleRefs.includes(ref))).toBe(false);
  });

  it('plants a near-copy after every 25th generated case, with its own identifiers', () => {
    const planted: number[] = [];
    for (let i = SAMPLE_COUNT; i < rows.length; i += 1) {
      const g = i - SAMPLE_COUNT;
      if (g > 0 && g % NEAR_COPY_INTERVAL === 0) planted.push(i);
    }
    expect(planted).toHaveLength(19);
    for (const i of planted) {
      const copy = rows[i] as Record<string, string>;
      const original = rows[i - 1] as Record<string, string>;
      expect(copy.case_reference).not.toBe(original.case_reference);
      expect(cases[i]?.recordId).not.toBe(cases[i - 1]?.recordId);
      const days =
        (Date.parse(copy.receipt_date ?? '') - Date.parse(original.receipt_date ?? '')) /
        86_400_000;
      expect(days).toBe(1);
      for (const key of Object.keys(original)) {
        if (key !== 'case_reference' && key !== 'receipt_date') {
          expect(copy[key], key).toBe(original[key]);
        }
      }
    }
  });

  it('is reproducible with the fixed seed', () => {
    expect(buildBenchmarkRows()).toEqual(rows);
    expect(buildBenchmarkCases()).toEqual(cases);
  });
});
