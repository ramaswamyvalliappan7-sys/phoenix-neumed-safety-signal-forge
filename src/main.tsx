import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router';
import { browserWriterLockManager, createWriterCoordinator } from './coordination/index.ts';
import { createBrowserServices, type BrowserServices } from './services/browser-import-service.ts';
import {
  createBrowserClock,
  createBrowserHasher,
  createBrowserIdGenerator,
  createBrowserScreeningWorker,
} from './services/platform/index.ts';
import { App } from './ui/App.tsx';
import './ui/styles.css';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element "#root" was not found in index.html.');
}

// IndexedDB presence only rules writing out; it never makes this tab a writer.
function indexedDbPresent(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

// One WriterCoordinator per tab (design 8.1; task 8.3). On start-up it requests the
// pnssf-writer lock once in "if available" mode; only a granted lock makes this tab the
// Writer_Tab. The status bar (task 11.1) only reads its state.
const writer = createWriterCoordinator({
  locks: browserWriterLockManager(),
  indexedDbAvailable: indexedDbPresent(),
});
void writer.start();

// The ImportService and ScreeningService of this tab (task 11.2). They use the same
// coordinator, so runWrite refuses every write unless this tab is the confirmed Writer_Tab.
// The Local_Store is opened on the first import; the screening Web Worker is started only
// for the automatic run after an import that stored cases (design 5.11). Without Web Crypto
// (no secure context) import is unavailable.
function createServicesForTab(): BrowserServices | null {
  try {
    return createBrowserServices({
      writer,
      clock: createBrowserClock(),
      ids: createBrowserIdGenerator(),
      hasher: createBrowserHasher(),
      startWorker: createBrowserScreeningWorker,
    });
  } catch {
    return null;
  }
}
const services = createServicesForTab();

createRoot(rootElement).render(
  <StrictMode>
    <HashRouter>
      <App
        writer={writer}
        importService={services?.importService ?? null}
        screenAfterImport={services?.screenAfterImport ?? null}
      />
    </HashRouter>
  </StrictMode>,
);
