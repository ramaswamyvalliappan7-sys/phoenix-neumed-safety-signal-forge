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
  it('opens IndexedDB transactions only in run-write.ts and the read-only export snapshot', () => {
    const openers = tsFiles(path.join(root, 'src'))
      .map(
        (file) =>
          [path.relative(root, file).replaceAll('\\', '/'), readFileSync(file, 'utf8')] as const,
      )
      .map(([file, text]) => [file, (text.match(/\.transaction\(/g) ?? []).length] as const)
      .filter(([, n]) => n > 0)
      // Sorted by normalized relative path, so the comparison does not depend on directory order.
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    // Exactly these two files may open a transaction (task 20.1 added the read-only snapshot).
    expect(openers).toEqual([
      ['src/services/export-snapshot.ts', 1],
      ['src/storage/run-write.ts', 1],
    ]);
  });
  // A source check only. The runtime proof that the snapshot transaction is read-only is
  // tests/integration/export-snapshot-readonly.test.ts.
  it('the export snapshot names only the readonly mode and no write or writer-lock code', () => {
    const source = readFileSync(path.join(root, 'src/services/export-snapshot.ts'), 'utf8');
    // Comments may explain what the code does not do, so only the code itself is checked.
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    expect(code).toContain("'readonly'");
    expect(code).not.toMatch(/readwrite|runWrite|createRunWrite|locks/);
    expect(code).not.toMatch(/\.(put|add|delete|clear)\(/);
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
