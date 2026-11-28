// Self-hosted Inter (design 12.2; task 11.1). The application stylesheet imports only the
// approved local subsets and weights, every font file they name is a local WOFF2 file inside
// the installed package, and nothing refers to another site.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (relative: string) => readFileSync(path.join(root, relative), 'utf8');
const packageDir = 'node_modules/@fontsource/inter';

const APPROVED = [
  'latin-400',
  'latin-500',
  'latin-600',
  'latin-ext-400',
  'latin-ext-500',
  'latin-ext-600',
] as const;

function fontImports(css: string): string[] {
  return [...css.matchAll(/@import\s+'([^']+)';/g)]
    .map((m) => m[1] ?? '')
    .filter((spec) => spec.includes('font'));
}

describe('self-hosted Inter font', () => {
  it('pins exactly @fontsource/inter 5.3.0 with its OFL-1.1 licence', () => {
    const manifest = JSON.parse(read('package.json')) as {
      dependencies: Record<string, string>;
    };
    expect(manifest.dependencies['@fontsource/inter']).toBe('5.3.0');
    const installed = JSON.parse(read(`${packageDir}/package.json`)) as {
      version: string;
      license: string;
    };
    expect(installed.version).toBe('5.3.0');
    expect(installed.license).toBe('OFL-1.1');
    expect(read(`${packageDir}/LICENSE`)).toContain('SIL OPEN FONT LICENSE Version 1.1');
    const lock = JSON.parse(read('package-lock.json')) as {
      packages: Record<string, { version?: string; integrity?: string; license?: string }>;
    };
    const entry = lock.packages['node_modules/@fontsource/inter'];
    expect(entry?.version).toBe('5.3.0');
    expect(entry?.license).toBe('OFL-1.1');
    expect(entry?.integrity).toBe(
      'sha512-RofMylZmjlJEfELXeNHFWBRcSs75rGU/6bV2S2jfnvv/3rPXPGe0LgUJTklcHZ9lM4OZmAVFhcJPnACfb91A3g==',
    );
  });

  it('the stylesheet imports only the six approved subsets and weights', () => {
    const css = read('src/ui/styles.css');
    expect(fontImports(css)).toEqual(APPROVED.map((name) => `@fontsource/inter/${name}.css`));
    expect(css).not.toMatch(/https?:\/\/|\/\/fonts\.|googleapis|gstatic|cdn/i);
    expect(css).toMatch(/--font-sans:\s*Inter, ui-sans-serif, system-ui,[^;]*sans-serif;/);
  });

  it.each(APPROVED)('%s names only local WOFF2 and WOFF files that exist', (name) => {
    const css = read(`${packageDir}/${name}.css`);
    expect(css).toContain("font-family: 'Inter';");
    expect(css).toContain(`font-weight: ${name.slice(-3)};`);
    expect(css).not.toMatch(/https?:\/\//);
    const urls = [...css.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1] ?? '');
    expect(urls.some((url) => url.endsWith('.woff2'))).toBe(true);
    for (const url of urls) {
      expect(url).toMatch(/^\.\/files\/inter-[a-z-]+-\d{3}-normal\.woff2?$/);
      expect(existsSync(path.join(root, packageDir, url))).toBe(true);
    }
  });
});
