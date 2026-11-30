// Screening benchmark (task 14.3; design 5.10, "Performance targets"; ADS-2.6, ADS-17.9).
//
// Run with `npm run bench:screening` (Vitest benchmark mode in Node.js). It is not part of
// `npm test`. It prints measurements only. They are measurements on this machine at this
// time, not guarantees, and they say nothing about clinical validity, sensitivity,
// specificity, or regulatory qualification.
//
// Two measurements, both on the real pure screening code (no simplified algorithm):
// 1. scorePairFast throughput: every pair of the records, enumerated by enumeratePairs and
//    scored by scorePairFast with the bundled default configuration.
// 2. Full-run time: screeningMessages (the generator the screening worker posts from) over
//    the same records: comparable-record conversion, enumeration, scorePairFast, listing,
//    detail for kept pairs, and the done message. This is the run without a Web Worker, IndexedDB,
//    or the main-thread commit, so it excludes message cloning and storage.
// Each measured function throws unless exactly N x (N - 1) / 2 pairs were evaluated, so an
// incomplete run cannot produce a timing. The data are never stored: nothing here opens
// IndexedDB or touches the user's stored cases.
import { test } from 'vitest';
import { BUNDLED_SCREENING_CONFIG, validateConfig } from '../../src/core/config/index.ts';
import {
  decideCompactListing,
  enumeratePairs,
  expectedPairCount,
  screeningMessages,
  scorePairFast,
  toComparable,
  type ScreeningStartMessage,
} from '../../src/core/screening/index.ts';
import type { ConfigurationVersion, RecordId, ScreeningRunId } from '../../src/core/types.ts';
import { BENCHMARK_RECORD_COUNT, BENCHMARK_SEED, buildBenchmarkCases } from './dataset.ts';

const checked = validateConfig(BUNDLED_SCREENING_CONFIG);
if (!checked.ok) throw new Error('The bundled screening configuration is not valid.');
const config = checked.config;

const cases = buildBenchmarkCases(BENCHMARK_RECORD_COUNT);
const ids: RecordId[] = cases.map((c) => c.recordId);
const scope = { kind: 'full' as const, ids };
const EXPECTED = expectedPairCount(scope);
if (EXPECTED !== (BENCHMARK_RECORD_COUNT * (BENCHMARK_RECORD_COUNT - 1)) / 2) {
  throw new Error('The expected pair count does not equal N x (N - 1) / 2.');
}
const comparable = cases.map((c) => toComparable(c, config));
const position = new Map<RecordId, number>(ids.map((id, i) => [id, i]));
const start: ScreeningStartMessage = {
  kind: 'start',
  runId: 'run_00000000-0000-4000-8000-000000000001' as ScreeningRunId,
  scope,
  records: cases,
  config,
  configurationVersion: 'cfg_0000000000000000' as ConfigurationVersion, // placeholder, not a real version
  decisionPairKeys: [],
};

const seen = { fastPairs: 0, fastListed: 0, runPairs: 0, runKept: 0 };

function scoreAllPairs(): void {
  let evaluated = 0;
  let listed = 0;
  for (const [a, b] of enumeratePairs(scope)) {
    const result = scorePairFast(
      comparable,
      position.get(a) as number,
      position.get(b) as number,
      config,
    );
    if (decideCompactListing(result, config).listed) listed += 1;
    evaluated += 1;
  }
  if (evaluated !== EXPECTED) {
    throw new Error(
      `Benchmark failure: ${String(evaluated)} pairs evaluated, ${String(EXPECTED)} expected.`,
    );
  }
  seen.fastPairs = evaluated;
  seen.fastListed = listed;
}

function fullRun(): void {
  let last: { evaluated: number; kept: number } | undefined;
  for (const message of screeningMessages(start)) {
    if (message.kind === 'stopped') {
      throw new Error(`Benchmark failure: the run stopped (${message.reason}).`);
    }
    if (message.kind === 'done') last = { evaluated: message.evaluated, kept: message.keptCount };
  }
  if (last === undefined || last.evaluated !== EXPECTED) {
    throw new Error(
      `Benchmark failure: the run did not evaluate exactly ${String(EXPECTED)} pairs.`,
    );
  }
  seen.runPairs = last.evaluated;
  seen.runKept = last.kept;
}

// Printed once, before the table. The environment line is read from the running process.
console.log(
  [
    '',
    'SCREENING BENCHMARK: measurements on synthetic data, not guarantees.',
    `Records: ${String(cases.length)} (seed ${String(BENCHMARK_SEED)}); expected pairs: ${String(EXPECTED)}.`,
    `Runtime: Node ${process.version}, ${process.platform} ${process.arch}, vitest bench (Node environment).`,
    'Benchmark time units: ms per iteration (mean); hz = iterations per second.',
    '',
  ].join('\n'),
);

const OPTIONS = { iterations: 5, warmupIterations: 1, time: 0, warmupTime: 0 } as const;

test(
  'screening (500 synthetic records, 124,750 pairs)',
  { timeout: 1_800_000 },
  async ({ bench }) => {
    const fast = await bench(
      'scorePairFast over all pairs (one iteration = every pair)',
      scoreAllPairs,
    ).run(OPTIONS);
    const run = await bench(
      'full run: screeningMessages end to end (no worker, no storage)',
      fullRun,
    ).run(OPTIONS);
    const ms = (r: typeof fast): number => r.latency.mean;
    console.log(
      [
        '',
        `scorePairFast: mean ${ms(fast).toFixed(1)} ms per ${String(EXPECTED)} pairs = ` +
          `${Math.round(EXPECTED / (ms(fast) / 1000)).toLocaleString('en-US')} pairs per second ` +
          `(${String(fast.latency.samplesCount)} measured iterations).`,
        `Full run: mean ${ms(run).toFixed(1)} ms per run of ${String(EXPECTED)} pairs ` +
          `(${String(run.latency.samplesCount)} measured iterations).`,
        `Completeness: scorePairFast loop evaluated ${String(seen.fastPairs)} of ${String(EXPECTED)} pairs (${String(seen.fastListed)} listed); ` +
          `full run evaluated ${String(seen.runPairs)} of ${String(EXPECTED)} pairs and kept ${String(seen.runKept)} (stored-pair limit 5000).`,
        'These are measurements on this machine at this time, not guarantees.',
        '',
      ].join('\n'),
    );
  },
);
