import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router';
import { browserWriterLockManager, createWriterCoordinator } from './coordination/index.ts';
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

createRoot(rootElement).render(
  <StrictMode>
    <HashRouter>
      <App writer={writer} />
    </HashRouter>
  </StrictMode>,
);
