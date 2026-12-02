import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { CONTENT_SECURITY_POLICY, PWA_MANIFEST, PWA_WORKBOX } from './pwa.config.ts';

// The version in package.json is the only place the application version is written (task 21.1).
const { version } = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf-8'),
) as {
  version: string;
};
// Relative base path so the built files work on any free static host sub-path
// (hash routing means no server rewrites are needed).

export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(version) },
  plugins: [
    react(),
    tailwindcss(),
    // Task 25.2: the Content-Security-Policy meta tag is added to the built page only, so the
    // development server (which needs an inline refresh script) keeps working.
    {
      name: 'pnssf-csp-meta',
      apply: 'build',
      transformIndexHtml: () => [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: CONTENT_SECURITY_POLICY },
          injectTo: 'head-prepend',
        },
      ],
    },
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      manifest: PWA_MANIFEST,
      workbox: PWA_WORKBOX,
      includeAssets: ['icons/*.png', 'samples/*'],
    }),
  ],
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.{ts,tsx}'],
    setupFiles: ['tests/setup.ts'],
  },
});
