import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Link, NavLink, Route, Routes, useLocation } from 'react-router';
import type {
  ScreenAfterImport,
  StartFullScreeningRun,
  SubmitComment,
  SubmitDisposition,
  ValidateAllCases,
} from '../services/browser-import-service.ts';
import type { BackupService } from '../services/backup-service.ts';
import type { RestoreService } from '../services/restore-service.ts';
import type { BatchReader } from '../services/batch-reader.ts';
import type { CandidateReader } from '../services/candidate-reader.ts';
import type { CaseReader } from '../services/case-reader.ts';
import type { CommentReader } from '../services/comment-reader.ts';
import type { ComparisonReader } from '../services/comparison-reader.ts';
import type { DecisionHistoryReader } from '../services/decision-history-reader.ts';
import type { ImportService } from '../services/import-service.ts';
import type { ExportService } from '../services/export-service.ts';
import type { SettingsReader } from '../services/settings-reader.ts';
import type { CapabilityReport } from '../services/platform/capabilities.ts';
import type { PersistenceMonitor } from '../services/platform/storage-persistence.ts';
import type { ValidationRunReader } from '../services/validation-run-reader.ts';
import { AnnouncerProvider, type Announcement } from './announcer.ts';
import { BatchesPage } from './BatchesPage.tsx';
import { CaseDetailPage, CaseListPage } from './CasesPage.tsx';
import { ComparisonPage } from './ComparisonPage.tsx';
import { CapabilityNotice, PersistenceWarning } from './CapabilityNotice.tsx';
import { Button, buttonClasses } from './components/Button.tsx';
import { NoticeBand } from './components/NoticeBand.tsx';
import { copy } from './copy.ts';
import { parseDataRefreshSnapshot, type DataRefresh } from './data-refresh.ts';
import { DecisionHistoryPage } from './DecisionHistoryPage.tsx';
import { DuplicateCandidatesPage } from './DuplicateCandidatesPage.tsx';
import { PageErrorBoundary } from './ErrorBoundary.tsx';
import { OfflineNotice, UpdateNotice } from './PwaNotices.tsx';
import type { UpdatePrompt } from '../services/platform/pwa-update.ts';
import { HandoverOffer, type HandoverSource } from './HandoverOffer.tsx';
import { ImportPage } from './ImportPage.tsx';
import { LocalDataPage } from './LocalDataPage.tsx';
import { InterruptedOperationsNotice, NewerVersionNotice } from './InterruptedOperationsNotice.tsx';
import type { InterruptedOperationsStore } from './interrupted-operations.ts';
import { NotFoundPage, OverviewPage } from './pages.tsx';
import { SettingsPage } from './SettingsPage.tsx';
import { StatusBar, type WriterStatusSource } from './StatusBar.tsx';
import { hasUnsavedWork } from './unsaved-work.ts';
import { ValidationPage } from './ValidationPage.tsx';

// Application shell (design 12.3, 12.6; INT-8.1 to INT-8.3, INT-9.5; ADS-20.5; task 11.1):
// the persistent synthetic-data banner, the status bar (polite live region), the primary
// navigation, the landmarks with the skip link, and an error boundary around the page
// content. The banner, status bar, and navigation are outside the error boundary, so they
// stay visible when a page fails. Other navigation entries are added in later tasks.

/** Primary navigation (task 11.1). Paths are hash routes (#/import and so on). */
export const PRIMARY_NAVIGATION = [
  { path: '/import', label: copy.navImport },
  { path: '/cases', label: copy.navCases },
  { path: '/batches', label: copy.navBatches },
  { path: '/validation', label: copy.navValidation },
  { path: '/duplicate-candidates', label: copy.navDuplicateCandidates },
  { path: '/decision-history', label: copy.navDecisionHistory },
  { path: '/local-data', label: copy.navLocalData },
  { path: '/settings', label: copy.navSettings },
] as const;

