// @vitest-environment node
// Task 8.2 source checks for runWrite (design 8.2). They complement the fake-indexeddb
// integration tests in tests/integration/run-write.test.ts:
// - the only code in src/ that opens an IndexedDB transaction is run-write.ts, so no data
//   store can be written outside runWrite's controlled T1/T2/T3 path;
// - the T2 function contains no clock, hashing, timer, network, worker, or other
//   non-IndexedDB asynchronous work.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
function tsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return tsFiles(full);
    return /\.tsx?$/.test(name) ? [full] : [];
  });
}
const runWriteSource = readFileSync(path.join(root, 'src/storage/run-write.ts'), 'utf8');
function functionBody(source: string, start: string, next: string): string {
  const from = source.indexOf(start);
  const to = source.indexOf(next, from + start.length);
  if (from < 0 || to < 0) throw new Error(`function ${start} not found`);
  return source.slice(from, to);
}
describe('runWrite source (task 8.2)', () => {
  it('opens IndexedDB transactions in exactly one place in src/: run-write.ts', () => {
    const openers = tsFiles(path.join(root, 'src'))
      .map(
        (file) =>
          [path.relative(root, file).replaceAll('\\', '/'), readFileSync(file, 'utf8')] as const,
      )
      .map(([file, text]) => [file, (text.match(/\.transaction\(/g) ?? []).length] as const)
      .filter(([, n]) => n > 0);
    expect(openers).toEqual([['src/storage/run-write.ts', 1]]);
  });
  it('T2 contains no clock, hashing, timer, network, worker, or extra microtask work', () => {
    const t2 = functionBody(runWriteSource, 'async function runT2(', 'async function runT3(');
    expect(t2).toContain("openReadWrite(db, stores, 'strict')");
    expect(t2).not.toMatch(
      /nowUtc|clock|sha256|hasher|crypto|setTimeout|setInterval|queueMicrotask|Promise\.resolve|fetch\(|postMessage|Worker|requestAnimationFrame|onCommitted/,
    );
  });
  it('requests the strict durability hint for T2 only', () => {
    expect(runWriteSource.match(/'strict'/g)).toHaveLength(2); // the type and the T2 call
    expect(runWriteSource).toContain("openReadWrite(db, ['meta', 'operations'], 'default')");
    expect(runWriteSource).toContain("openReadWrite(deps.db, ['operations'], 'default')");
  });
  it('writes no reserved store and deletes nothing', () => {
    expect(runWriteSource).not.toMatch(/objectStore\('(aiSuggestions|humanDecisions)'\)/);
    expect(runWriteSource).not.toMatch(/\.delete\(|\.clear\(|openCursor/);
  });
});
