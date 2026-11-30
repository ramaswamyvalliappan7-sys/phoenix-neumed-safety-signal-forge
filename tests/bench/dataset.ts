// Synthetic dataset for the screening benchmark (task 14.3; design 5.10, "Performance
// targets"). Every value is invented. No case describes a real person, product, or report.
//
// The set is the cases of the accepted Duplicate_Sample_Set (public/samples, read from
// disk) scaled to a fixed number of cases with a seeded pseudo-random generator, so every
// run builds exactly the same records. Every row passes through the real screenRow,
// mapRow, and normalizeIntake steps (storedCaseFromValues), so the cases look like
// imported cases.
//
// The generated cases use invented product and event words, so the benchmark compares
// mostly unlike records, with one invented near-copy planted after every 25th generated
// case. This keeps the number of listed pairs far below the 5,000 stored-pair limit. The
// listed-pair count of a run is reported by the benchmark; it is a property of this
// invented data and says nothing about real report sets.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Papa from 'papaparse';
import type { RecordId, StoredCase } from '../../src/core/types.ts';
import { SYNTHETIC_ROW } from '../support/case-file.ts';
import { createSequentialIdGenerator } from '../support/fakes.ts';
import { storedCaseFromValues } from '../support/stored-case.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const SAMPLE_FILES = [
  'public/samples/duplicate-sample-set-1-first-import.csv',
  'public/samples/duplicate-sample-set-2-second-import.csv',
] as const;

/** Records of the benchmark; the locked task 14.3 text says "scaled to 500 records". */
export const BENCHMARK_RECORD_COUNT = 500;
/** Seed of the pseudo-random generator; changing it changes the dataset. */
export const BENCHMARK_SEED = 14003;
/** One planted near-copy follows every this many generated cases. */
export const NEAR_COPY_INTERVAL = 25;

export type Row = Record<string, string>;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SYLLABLES_A = ['bar', 'cor', 'del', 'fen', 'gal', 'hix', 'jor', 'kel', 'lum', 'mav'];
const SYLLABLES_B = ['ta', 'vo', 'ri', 'mu', 'ne', 'so', 'da', 'pi', 'lo', 'ze'];
const SYLLABLES_C = ['dex', 'lin', 'zol', 'mab', 'tan', 'vir', 'pam', 'rol'];
const EVENTS = [
  'headache',
  'nausea',
  'dizziness',
  'fatigue',
  'tremor',
  'insomnia',
  'cough',
  'back pain',
  'palpitations',
  'dry mouth',
  'blurred vision',
  'itching',
  'constipation',
  'diarrhoea',
  'sweating',
  'joint pain',
  'low appetite',
  'ankle swelling',
  'ringing in ears',
  'muscle cramps',
];
const QUALIFICATIONS = ['physician', 'pharmacist', 'consumer'];
const COUNTRIES = ['XA', 'XB', 'XC', 'XD'];
const DAY_MS = 86_400_000;
const EPOCH = Date.UTC(2025, 0, 1);

function isoDate(dayNumber: number): string {
  return new Date(EPOCH + dayNumber * DAY_MS).toISOString().slice(0, 10);
}

function readFromDisk(file: string): string {
  return readFileSync(path.join(root, file), 'utf8');
}

/**
 * Parsed rows of both sample files, in the documented import order. Throws, so the
 * benchmark cannot start, if either file has a parse error. `readText` is replaced only
 * by the test that feeds malformed text.
 */
export function readSampleRows(readText: (file: string) => string = readFromDisk): {
  rows: Row[];
  perFile: number[];
} {
  const rows: Row[] = [];
  const perFile: number[] = [];
  for (const file of SAMPLE_FILES) {
    const parsed = Papa.parse<Row>(readText(file), { header: true, skipEmptyLines: true });
    if (parsed.errors.length > 0) {
      throw new Error(
        `Benchmark refused: ${file} has ${String(parsed.errors.length)} parse error(s).`,
      );
    }
    perFile.push(parsed.data.length);
    rows.push(...parsed.data);
  }
  return { rows, perFile };
}

function generatedRow(random: () => number, n: number): Row {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
  const drug = (pick(SYLLABLES_A) + pick(SYLLABLES_B) + pick(SYLLABLES_C)).replace(/^./, (c) =>
    c.toUpperCase(),
  );
  const event = pick(EVENTS);
  const start = Math.floor(random() * 600);
  const length = 3 + Math.floor(random() * 25);
  const onset = start + 1 + Math.floor(random() * 3);
  return {
    ...SYNTHETIC_ROW,
    case_reference: `BNC-${String(n).padStart(4, '0')}`,
    receipt_date: isoDate(start + length + 2),
    seriousness: random() < 0.2 ? 'serious' : 'non-serious',
    patient_age: String(1 + Math.floor(random() * 89)),
    patient_sex: random() < 0.5 ? 'female' : 'male',
    patient_weight_kg: String(40 + Math.floor(random() * 70)),
    reporter_qualification: pick(QUALIFICATIONS),
    reporter_country: pick(COUNTRIES),
    suspect_1_name: drug,
    suspect_1_dose: String(5 * (1 + Math.floor(random() * 20))),
    suspect_1_start_date: isoDate(start),
    suspect_1_stop_date: isoDate(start + length),
    event_1_term: event,
    event_1_onset_date: isoDate(onset),
    concomitant_1_name: '',
    lab_1_test: '',
    lab_1_result: '',
    lab_1_unit: '',
    lab_1_date: '',
    narrative: `Invented benchmark case ${String(n)}: ${event} reported after ${drug.toLowerCase()}.`,
  };
}

/** Raw rows of the benchmark set (before intake), deterministic for a given count. */
export function buildBenchmarkRows(count: number = BENCHMARK_RECORD_COUNT): Row[] {
  const random = mulberry32(BENCHMARK_SEED);
  const rows: Row[] = readSampleRows().rows.slice(0, count);
  let generated = 0;
  while (rows.length < count) {
    const n = rows.length + 1;
    const previous = rows[rows.length - 1] as Row;
    if (generated > 0 && generated % NEAR_COPY_INTERVAL === 0) {
      const days = Math.round((Date.parse(previous.receipt_date ?? '') - EPOCH) / DAY_MS);
      rows.push({
        ...previous,
        case_reference: `BNC-${String(n).padStart(4, '0')}`,
        receipt_date: isoDate(days + 1),
      });
    } else {
      rows.push(generatedRow(random, n));
    }
    generated += 1;
  }
  return rows;
}

/** The benchmark cases: stored cases built from buildBenchmarkRows, with sequential Record_IDs. */
export function buildBenchmarkCases(count: number = BENCHMARK_RECORD_COUNT): StoredCase[] {
  const ids = createSequentialIdGenerator(1);
  return buildBenchmarkRows(count).map((row, k) => {
    const c = storedCaseFromValues(row, k + 2);
    const recordId: RecordId = ids.next('rec');
    return { ...c, recordId };
  });
}