const MAIN_ID = 'main-content';
const NAV_ID = 'primary-navigation';
// Wide layout with a permanent sidebar from this width (Tailwind "lg").
const WIDE_LAYOUT_QUERY = '(min-width: 1024px)';
// Entries of the second navigation group (data and settings); every other entry is workflow.
const DATA_PATHS: ReadonlySet<string> = new Set(['/local-data', '/settings']);

type FocusTarget = 'menu-button' | 'main';

export function App({
  writer,
  importService = null,
  screenAfterImport = null,
  caseReader = null,
  candidateReader = null,
  startFullScreeningRun = null,
  startScreeningRun = null,
  isScreeningRunning = null,
  comparisonReader = null,
  submitDisposition = null,
  decisionHistoryReader = null,
  batchReader = null,
  validationRunReader = null,
  validateAllCases = null,
  commentReader = null,
  submitComment = null,
  settingsReader = null,
  exporter,
  backupService,
  restoreService,
  handover = null,
  dataRefresh = null,
  broadcastChannelAvailable = true,
  interruptedOperations = null,
  capabilities = null,
  persistence = null,
  updatePrompt = null,
}: {
  writer: WriterStatusSource;
  /** Waiting new application version (task 25.2); null shows no update notice. */
  updatePrompt?: UpdatePrompt | null;
  /** Missing browser capabilities found at start-up (task 18.4); null shows no notice. */
  capabilities?: CapabilityReport | null;
  /** Observed persistent-storage status (task 18.4); null shows no status or warning. */
  persistence?: PersistenceMonitor | null;
  /** False when the browser has no BroadcastChannel (task 18.1 fallback text). */
  broadcastChannelAvailable?: boolean;
  /** Notices of operations that were not saved (task 18.2); null disables them. */
  interruptedOperations?: InterruptedOperationsStore | null;
  /** The queued-lock handover controls of this tab's WriterCoordinator (task 18.1). */
  handover?: HandoverSource | null;
  /** Reloads the views after a change in another tab (task 18.1). */
  dataRefresh?: DataRefresh | null;
  /** The accepted ImportService of this tab (task 11.2); without it, import is unavailable. */
  importService?: ImportService | null;
  /** Starts the automatic Screening_Run after a committed import (design 5.11). */
  screenAfterImport?: ScreenAfterImport | null;
  /** Read-only access to stored cases (task 11.3); without it, cases cannot be shown. */
  caseReader?: CaseReader | null;
  /** Read-only access to stored screening results (task 11.4). */
  candidateReader?: CandidateReader | null;
  /** The accepted ScreeningService.startFullScreeningRun of this tab (task 11.4). */
  startFullScreeningRun?: StartFullScreeningRun | null;
  /** "Run screening": incremental when eligible, else full (task 14.2). */
  startScreeningRun?: StartFullScreeningRun | null;
  /** True while a screening run of this tab is under way (task 14.2). */
  isScreeningRunning?: (() => boolean) | null;
  /** Read-only access to one stored Candidate_Pair for the Comparison_View (task 11.5). */
  comparisonReader?: ComparisonReader | null;
  /** The accepted ReviewService.submitDisposition of this tab (task 11.5). */
  submitDisposition?: SubmitDisposition | null;
  /** Read-only access to every stored Decision_Entry (task 11.6). */
  decisionHistoryReader?: DecisionHistoryReader | null;
  /** Read-only access to every stored Import_Batch (task 13.2). */
  batchReader?: BatchReader | null;
  /** Read-only access to every stored ValidationRun (task 13.2). */
  validationRunReader?: ValidationRunReader | null;
  /** The accepted ValidationService.validateAllCases of this tab (task 13.2). */
  validateAllCases?: ValidateAllCases | null;
  /** Read-only access to stored Reviewer_Comments (task 13.3). */
  commentReader?: CommentReader | null;
  /** The CommentService.submitComment of this tab (task 13.3). */
  submitComment?: SubmitComment | null;
  /** Read-only access to the configuration shown on the Settings page (task 13.4). */
  settingsReader?: SettingsReader | null;
  /** The ExportService of this tab (task 20.1); null shows the export controls as unavailable, undefined shows none. */
  exporter?: ExportService | null;
  /** The BackupService of this tab (task 21.1); null shows the backup control as unavailable, undefined shows none. */
  backupService?: BackupService | null;
  /** The RestoreService of this tab (task 22.2); null shows restore as unavailable, undefined shows none. */
  restoreService?: RestoreService | null;
}) {
  // Design 8.4: without IndexedDB no Core_Operation exists and only documentation pages show.
  const documentationOnly = capabilities?.missing.includes('indexeddb') === true;
  return (
    <AppShell
      writer={writer}
      handover={handover}
      dataRefresh={dataRefresh}
      interruptedOperations={interruptedOperations}
      capabilities={capabilities}
      persistence={persistence}
      updatePrompt={updatePrompt}
      documentationOnly={documentationOnly}
    >
      {documentationOnly ? (
        <DocumentationOnlyRoutes settingsReader={settingsReader} persistence={persistence} />
      ) : (
        <Routes>
          <Route path="/" element={<OverviewPage candidateReader={candidateReader} />} />
          <Route
            path="/import"
            element={
              <ImportPage
                writer={writer}
                importService={importService}
                screenAfterImport={screenAfterImport}
                batchReader={batchReader}
              />
            }
          />
          <Route path="/cases" element={<CaseListPage reader={caseReader} exporter={exporter} />} />
          <Route
            path="/cases/:recordId"
            element={
              <CaseDetailPage
                reader={caseReader}
                commentReader={commentReader}
                writer={writer}
                submitComment={submitComment}
              />
            }
          />
          <Route path="/batches" element={<BatchesPage reader={batchReader} />} />
          <Route
            path="/validation"
            element={
              <ValidationPage
                writer={writer}
                validateAllCases={validateAllCases}
                reader={validationRunReader}
                exporter={exporter}
              />
            }
          />
          <Route
            path="/duplicate-candidates"
            element={
              <DuplicateCandidatesPage
                writer={writer}
                reader={candidateReader}
                startFullScreeningRun={startFullScreeningRun}
                startScreeningRun={startScreeningRun}
                isScreeningRunning={isScreeningRunning}
                broadcastChannelAvailable={broadcastChannelAvailable}
                exporter={exporter}
              />
            }
          />
          <Route
            path="/duplicate-candidates/:runId/:pairKey"
            element={
              <ComparisonPage
                writer={writer}
                reader={comparisonReader}
                submitDisposition={submitDisposition}
              />
            }
          />
          <Route
            path="/decision-history"
            element={<DecisionHistoryPage reader={decisionHistoryReader} exporter={exporter} />}
          />
          <Route
            path="/local-data"
            element={
              <LocalDataPage
                persistence={persistence}
                backup={backupService}
                restore={restoreService}
                exporter={exporter}
                writer={writer}
              />
            }
          />
          <Route
            path="/settings"
            element={<SettingsPage reader={settingsReader} persistence={persistence} />}
          />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      )}
    </AppShell>
  );
}

