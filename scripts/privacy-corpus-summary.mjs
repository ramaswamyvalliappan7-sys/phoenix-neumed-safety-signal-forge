// npm run test:privacy-corpus (task 2.2; design 2.1; INT-2.8, INT-10.4, INT-10.6).
//
// Runs the demonstration privacy screener on the invented corpus in
// tests/fixtures/privacy-corpus/ and prints, per group, the number of items, the
// expected outcomes, the number of items with the expected result, and the number
// of unexpected results. Exits with code 1 if any result is unexpected or the
// corpus fails its integrity checks. Prints identifiers and categories only, never
// item text.
//
// All numbers are measurements on this invented test corpus only. They are not a
// detection rate and do not show real-world privacy effectiveness, anonymity, or
// clinical validation.
//
// Node loads the TypeScript modules directly with its built-in type stripping.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  evaluateCorpus,
  formatCorpusSummary,
  loadCorpus,
} from '../tests/support/privacy-corpus.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { groups, problems } = loadCorpus(root);
const results = evaluateCorpus(groups);
console.log(formatCorpusSummary(results, problems));

const unexpected = results.reduce((count, result) => count + result.unexpected.length, 0);
process.exitCode = problems.length > 0 || unexpected > 0 ? 1 : 0;
