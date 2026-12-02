// Task 25.1: manifest fields, install icons, precache coverage, and the Asset_Cache rule.
// The build-output checks run only when a build exists (dist/), which the final gate creates.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CONTENT_SECURITY_POLICY, PWA_MANIFEST, PWA_WORKBOX } from '../../pwa.config.ts';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dist = path.join(root, 'dist');
const built = existsSync(path.join(dist, 'sw.js'));
function pngSize(file: string): { width: number; height: number } {
  const bytes = readFileSync(file);
  expect(bytes.subarray(1, 4).toString('ascii')).toBe('PNG');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}
describe('PWA manifest and install assets (task 25.1)', () => {
  it('has the required names, relative start_url and scope, and standalone display', () => {
    expect(PWA_MANIFEST).toMatchObject({
      name: 'Phoenix Neumed Safety Signal Forge (demonstration)',
      short_name: 'PNSSF Demo',
      start_url: './',
      scope: './',
      display: 'standalone',
      theme_color: '#0f5e63',
    });
  });
  it('uses the primary design token for the theme colour', () => {
    const css = readFileSync(path.join(root, 'src/ui/styles.css'), 'utf-8');
    expect(css).toContain(`--color-primary: ${PWA_MANIFEST.theme_color}`);
    expect(css).toContain(`--color-surface: ${PWA_MANIFEST.background_color}`);
  });
  it('lists real 192 and 512 pixel PNG icons, each with an "any" and a "maskable" version', () => {
    const icons = PWA_MANIFEST.icons ?? [];
    for (const purpose of ['any', 'maskable']) {
      for (const size of [192, 512]) {
        const icon = icons.find((i) => i.purpose === purpose && i.sizes === `${size}x${size}`);
        expect(icon, `${purpose} ${size}`).toBeDefined();
        expect(icon?.type).toBe('image/png');
        expect(pngSize(path.join(root, 'public', icon?.src ?? 'missing'))).toEqual({
          width: size,
          height: size,
        });
      }
    }
  });
  it('configures no runtime caching, a cached index.html fallback, and no forced activation', () => {
    expect(PWA_WORKBOX.runtimeCaching).toEqual([]);
    expect(PWA_WORKBOX.navigateFallback).toBe('index.html');
    expect(PWA_WORKBOX.skipWaiting).toBe(false);
    expect(PWA_WORKBOX.clientsClaim).toBe(false);
  });
  it('restricts connect-src to self in the Content-Security-Policy', () => {
    const connect = CONTENT_SECURITY_POLICY.split('; ').find((d) => d.startsWith('connect-src'));
    expect(connect).toBe("connect-src 'self'");
    expect(CONTENT_SECURITY_POLICY).not.toMatch(/https?:|\*/);
  });
});
describe.skipIf(!built)('PWA build output', () => {
  const sw = built ? readFileSync(path.join(dist, 'sw.js'), 'utf-8') : '';
  const urls = [...sw.matchAll(/url:\s*"([^"]+)"/g)].map((m) => m[1] ?? '');
  it('precaches index.html, the screening worker, scripts, styles, fonts, icons and samples', () => {
    const has = (re: RegExp) => urls.some((u) => re.test(u));
    expect(urls).toContain('index.html');
    expect(has(/screening\.worker.*\.js$/)).toBe(true);
    expect(has(/^assets\/index-.*\.js$/)).toBe(true);
    expect(has(/\.css$/)).toBe(true);
    expect(has(/inter.*\.woff2$/)).toBe(true);
    for (const icon of ['icon-192', 'icon-512', 'icon-maskable-192', 'icon-maskable-512']) {
      expect(urls).toContain(`icons/${icon}.png`);
    }
    for (const sample of readdirSync(path.join(root, 'public/samples')).filter((n) =>
      /\.(csv|md)$/.test(n),
    )) {
      expect(urls).toContain(`samples/${sample}`);
    }
    expect(urls).toContain('manifest.webmanifest');
    expect(urls).toContain('branding/phoenix-neumed-logo.png');
    expect(urls).not.toContain('branding/phoenix-neumed-logo-source.png');
  });
  it('holds only application files: no case data, decisions or Local_Store content', () => {
    for (const url of urls) {
      expect(url).not.toMatch(/indexeddb|local[-_]?store|decision|backup|export|\.zip$/i);
      expect(url).not.toMatch(/^https?:/);
    }
    expect(sw).toContain('NavigationRoute');
    expect(sw).not.toMatch(/StaleWhileRevalidate|CacheFirst|NetworkFirst|NetworkOnly/);
  });
  it('writes the manifest and a Content-Security-Policy meta tag into the built page', () => {
    const manifest = JSON.parse(readFileSync(path.join(dist, 'manifest.webmanifest'), 'utf-8'));
    expect(manifest.short_name).toBe('PNSSF Demo');
    const html = readFileSync(path.join(dist, 'index.html'), 'utf-8').replaceAll('&#39;', "'");
    expect(html).toContain('http-equiv="Content-Security-Policy"');
    expect(html).toContain("connect-src 'self'");
    expect(html).toContain('rel="manifest"');
  });
});
