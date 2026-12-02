// @vitest-environment node
// Task 25.2: Core_Operations make no network request and no AI call (ADS-15.5, ADS-15.7, ADS-17.10).
import 'fake-indexeddb/auto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBrowserServices } from '../../src/services/browser-import-service.ts';
import { REQUIRED_HEADERS, SYNTHETIC_ROW, caseFileText } from '../support/case-file.ts';
import {
  createFixedStepClock,
  createRecordingHasher,
  createSequentialIdGenerator,
} from '../support/fakes.ts';
import { REFERENCE_DATE, WRITER, fakeFile } from '../support/import.ts';
import { createStubWorker } from '../support/screening.ts';
import { withFreshIndexedDb } from '../support/storage.ts';
const fresh = withFreshIndexedDb();
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const NETWORK_GLOBALS = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'] as const;
afterEach(() => {
  vi.unstubAllGlobals();
});
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}
describe('no network request and no AI call during Core_Operations', () => {
  it('import and automatic screening never touch a network API', async () => {
    const calls: string[] = [];
    for (const name of NETWORK_GLOBALS) {
      vi.stubGlobal(name, function blocked() {
        calls.push(name);
        throw new Error(`network use: ${name}`);
      });
    }
    const { importService, screenAfterImport } = createBrowserServices({
      writer: WRITER,
      clock: createFixedStepClock(),
      ids: createSequentialIdGenerator(),
      hasher: createRecordingHasher(),
      startWorker: createStubWorker().start,
      openDatabase: () => fresh.open(),
    });
    const outcome = await importService.importCaseFile({
      file: fakeFile('synthetic-cases.csv', caseFileText(REQUIRED_HEADERS, [SYNTHETIC_ROW])),
      referenceDate: REFERENCE_DATE,
    });
    expect(outcome.kind).toBe('committed');
    expect((await screenAfterImport(outcome)).kind).toBe('committed');
    expect(calls).toEqual([]);
  });
  it('the application source contains no network call and no AI client', () => {
    const forbidden =
      /\bfetch\s*\(|XMLHttpRequest|sendBeacon|new\s+WebSocket|new\s+EventSource|openai|anthropic|api\.[a-z-]+\.(com|ai)/i;
    for (const file of sourceFiles(path.join(root, 'src'))) {
      const text = readFileSync(file, 'utf-8');
      expect(forbidden.test(text), path.relative(root, file)).toBe(false);
    }
  });
});
