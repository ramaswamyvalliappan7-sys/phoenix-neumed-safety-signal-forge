import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router';
import { browserWriterLockManager, createWriterCoordinator } from './coordination/index.ts';
import { createBatchReader } from './services/batch-reader.ts';
import { createBrowserServices, type BrowserServices } from './services/browser-import-service.ts';
import { createCandidateReader } from './services/candidate-reader.ts';
import { createCaseReader } from './services/case-reader.ts';
import { createCommentReader } from './services/comment-reader.ts';
import { createComparisonReader } from './services/comparison-reader.ts';
import { createDecisionHistoryReader } from './services/decision-history-reader.ts';
import { createSettingsReader } from './services/settings-reader.ts';
import { createValidationRunReader } from './services/validation-run-reader.ts';
import {
  createBrowserClock,
  createBrowserHasher,
  createBrowserIdGenerator,
  createBrowserScreeningWorker,
} from './services/platform/index.ts';
import { openPnssfDatabase, type PnssfDatabase } from './storage/index.ts';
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

// One Local_Store connection per tab, opened on first use (an import or a case read, never
// while a page is only rendered). A failed open is not kept, so a later use can try again.
let localStore: Promise<PnssfDatabase> | null = null;
function openLocalStore(): Promise<PnssfDatabase> {
  if (localStore === null) {
    localStore = openPnssfDatabase();
    localStore.catch(() => {
      localStore = null;
    });
  }
  return localStore;
}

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
      openDatabase: openLocalStore,
    });
  } catch {
    return null;
  }
}
const services = createServicesForTab();
// Read-only access to stored cases for the Case list and Case detail (task 11.3). It never
// writes and needs no writer access, so it is also available in a Read_Only_Tab.
const caseReader = createCaseReader({ openDatabase: openLocalStore });
// Read-only access to stored screening results for the Duplicate candidates list (task 11.4),
// also available in a Read_Only_Tab. Starting a full run goes through the ScreeningService.
const candidateReader = createCandidateReader({
  openDatabase: openLocalStore,
  hasher: createBrowserHasher(),
});

// Read-only access to one stored Candidate_Pair and its Decision_History for the
// Comparison_View (task 11.5), also available in a Read_Only_Tab. Saving a disposition goes
// through the accepted ReviewService, which uses this tab's one runWrite and writer role.
const comparisonReader = createComparisonReader({ openDatabase: openLocalStore });
// Read-only access to every stored Decision_Entry for the Decision history page (task 11.6),
// also available in a Read_Only_Tab. It never writes.
const decisionHistoryReader = createDecisionHistoryReader({ openDatabase: openLocalStore });
// Read-only access to stored Import_Batches and ValidationRuns for the Batches and Validation
// pages (task 13.2), also available in a Read_Only_Tab. Running validation goes through the
// ValidationService, which uses this tab's one runWrite and writer role.
const batchReader = createBatchReader({ openDatabase: openLocalStore });
const validationRunReader = createValidationRunReader({ openDatabase: openLocalStore });
// Read-only access to stored Reviewer_Comments for the Case detail view (task 13.3), also
// available in a Read_Only_Tab. Saving a comment goes through the CommentService, which uses
// this tab's one runWrite and writer role.
const commentReader = createCommentReader({ openDatabase: openLocalStore });

// Read-only access to the configuration for the Settings page (task 13.4), also available in a
// Read_Only_Tab. It never writes.
const settingsReader = createSettingsReader({
  openDatabase: openLocalStore,
  hasher: createBrowserHasher(),
});
createRoot(rootElement).render(
  <StrictMode>
    <HashRouter>
      <App
        writer={writer}
        importService={services?.importService ?? null}
        screenAfterImport={services?.screenAfterImport ?? null}
        caseReader={caseReader}
        candidateReader={candidateReader}
        startFullScreeningRun={services?.startFullScreeningRun ?? null}
        startScreeningRun={services?.startScreeningRun ?? null}
        isScreeningRunning={services?.isScreeningRunning ?? null}
        comparisonReader={comparisonReader}
        submitDisposition={services?.submitDisposition ?? null}
        decisionHistoryReader={decisionHistoryReader}
        batchReader={batchReader}
        validationRunReader={validationRunReader}
        validateAllCases={services?.validateAllCases ?? null}
        commentReader={commentReader}
        submitComment={services?.submitComment ?? null}
        settingsReader={settingsReader}
      />
    </HashRouter>
  </StrictMode>,
);
