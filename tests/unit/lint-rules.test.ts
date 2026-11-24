// @vitest-environment node
// Proves that the ESLint safeguards reject the intentionally unsafe fixtures in
// tests/fixtures/lint. The fixtures are ignored by `npm run lint` and excluded from
// TypeScript checks, so they are linted here under virtual paths inside src/.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint, type Linter } from 'eslint';
import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const eslint = new ESLint({ cwd: root });
const TIMEOUT_MS = 60_000;

async function lintFixtureAs(fixture: string, virtualPath: string): Promise<Linter.LintMessage[]> {
  const code = readFileSync(path.join(root, 'tests/fixtures/lint', fixture), 'utf8');
  const [result] = await eslint.lintText(code, { filePath: path.join(root, virtualPath) });
  if (!result) throw new Error(`ESLint returned no result for ${fixture}`);
  // A parse failure is reported as a fatal message; require that none occurred,
  // so every error counted below comes from a rule that actually ran.
  expect(result.messages.filter((m) => m.fatal)).toEqual([]);
  return result.messages;
}

function errorLines(messages: Linter.LintMessage[], ruleId: string): number[] {
  return messages.filter((m) => m.ruleId === ruleId && m.severity === 2).map((m) => m.line);
}

describe('lint safeguards', () => {
  it(
    'ignores the unsafe fixtures during normal `npm run lint`',
    async () => {
      for (const fixture of ['dangerous-html.tsx', 'core-forbidden.ts', 'core-allowed.ts']) {
        expect(await eslint.isPathIgnored(path.join(root, 'tests/fixtures/lint', fixture))).toBe(
          true,
        );
      }
    },
    TIMEOUT_MS,
  );

  it(
    'reports dangerouslySetInnerHTML (JSX and createElement) and innerHTML assignment as errors',
    async () => {
      const messages = await lintFixtureAs('dangerous-html.tsx', 'src/ui/LintFixture.tsx');
      expect(errorLines(messages, 'no-restricted-syntax')).toEqual([5, 9, 13]);
    },
    TIMEOUT_MS,
  );

  it(
    'reports forbidden imports, browser globals, clock, and randomness in src/core as errors',
    async () => {
      const messages = await lintFixtureAs('core-forbidden.ts', 'src/core/lint-fixture.ts');
      expect(errorLines(messages, 'no-restricted-imports')).toEqual([3, 4, 5, 6, 7, 8]);
      expect(errorLines(messages, 'no-restricted-globals')).toEqual([11]);
      expect(errorLines(messages, 'no-restricted-properties')).toEqual([12, 14]);
      expect(errorLines(messages, 'no-restricted-syntax')).toEqual([13]);
    },
    TIMEOUT_MS,
  );

  it(
    'applies the core import boundary only to src/core',
    async () => {
      const messages = await lintFixtureAs('core-forbidden.ts', 'src/services/lint-fixture.ts');
      expect(errorLines(messages, 'no-restricted-imports')).toEqual([]);
      expect(errorLines(messages, 'no-restricted-globals')).toEqual([]);
      expect(errorLines(messages, 'no-restricted-properties')).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    'accepts a pure core module that imports zod and a sibling core file',
    async () => {
      const messages = await lintFixtureAs('core-allowed.ts', 'src/core/lint-fixture.ts');
      expect(messages.filter((m) => m.severity === 2)).toEqual([]);
    },
    TIMEOUT_MS,
  );
});
