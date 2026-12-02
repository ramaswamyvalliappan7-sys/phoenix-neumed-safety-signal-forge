import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router';
import {
  browserWriterLockManager,
  createStoreChannel,
  createStoreSync,
  createWriterCoordinator,
  createWriteGate,
  type StoreSync,
} from './coordination/index.ts';
import { createBatchReader } from './services/batch-reader.ts';
import { createInterruptedOperationsReader } from './services/interrupted-operations.ts';
import { createLocalStoreConnection } from './services/local-store-connection.ts';
import type { ScreeningStatusEvent } from './services/screening-service.ts';
import { createBrowserServices, type BrowserServices } from './services/browser-import-service.ts';
import { createCandidateReader } from './services/candidate-reader.ts';
import { createCaseReader } from './services/case-reader.ts';
import { createCommentReader } from './services/comment-reader.ts';
import { createComparisonReader } from './services/comparison-reader.ts';
import { createDecisionHistoryReader } from './services/decision-history-reader.ts';
import { APP_VERSION } from './app-version.ts';
import { createBackupService } from './services/backup-service.ts';
import { createExportService } from './services/export-service.ts';
import { createSettingsReader } from './services/settings-reader.ts';
import { createValidationRunReader } from './services/validation-run-reader.ts';
import {
  createBrowserClock,
  createBrowserDownload,
  createBrowserHasher,
  createBrowserIdGenerator,
  createBrowserScreeningWorker,
} from './services/platform/index.ts';
import { detectCapabilities } from './services/platform/capabilities.ts';
import { createPersistenceMonitor } from './services/platform/storage-persistence.ts';
import { createWriteCrypto } from './services/platform/write-crypto.ts';
import type { Hasher } from './core/types.ts';
import {
  createAcknowledgeInterruptedOperation,
  getMetaRecord,
  type PnssfDatabase,
} from './storage/index.ts';
import { registerSW } from 'virtual:pwa-register';
import { createUpdatePrompt } from './services/platform/pwa-update.ts';
import { App } from './ui/App.tsx';
import { copy } from './ui/copy.ts';
import { createDataRefresh } from './ui/data-refresh.ts';
import { createInterruptedOperationsStore } from './ui/interrupted-operations.ts';
import './ui/styles.css';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element "#root" was not found in index.html.');
}

// Start-up capability detection (task 18.4). It only reads the environment and never throws.
// The restrictions it reports are enforced below: no Web Locks or IndexedDB leaves every tab
// read-only (WriterCoordinator), no Web Crypto or randomUUID leaves no write service
// (createServicesForTab), and no BroadcastChannel means revision polling (StoreSync).
const capabilities = detectCapabilities();
// The persistent-storage request is made once, after the first confirmed commit (onCommitted).
const persistence = createPersistenceMonitor();
// Start-up: reads persisted() only (never persist()) so a non-persistent browser store is shown
// before any write.
persistence.observe();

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
//
// Task 18.1: the tab also joins the BroadcastChannel `pnssf-store` (null without
// BroadcastChannel, then the tab polls), queues for the lock when another tab is the writer,
// and accepts a handover only after reloadData() has read the stored data.
const channel = createStoreChannel();
const dataRefresh = createDataRefresh();
// Declared before use below; assigned once the Local_Store opener exists.
let storeSync: StoreSync | null = null;
const writer = createWriterCoordinator({
  locks: browserWriterLockManager(),
  indexedDbAvailable: indexedDbPresent(),
  channel,
  // Reads the real Store_Revision (this fails when the Local_Store cannot be read, which keeps
  // the tab read-only), then reloads every view. Writes stay refused until this succeeds.
  reloadData: async () => {
    if (storeSync === null) throw new Error('The stored data cannot be read.');
    await storeSync.reload();
    dataRefresh.apply();
  },
});
void writer.start();
// Write gate (task 18.2): a newer database version opened in another tab revokes this tab's
// write capability here. Every writer check (runWrite, status bar, write controls) reads the gate.
const writeGate = createWriteGate(writer);
// This tab's session identifier; its own operation markers are never shown as interrupted.
// Without crypto.randomUUID no write service exists, so the placeholder is never used to write.
function createTabSession(): string {
  try {
    return createBrowserIdGenerator().next('tab');
  } catch {
    return 'tab_unavailable';
  }
}
const tabSession = createTabSession();
// Readers only hash to compare versions. Without Web Crypto the hash fails when used, which the
// readers report as unreadable, instead of stopping the whole application at start-up.
function createReaderHasher(): Hasher {
  try {
    return createBrowserHasher();
  } catch {
    return {
      sha256Hex: () => Promise.reject(new Error('Web Crypto SHA-256 is not available.')),
    };
  }
}

// One Local_Store connection per tab, opened on first use (an import or a case read, never
// while a page is only rendered). A failed open is not kept, so a later use can try again. A
// newer database version revokes writes through the write gate (task 18.2).
const localStoreConnection = createLocalStoreConnection({ gate: writeGate });
function openLocalStore(): Promise<PnssfDatabase> {
  return localStoreConnection.open();
}