/** The persistent chrome around any page content. */
const NO_SUBSCRIPTION = (): (() => void) => () => undefined;
const NO_SNAPSHOT = (): string => '0|0|0|';
export function AppShell({
  writer,
  handover = null,
  dataRefresh = null,
  interruptedOperations = null,
  capabilities = null,
  persistence = null,
  updatePrompt = null,
  documentationOnly = false,
  children,
}: {
  updatePrompt?: UpdatePrompt | null;
  writer: WriterStatusSource;
  handover?: HandoverSource | null;
  dataRefresh?: DataRefresh | null;
  interruptedOperations?: InterruptedOperationsStore | null;
  capabilities?: CapabilityReport | null;
  persistence?: PersistenceMonitor | null;
  /** True when IndexedDB is missing: only documentation navigation is offered. */
  documentationOnly?: boolean;
  children: ReactNode;
}) {
  const location = useLocation();
  // The narrow-screen drawer is open only for the location at which it was opened, so any
  // navigation (a link, or the browser's Back and Forward buttons) closes it.
  const [menuOpenAt, setMenuOpenAt] = useState<string | null>(null);
  const menuOpen = menuOpenAt !== null && menuOpenAt === location.key;
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const wasOpenRef = useRef(false);
  const focusAfterCloseRef = useRef<FocusTarget | null>(null);
  // Page announcements for the polite live region in the status bar (task 11.2).
  // An announcement is shown only during the visit of the page that made it, so it is not
  // left behind after navigation. It is tied to the router's location object, which is new
  // for every navigation (a link, Back or Forward, or a hash typed in the address bar), so
  // returning to the same page later does not show an old "saved" message again (UX
  // refinement F5).
  const [announced, setAnnounced] = useState<{ at: object; item: Announcement } | null>(null);
  const visit: object = location;
  const announce = useCallback(
    (text: string) => {
      setAnnounced((previous) => ({
        at: visit,
        item: { id: (previous?.item.id ?? 0) + 1, text },
      }));
    },
    [visit],
  );
  const announcement = announced !== null && announced.at === visit ? announced.item : null;
  // A change made in another tab (task 18.1): the views are reloaded at once, unless a text
  // area holds text that has not been saved. That text is kept, and the user chooses when to
  // reload (ADS-20.10).
  const refresh = parseDataRefreshSnapshot(
    useSyncExternalStore(
      dataRefresh?.subscribe ?? NO_SUBSCRIPTION,
      dataRefresh?.snapshot ?? NO_SNAPSHOT,
    ),
  );
  useEffect(() => {
    if (dataRefresh === null || !refresh.pending) return;
    if (hasUnsavedWork()) {
      dataRefresh.holdBack(true);
      return;
    }
    dataRefresh.apply();
    // Announced after the effect, so that no state is set while the effect runs.
    queueMicrotask(() => announce(copy.remoteChangeReloaded));
  }, [dataRefresh, refresh.pending, announce]);

  // Focus management (design 12.3): opening moves focus into the drawer; closing returns it
  // to the menu button (Escape, close button) or to the main content (after navigation).
  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = menuOpen;
    if (menuOpen && !wasOpen) {
      drawerRef.current?.querySelector<HTMLElement>('a, button')?.focus();
      return;
    }
    if (menuOpen || !wasOpen) return;
    let target = focusAfterCloseRef.current;
    focusAfterCloseRef.current = null;
    if (target === null && drawerRef.current?.contains(document.activeElement)) target = 'main';
    if (target === 'menu-button') menuButtonRef.current?.focus();
    if (target === 'main') document.getElementById(MAIN_ID)?.focus();
  }, [menuOpen]);

  // The drawer is only for narrow screens; close it when the layout becomes wide.
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const query = window.matchMedia(WIDE_LAYOUT_QUERY);
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) setMenuOpenAt(null);
    };
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const closeMenu = (target: FocusTarget) => {
    focusAfterCloseRef.current = target;
    setMenuOpenAt(null);
  };

  // While the drawer is open: Escape closes it, and Tab stays inside it (design 12.3).
  const onDrawerKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!menuOpen) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeMenu('menu-button');
      return;
    }
    if (event.key !== 'Tab' || drawerRef.current === null) return;
    const items = [...drawerRef.current.querySelectorAll<HTMLElement>('a, button')];
    const first = items[0];
    const last = items[items.length - 1];
    if (first === undefined || last === undefined) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  // Navigation entries in their unchanged order, shown in two visual groups (redesign phase 2).
  const navItems = documentationOnly
    ? PRIMARY_NAVIGATION.filter((item) => item.path === '/settings')
    : PRIMARY_NAVIGATION;
  const navGroups = [
    {
      id: `${NAV_ID}-workflow`,
      label: copy.navGroupWorkflow,
      items: navItems.filter((item) => !DATA_PATHS.has(item.path)),
    },
    {
      id: `${NAV_ID}-data`,
      label: copy.navGroupData,
      items: navItems.filter((item) => DATA_PATHS.has(item.path)),
    },
  ].filter((group) => group.items.length > 0);

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      <a
        href={`#${MAIN_ID}`}
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-control focus:bg-white focus:px-4 focus:py-2 focus:font-semibold focus:text-ink focus:shadow-raised"
        onClick={(event) => {
          // Hash routing uses the URL hash, so move focus directly instead of changing it.
          event.preventDefault();
          document.getElementById(MAIN_ID)?.focus();
        }}
      >
        {copy.skipLink}
      </a>

      <header aria-label={copy.headerLabel} className="bg-white">
        {/* The persistent demonstration statement (INT-8.1 to INT-8.3): a slim, high-contrast
            strip (white on brand-900, 12.59:1), distinct from the amber notices that ask for
            action. It is not dismissible. */}
        <section aria-label={copy.bannerLabel} className="bg-brand-900 text-white">
          <div className="mx-auto flex max-w-page items-start gap-2 px-4 py-1.5 sm:px-6 lg:px-8">
            <svg
              width={16}
              height={16}
              viewBox="0 0 16 16"
              aria-hidden={true}
              data-icon="circle-i"
              className="mt-0.5 shrink-0 text-brand-100"
            >
              <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.5" />
              <rect x="7.25" y="7" width="1.5" height="4.5" fill="currentColor" />
              <rect x="7.25" y="4.25" width="1.5" height="1.5" fill="currentColor" />
            </svg>
            <p className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">
              {copy.syntheticDataBanner}
            </p>
          </div>
        </section>
        <div className="border-b-2 border-gold bg-white">
          <div className="mx-auto flex max-w-page items-center gap-3 px-4 py-2 sm:gap-4 sm:px-6 lg:px-8">
            <img
              src="branding/phoenix-neumed-logo.png"
              alt={copy.logoAlt}
              width={417}
              height={360}
              className="h-9 w-auto shrink-0 sm:h-11"
            />
            <div className="min-w-0 flex-1">
              <Link
                to="/"
                className="inline-flex min-h-11 max-w-full flex-col justify-center rounded-control leading-tight"
              >
                <span className="text-xs font-semibold tracking-wide text-ink-muted uppercase">
                  {copy.brandOrganisation}
                </span>{' '}
                <span className="text-base font-semibold tracking-tight text-brand-800 sm:text-xl">
                  {copy.brandProduct}
                </span>
              </Link>
            </div>
            <p className="hidden shrink-0 border-l border-line pl-4 text-sm text-ink-muted md:block">
              {copy.appTagline}
            </p>
            <button
              ref={menuButtonRef}
              type="button"
              className={`${buttonClasses('secondary')} shrink-0 lg:hidden`}
              aria-expanded={menuOpen}
              aria-controls={NAV_ID}
              onClick={() => (menuOpen ? closeMenu('menu-button') : setMenuOpenAt(location.key))}
            >
              <svg
                width={20}
                height={20}
                viewBox="0 0 20 20"
                aria-hidden={true}
                data-icon="menu"
                className="shrink-0"
              >
                <path
                  d="M3 5.5h14M3 10h14M3 14.5h14"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
              <span className="sr-only sm:not-sr-only">{copy.navMenuOpen}</span>
            </button>
          </div>
        </div>
        <StatusBar writer={writer} announcement={announcement} notice={refresh.screening} />
        <OfflineNotice />
        <UpdateNotice update={updatePrompt} />
        {handover !== null && <HandoverOffer handover={handover} announce={announce} />}
        {interruptedOperations !== null && (
          <InterruptedOperationsNotice store={interruptedOperations} />
        )}
        <NewerVersionNotice writer={writer} />
        <CapabilityNotice report={capabilities} />
        <PersistenceWarning monitor={persistence} />
        {dataRefresh !== null && refresh.pending && refresh.kept && (
          <NoticeBand tone="warning" aria-label={copy.remoteChangeLabel}>
            <p role="alert">{copy.remoteChangeKept}</p>
            <Button
              variant="secondary"
              className="mt-2"
              onClick={() => {
                dataRefresh.apply();
                announce(copy.remoteChangeReloaded);
              }}
            >
              {copy.remoteChangeReload}
            </Button>
          </NoticeBand>
        )}
      </header>

      <div className="mx-auto flex w-full max-w-page flex-1 flex-col px-4 sm:px-6 lg:flex-row lg:gap-10 lg:px-8">
        <div
          ref={drawerRef}
          id={NAV_ID}
          onKeyDown={onDrawerKeyDown}
          className={`${menuOpen ? 'block' : 'hidden'} pt-4 lg:sticky lg:top-0 lg:block lg:max-h-screen lg:w-60 lg:shrink-0 lg:self-start lg:overflow-y-auto lg:pt-8 lg:pb-8`}
        >
          {menuOpen && (
            <button
              type="button"
              className={`${buttonClasses('secondary')} mb-3 lg:hidden`}
              onClick={() => closeMenu('menu-button')}
            >
              {copy.navMenuClose}
            </button>
          )}
          <nav aria-label={copy.navLabel} className="rounded-card border border-line bg-white p-2">
            {navGroups.map((group, index) => (
              <div key={group.id} className={index > 0 ? 'mt-2 border-t border-line pt-2' : ''}>
                <p
                  id={group.id}
                  className="px-3 pt-1 pb-1 text-xs font-semibold tracking-wide text-ink-muted uppercase"
                >
                  {group.label}
                </p>
                <ul aria-labelledby={group.id} className="flex flex-col gap-0.5">
                  {group.items.map((item) => (
                    <li key={item.path}>
                      <NavLink
                        to={item.path}
                        onClick={() => {
                          if (menuOpen) closeMenu('main');
                        }}
                        className={({ isActive }) =>
                          `relative flex min-h-11 items-center rounded-control px-3 py-2 transition-colors duration-150 ease-standard ${
                            isActive
                              ? 'bg-brand-50 font-semibold text-brand-800 before:absolute before:inset-y-2 before:left-0 before:w-1 before:rounded-full before:bg-logo-green'
                              : 'text-ink hover:bg-subtle hover:text-brand-800'
                          }`
                        }
                      >
                        {item.label}
                      </NavLink>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>

        <main
          id={MAIN_ID}
          tabIndex={-1}
          aria-label={copy.mainLabel}
          className="min-w-0 flex-1 py-6 lg:py-8"
        >
          {/* A new boundary per route, so that another page can be opened after a failure. */}
          <AnnouncerProvider value={announce}>
            <PageErrorBoundary key={`${location.pathname}|${refresh.version}`}>
              {children}
            </PageErrorBoundary>
          </AnnouncerProvider>
        </main>
      </div>

      <footer aria-label={copy.footerLabel} className="mt-8 border-t border-line bg-white">
        <div className="mx-auto flex max-w-page flex-col gap-3 px-4 py-5 text-sm text-ink-muted sm:flex-row sm:items-center sm:gap-4 sm:px-6 lg:px-8">
          <img
            src="branding/phoenix-neumed-logo.png"
            alt={copy.logoAlt}
            width={417}
            height={360}
            className="h-10 w-auto shrink-0 self-start sm:self-center"
          />
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="font-semibold text-ink">{copy.footerProduct}</p>
            <p>{copy.footerOrganisation}</p>
            <p>{copy.footerDisclaimer}</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
// Documentation-only mode (design 8.4): the overview and settings pages stay available. Every
// other path explains that local browser storage is needed. No data page is created, no reader
// or service is called, and nothing is stored.
function DocumentationOnlyRoutes({
  settingsReader,
  persistence,
}: {
  settingsReader: SettingsReader | null;
  persistence: PersistenceMonitor | null;
}) {
  return (
    <Routes>
      <Route path="/" element={<OverviewPage />} />
      <Route
        path="/settings"
        element={<SettingsPage reader={settingsReader} persistence={persistence} />}
      />
      <Route
        path="*"
        element={
          <>
            <h1 className="mb-4 text-2xl font-semibold">{copy.documentationOnlyHeading}</h1>
            <p className="max-w-prose">{copy.documentationOnlyBody}</p>
          </>
        }
      />
    </Routes>
  );
}
