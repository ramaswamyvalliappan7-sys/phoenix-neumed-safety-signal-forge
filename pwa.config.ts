import type { ManifestOptions, VitePWAOptions } from 'vite-plugin-pwa';
// Progressive Web App configuration (task 25.1; ADS-15.1, ADS-15.2, ADS-15.4, ADS-15.5).
// Colours repeat the design tokens in src/ui/styles.css (primary and surface).
export const PWA_MANIFEST: Partial<ManifestOptions> = {
  name: 'Phoenix Neumed Safety Signal Forge (demonstration)',
  short_name: 'PNSSF Demo',
  description:
    'Pharmacovigilance demonstration prototype that uses synthetic data only. Works offline.',
  start_url: './',
  scope: './',
  display: 'standalone',
  theme_color: '#1b6b3a',
  background_color: '#f8fafc',
  icons: [
    { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    {
      src: 'icons/icon-maskable-192.png',
      sizes: '192x192',
      type: 'image/png',
      purpose: 'maskable',
    },
    {
      src: 'icons/icon-maskable-512.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'maskable',
    },
  ],
};
// Only built application files are precached (the Asset_Cache). Case data, Decision_History and
// every other Local_Store record live in IndexedDB, which the Service_Worker never touches.
// No runtime caching is configured, so no other request is ever cached (ADS-15.5).
export const PWA_WORKBOX: NonNullable<VitePWAOptions['workbox']> = {
  globPatterns: ['**/*.{html,js,css,woff,woff2,png,svg,ico,csv,md,json,webmanifest}'],
  // The 1.4 MB owner-supplied source artwork is not needed offline; the derived logo is.
  globIgnores: ['**/branding/*-source.png'],
  navigateFallback: 'index.html',
  runtimeCaching: [],
  cleanupOutdatedCaches: true,
  clientsClaim: false,
  skipWaiting: false,
};
/** Content-Security-Policy meta content: application files and workers only; no other origin. */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');