// The real Store_Revision, read from IndexedDB. A channel message is only a hint to read it.
async function readStoreRevision(): Promise<number> {
  const record = await getMetaRecord(await openLocalStore(), 'storeRevision');
  if (record === undefined) throw new Error('The stored revision is missing.');
  return record.value;
}
storeSync = createStoreSync({
  channel,
  readRevision: readStoreRevision,
  isWriter: () => writeGate.role() === 'writer',
  onChanged: () => dataRefresh.markChanged(),
  focusTarget: typeof window === 'undefined' ? null : window,
});
const sync = storeSync;
sync.start();
// Screening progress from another tab is shown as one line of text (counts only).
const stopScreeningText =
  channel === null
    ? (): void => undefined
    : channel.onScreeningProgress((state, evaluated, expected) => {
        if (writer.role() === 'writer') return;
        dataRefresh.setScreening(
          state === 'running'
            ? copy.screeningElsewhere
                .replace('{evaluated}', String(evaluated))
                .replace('{expected}', String(expected))
            : null,
        );
      });
// Tells the other tabs about this tab's screening run: whole numbers only, at most twice a
// second while it runs.
let lastProgressPost = 0;
function shareScreeningStatus(event: ScreeningStatusEvent): void {
  if (channel === null) return;
  if (event.kind === 'started') {
    channel.postScreeningProgress('running', 0, event.expected);
  } else if (event.kind === 'progress') {
    const now = Date.now();
    if (now - lastProgressPost < 500) return;
    lastProgressPost = now;
    channel.postScreeningProgress('running', event.evaluated, event.expected);
  } else {
    channel.postScreeningProgress('ended', 0, 0);
  }
}
// Releases the channel, timers, and listeners when the page is really closed (not when it only
// enters the back/forward cache).
window.addEventListener('pagehide', (event) => {
  if (event.persisted) return;
  stopScreeningText();
  sync.dispose();
});
// The ImportService and ScreeningService of this tab (task 11.2). They use the same
// coordinator, so runWrite refuses every write unless this tab is the confirmed Writer_Tab.
// The Local_Store is opened on the first import; the screening Web Worker is started only
// for the automatic run after an import that stored cases (design 5.11). Without Web Crypto
// (no secure context) import is unavailable.
function createServicesForTab(): BrowserServices | null {
  // No write service without Web Crypto and crypto.randomUUID (task 18.4).
  const writeCrypto = createWriteCrypto();
  if (writeCrypto === null) return null;
  try {
    return createBrowserServices({
      writer: writeGate,
      tabSession,
      clock: createBrowserClock(),
      ids: writeCrypto.ids,
      hasher: writeCrypto.hasher,
      startWorker: createBrowserScreeningWorker,
      openDatabase: openLocalStore,
      onCommitted: (revision, kind) => {
        // Runs only after a confirmed commit, so stale, refused, failed, cancelled, and
        // aborted writes never reach it. Never throws and writes nothing to IndexedDB.
        persistence.noteCommitted();
        sync.noteCommitted(revision);
        writer.notifyCommitted(revision, kind);
      },
      onScreeningStatus: shareScreeningStatus,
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
  hasher: createReaderHasher(),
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
  hasher: createReaderHasher(),
});
// CSV exports (task 20.1). The service only reads the Local_Store, in one read-only transaction, so it
// needs no writer access and is also available in a Read_Only_Tab and offline. The file is delivered
// as a browser download of an in-memory Blob; nothing is uploaded.
const exportService = createExportService({
  openDatabase: openLocalStore,
  clock: createBrowserClock(),
  hasher: createReaderHasher(),
  download: createBrowserDownload(),
});
// Local backup (task 21.1). Like the CSV exports, it only reads the Local_Store in one read-only
// transaction, so it needs no writer access and is also available in a Read_Only_Tab and offline.
const backupService = createBackupService({
  openDatabase: openLocalStore,
  clock: createBrowserClock(),
  hasher: createReaderHasher(),
  download: createBrowserDownload(),
  appVersion: APP_VERSION,
});
// Notices of operations that were not saved (task 18.2). Read only while this tab is the
// confirmed Writer_Tab; acknowledging changes only the operation marker.
const interruptedOperations = createInterruptedOperationsStore({
  writer: writeGate,
  read: createInterruptedOperationsReader({
    openDatabase: openLocalStore,
    ownTabSession: tabSession,
  }),
  acknowledge: createAcknowledgeInterruptedOperation({
    openDatabase: openLocalStore,
    writer: writeGate,
  }),
});
// Service_Worker in prompt mode (task 25.2): a new version is only offered, never activated
// without the user's confirmation. Registered in the built application only.
const updatePrompt =
  import.meta.env.PROD && 'serviceWorker' in navigator ? createUpdatePrompt(registerSW) : null;
createRoot(rootElement).render(
  <StrictMode>
    <HashRouter>
      <App
        writer={writeGate}
        updatePrompt={updatePrompt}
        handover={writeGate}
        interruptedOperations={interruptedOperations}
        dataRefresh={dataRefresh}
        broadcastChannelAvailable={channel !== null}
        capabilities={capabilities}
        persistence={persistence}
        importService={services?.importService ?? null}
        screenAfterImport={services?.screenAfterImport ?? null}
        caseReader={caseReader}
        candidateReader={candidateReader}
        startFullScreeningRun={services?.startFullScreeningRun ?? null}
        startScreeningRun={services?.startScreeningRun ?? null}
        isScreeningRunning={services?.isScreeningRunning ?? null}
        comparisonReader={comparisonReader}
        submitDisposition={services?.submitDisposition ?? null}
        restoreService={services?.restore ?? null}
        decisionHistoryReader={decisionHistoryReader}
        batchReader={batchReader}
        validationRunReader={validationRunReader}
        validateAllCases={services?.validateAllCases ?? null}
        commentReader={commentReader}
        submitComment={services?.submitComment ?? null}
        settingsReader={settingsReader}
        exporter={exportService}
        backupService={backupService}
      />
    </HashRouter>
  </StrictMode>,
);
