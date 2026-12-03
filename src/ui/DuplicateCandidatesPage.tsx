import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Link } from 'react-router';
import { SIGNAL_LABELS } from '../core/config/index.ts';
import { DISPOSITIONS, scoreTenthsText } from '../core/decisions/index.ts';
import { PAIR_EXPLANATION_TEXT, type CandidateSummaryItem } from '../core/screening/index.ts';
import type {
  PairFreshness,
  ScreeningFailure,
  ScreeningState,
  ScreeningStatus,
  TabActivity,
  VersionPart,
} from '../core/screening/index.ts';
import type { ExplanationLine, PairRelationship } from '../core/types.ts';
import type { StartFullScreeningRun } from '../services/browser-import-service.ts';
import type {
  CandidateListData,
  CandidateListEntry,
  CandidateReader,
  CandidateRecord,
} from '../services/candidate-reader.ts';
import {
  EMPTY_CANDIDATE_FILTER,
  NOT_YET_REVIEWED,
  bandChoices,
  filterCandidates,
  hasCandidateFilters,
  type CandidateFilter,
  type DispositionFilter,
} from '../services/candidate-list-query.ts';
import type { ScreeningOutcome } from '../services/screening-service.ts';
import { formatCount, recordLimitText } from '../services/screening-service.ts';
import { useAnnounce } from './announcer.ts';
import { SourceValueText, caseDetailPath } from './CasesPage.tsx';
import { comparisonPath } from './ComparisonPage.tsx';
import type { ExportService } from '../services/export-service.ts';
import { Badge } from './components/Badge.tsx';
import { Button, buttonClasses } from './components/Button.tsx';
import { copy } from './copy.ts';
import { ExportPanel } from './ExportPanel.tsx';
import { RuleOutputLabel } from './labels.tsx';
import {
  isConfirmedWriter,
  readOnlyReasonText,
  useWriterState,
  type WriterState,
  type WriterStatusSource,
} from './StatusBar.tsx';

// Duplicate candidates list (task 11.4; design 5.8, 5.10, 5.11, 5.12, 12.4, 12.6; ADS-5.12,
// ADS-6.3, ADS-7.3, ADS-7.4, ADS-7.9, ADS-7.11, ADS-7.13, ADS-8.9, ADS-12.4, ADS-12.5).
//
// The list only reads, through the CandidateReader, so it works in a Writer_Tab and in a
// Read_Only_Tab. It shows stored rule output as stored, in the order computed by the
// accepted rankCandidates; it never scores, bands, lists, or ranks anything itself. Each pair
// is labelled with the Screening_Run that produced its result. "Start full screening run"
// calls the accepted ScreeningService.startFullScreeningRun and is available only in the
// confirmed Writer_Tab; success is reported only after the service returns a committed run.
// Every value from a case is rendered as a React text node, never as markup (design 12.6).
// Each pair links to its Comparison_View by Screening_Run_ID and Pair_Key (task 11.5).
// Search and filters (task 15.2) choose which listed pairs are shown, through the pure
// filterCandidates; they keep the ranking order and read or write nothing. CSV export is a later task.

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : whole,
  );
}

type Loaded<T> = { status: 'loading' } | { status: 'loaded'; value: T } | { status: 'failed' };

const BREAK = '[overflow-wrap:anywhere]';
const CELL = 'px-3 py-2 text-left align-top';
const CANDIDATE_LIST_ID = 'candidate-list';
const CANDIDATE_ROWS_ID = 'candidate-rows';
const NOTICE =
  'mb-3 max-w-prose rounded-card border border-warning-text/40 bg-warning-bg px-4 py-3 text-warning-text';

const RELATIONSHIP_TEXT: Record<PairRelationship, string> = {
  Same_Batch: copy.candidateRelationshipSameBatch,
  Cross_Import: copy.candidateRelationshipCrossImport,
  Batch_Unknown: copy.candidateRelationshipBatchUnknown,
};

function ProblemMessage({ text }: { text: string }) {
  return (
    <p
      role="alert"
      className="max-w-prose rounded-card border border-error-text/40 bg-error-bg px-4 py-3 font-medium text-error-text"
    >
      {text}
    </p>
  );
}

// ---------------------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------------------

/** While screening seems to be in progress and this page did not start it, re-read this often. */
const STATUS_POLL_MS = 3000;

/** The text announced (once) when the derived status changes without an action of this page. */
function statusAnnouncement(status: ScreeningStatus): string {
  const banner = bannerText(status, true);
  return banner === null ? BADGE_TEXT[status.state] : `${BADGE_TEXT[status.state]}. ${banner}`;
}

export function DuplicateCandidatesPage({
  writer,
  reader,
  startFullScreeningRun = null,
  startScreeningRun = null,
  isScreeningRunning = null,
  broadcastChannelAvailable = true,
  exporter,
}: {
  writer: WriterStatusSource;
  reader: CandidateReader | null;
  startFullScreeningRun?: StartFullScreeningRun | null;
  /** "Run screening" (incremental when eligible, else full); without it that action is off. */
  startScreeningRun?: StartFullScreeningRun | null;
  /** True while this tab's ScreeningService runs (for example the run after an import). */
  isScreeningRunning?: (() => boolean) | null;
  /** False when the browser has no BroadcastChannel: the page then cannot see other tabs' progress. */
  broadcastChannelAvailable?: boolean;
  /** CSV export of the candidate list (task 20.1); the panel is shown only when given. */
  exporter?: ExportService | null | undefined;
}) {
  const announce = useAnnounce();
  const writerState = useWriterState(writer);
  const confirmed = isConfirmedWriter(writerState);
  // A new read after each finished run, so that the page shows the stored result.
  const [generation, setGeneration] = useState(0);
  const [runningHere, setRunningHere] = useState(false);
  const ownChange = useRef(false);
  const activity: TabActivity =
    runningHere || (isScreeningRunning?.() ?? false)
      ? 'running-here'
      : confirmed
        ? 'idle-writer'
        : 'unconfirmed';
  const { loaded, upToDate } = useCandidateData(reader, generation, activity);
  const progress = loaded.status === 'loaded' ? loaded.value.status.progress : 'none';

  // The page started nothing: re-read now and then until the run ends (reads write nothing).
  useEffect(() => {
    if (progress === 'none' || runningHere) return undefined;
    const timer = setInterval(() => {
      setGeneration((g) => g + 1);
    }, STATUS_POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [progress, runningHere]);

  // A change of the derived status that this page did not cause is announced once. Changes
  // caused by this page's own run are announced by the run control, and polling that finds
  // the same status announces nothing.
  const previousState = useRef<ScreeningState | null>(null);
  const processed = useRef<unknown>(null);
  useEffect(() => {
    if (loaded.status !== 'loaded' || processed.current === loaded) return;
    processed.current = loaded;
    const { status, storedCaseCount } = loaded.value;
    const before = previousState.current;
    previousState.current = status.state;
    if (runningHere) return;
    const own = ownChange.current;
    ownChange.current = false;
    if (before !== null && before !== status.state && !own && storedCaseCount > 0) {
      announce(statusAnnouncement(status));
    }
  }, [loaded, runningHere, announce]);

  // Jump to the candidate list (deadline UX fix): the list follows the required statement,
  // the screening panel and the filters, so a button under the heading leads straight to it.
  const jumpToList = () => {
    const target =
      document.getElementById(CANDIDATE_ROWS_ID) ?? document.getElementById(CANDIDATE_LIST_ID);
    if (target === null) return;
    if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'start' });
    target.focus();
  };
  return (
    <>
      <h1 className="mb-4 text-2xl font-semibold">{copy.navDuplicateCandidates}</h1>
      {reader !== null && (
        <div className="mb-4">
          <Button variant="secondary" onClick={jumpToList}>
            {copy.candidatesJumpToList}
          </Button>
        </div>
      )}
      <ScientificStatement />
      <ScreeningPanel
        writerState={writerState}
        loaded={reader === null ? { status: 'failed' } : loaded}
        upToDate={upToDate}
        startFullScreeningRun={startFullScreeningRun}
        startScreeningRun={startScreeningRun}
        broadcastChannelAvailable={broadcastChannelAvailable}
        onRunningChange={(running) => {
          if (running) ownChange.current = true;
          setRunningHere(running);
        }}
        onFinished={() => {
          setGeneration((g) => g + 1);
        }}
      />
      {reader === null ? (
        <ProblemMessage text={copy.candidatesUnavailable} />
      ) : (
        <div id={CANDIDATE_LIST_ID} tabIndex={-1} className="scroll-mt-4">
          <CandidateListView state={loaded} />
        </div>
      )}
      {exporter !== undefined && <ExportPanel exporter={exporter} type="candidate-list" />}
    </>
  );
}

/** Reads the stored results; the previous result stays shown while a new read is under way. */
function useCandidateData(
  reader: CandidateReader | null,
  generation: number,
  activity: TabActivity,
): { loaded: Loaded<CandidateListData>; upToDate: boolean } {
  const key = `${generation}|${activity}`;
  const [result, setResult] = useState<{ loaded: Loaded<CandidateListData>; key: string }>({
    loaded: { status: 'loading' },
    key,
  });
  useEffect(() => {
    if (reader === null) return undefined;
    let active = true;
    Promise.resolve()
      .then(() => reader.listCandidates({ activity }))
      .then(
        (value) => {
          if (active) setResult({ loaded: { status: 'loaded', value }, key });
        },
        () => {
          // The error is not shown or kept: it could contain stored content.
          if (active) setResult({ loaded: { status: 'failed' }, key });
        },
      );
    return () => {
      active = false;
    };
  }, [reader, generation, activity, key]);
  return { loaded: result.loaded, upToDate: result.key === key };
}

function ScientificStatement() {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="mb-6 max-w-5xl rounded-card border border-warning-text/40 bg-warning-bg px-4 py-3 text-warning-text"
    >
      <h2 id={headingId} className="mb-2 font-semibold">
        {copy.candidatesStatementLabel}
      </h2>
      {/* Two columns on wide screens, so the four required statements take less height. */}
      <ul className="list-disc space-y-1 pl-5 lg:grid lg:grid-cols-2 lg:gap-x-10 lg:space-y-0 lg:gap-y-1">
        <li>{copy.candidatesStatementCaseLevel}</li>
        <li>{copy.candidatesStatementNoConclusion}</li>
        <li>{copy.candidatesStatementHeuristic}</li>
        <li>{copy.candidatesStatementHumanReview}</li>
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------------------
// "Start full screening run"
// ---------------------------------------------------------------------------------------

type RunState =
  | { kind: 'idle' }
  | { kind: 'started' | 'running'; text: string; evaluated: number; expected: number | null }
  | { kind: 'completed' | 'refused' | 'incomplete' | 'cancelled' | 'failed'; text: string };

const STATE_WORD: Record<Exclude<RunState['kind'], 'idle'>, string> = {
  started: copy.fullRunStateStarted,
  running: copy.fullRunStateRunning,
  completed: copy.fullRunStateCompleted,
  refused: copy.fullRunStateRefused,
  incomplete: copy.fullRunStateIncomplete,
  failed: copy.fullRunStateFailed,
  cancelled: copy.fullRunStateCancelled,
};

/** At most one progress announcement every 10 seconds (design 5.10 step 4). */
const PROGRESS_ANNOUNCE_MS = 10_000;

function describeOutcome(
  outcome: ScreeningOutcome,
): Exclude<RunState, { kind: 'idle' | 'started' | 'running' }> {
  switch (outcome.kind) {
    case 'committed':
      return {
        kind: 'completed',
        text: fill(copy.fullRunCompleted, {
          pairsCompared: formatCount(outcome.run.pairsCompared),
          candidateCount: formatCount(outcome.candidateCount),
          runId: outcome.run.screeningRunId,
        }),
      };
    case 'refused':
      return { kind: 'refused', text: fill(copy.fullRunRefused, { message: outcome.message }) };
    // Failed and cancelled runs are never retried automatically (design 5.11; task 14.1).
    case 'incomplete':
      return {
        kind: 'incomplete',
        text: `${fill(
          outcome.cause === 'pair-limit' ? copy.fullRunIncompleteStated : copy.fullRunIncomplete,
          { message: outcome.message },
        )} ${copy.screeningNoAutomaticRetry}`,
      };
    case 'cancelled':
      return {
        kind: 'cancelled',
        text: `${outcome.message} ${copy.screeningNoAutomaticRetry}`,
      };
    default:
      return {
        kind: 'failed',
        text: `${fill(copy.fullRunNotSaved, { message: outcome.message })} ${copy.screeningNoAutomaticRetry}`,
      };
  }
}

// ---------------------------------------------------------------------------------------
// Derived status: badge and banner (design 5.11)
// ---------------------------------------------------------------------------------------

const BADGE_TEXT: Record<ScreeningState, string> = {
  'not-yet-screened': copy.screeningBadgeNotYet,
  'in-progress': copy.screeningBadgeInProgress,
  screened: copy.screeningBadgeScreened,
  failed: copy.screeningBadgeFailed,
  'out-of-date': copy.screeningBadgeOutOfDate,
};

/** A symbol next to the text, hidden from assistive technology; the text carries the meaning. */
const BADGE_ICON: Record<ScreeningState, string> = {
  'not-yet-screened': '○',
  'in-progress': '◐',
  screened: '✔',
  failed: '✖',
  'out-of-date': '▲',
};

function failureReason(failure: ScreeningFailure): string {
  if (failure.kind === 'interrupted') return copy.screeningFailureInterrupted;
  if (failure.kind === 'cancelled') return copy.screeningFailureCancelled;
  switch (failure.cause) {
    case 'stall':
      return copy.screeningFailureStall;
    case 'worker-error':
      return copy.screeningFailureWorker;
    case 'count-mismatch':
      return copy.screeningFailureCount;
    case 'pair-limit':
      return copy.screeningFailurePairLimit;
    case 'stale':
      return copy.screeningFailureStale;
    case 'quota':
      return copy.screeningFailureQuota;
    default:
      return copy.screeningFailureOther;
  }
}

/** The banner text of design 5.11 for a status; null when no banner is shown. */
function bannerText(status: ScreeningStatus, confirmed: boolean, noChannel = false): string | null {
  const readOnly = confirmed ? '' : ` ${copy.screeningBannerReadOnlyAddendum}`;
  switch (status.state) {
    case 'not-yet-screened':
      if (status.recordCount === 0) return null;
      return `${
        status.notYetScreenedCount === 1
          ? copy.screeningBannerNotYetOne
          : fill(copy.screeningBannerNotYetMany, {
              count: formatCount(status.notYetScreenedCount),
            })
      }${readOnly}`;
    case 'in-progress':
      if (status.progress === 'here') return copy.screeningBannerInProgressHere;
      // Without BroadcastChannel this tab cannot tell whether the other tab's run is running.
      return noChannel
        ? copy.screeningBannerInProgressNoChannel
        : copy.screeningBannerInProgressElsewhere;
    case 'failed':
      return `${fill(copy.screeningBannerFailed, {
        reason:
          status.failure === null ? copy.screeningFailureOther : failureReason(status.failure),
      })} ${copy.screeningNoAutomaticRetry}${readOnly}`;
    case 'out-of-date': {
      const also =
        status.notYetScreenedCount === 0
          ? ''
          : ` ${
              status.notYetScreenedCount === 1
                ? copy.screeningBannerAlsoNotYetOne
                : fill(copy.screeningBannerAlsoNotYetMany, {
                    count: formatCount(status.notYetScreenedCount),
                  })
            }`;
      return `${copy.screeningBannerOutOfDate}${also}${readOnly}`;
    }
    case 'screened':
      return null;
  }
}

function StatusDisplay({
  status,
  confirmed,
  noChannel,
}: {
  status: ScreeningStatus;
  confirmed: boolean;
  noChannel: boolean;
}) {
  // A read-only tab without BroadcastChannel only knows that a run was started. It does not
  // know that the run is still going, so the badge says that it may be running (ADS-20.15).
  const fallback = noChannel && !confirmed && status.progress === 'possibly-elsewhere';
  const banner = bannerText(status, confirmed, fallback);
  return (
    <div className="mb-3" data-screening-state={status.state}>
      <p className="mb-2 font-medium">
        {copy.screeningStatusLabel}{' '}
        <span className="inline-flex items-center gap-1 rounded-control border border-slate-400 bg-slate-50 px-2 py-1 font-semibold">
          <span aria-hidden="true">{BADGE_ICON[status.state]}</span>
          <span data-screening-badge data-screening-fallback={fallback || undefined}>
            {fallback ? copy.screeningMayBeRunningElsewhere : BADGE_TEXT[status.state]}
          </span>
        </span>
      </p>
      {banner !== null && (
        <p
          data-screening-banner={status.state}
          className={`rounded-card border px-3 py-2 ${
            status.state === 'in-progress'
              ? 'border-slate-300 bg-slate-50'
              : 'border-warning-text/40 bg-warning-bg text-warning-text'
          }`}
        >
          {banner}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------
// Status and actions: "Run screening", "Run full screening", "Retry screening"
// ---------------------------------------------------------------------------------------

const ACTION_BUTTON =
  'min-h-11 min-w-11 rounded-control bg-primary px-6 py-2 font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-400';

function ScreeningPanel({
  writerState,
  loaded,
  upToDate,
  startFullScreeningRun,
  startScreeningRun,
  broadcastChannelAvailable,
  onRunningChange,
  onFinished,
}: {
  writerState: WriterState;
  loaded: Loaded<CandidateListData>;
  /** False while a read for the current activity or run is still under way. */
  upToDate: boolean;
  startFullScreeningRun: StartFullScreeningRun | null;
  startScreeningRun: StartFullScreeningRun | null;
  /** False when the browser has no BroadcastChannel (task 18.1 fallback text). */
  broadcastChannelAvailable: boolean;
  onRunningChange: (running: boolean) => void;
  onFinished: () => void;
}) {
  const announce = useAnnounce();
  const confirmed = isConfirmedWriter(writerState);
  const [state, setState] = useState<RunState>({ kind: 'idle' });
  const [cancelling, setCancelling] = useState(false);
  const busyRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const lastProgressAnnounced = useRef<number | null>(null);
  const resultRef = useRef<HTMLParagraphElement>(null);
  const headingId = useId();
  const availabilityId = useId();
  const runHintId = useId();
  const retryHintId = useId();
  const fullHintId = useId();
  const busy = state.kind === 'started' || state.kind === 'running';
  const problem =
    state.kind === 'refused' ||
    state.kind === 'incomplete' ||
    state.kind === 'cancelled' ||
    state.kind === 'failed';
  const data = loaded.status === 'loaded' ? loaded.value : null;
  const status = data?.status ?? null;
  // A status read before the last run or activity change is shown, but not used to decide
  // which actions are available.
  const current = upToDate ? status : null;

  // A refused or failed run moves focus to its message (design 12.6).
  useLayoutEffect(() => {
    if (problem) resultRef.current?.focus();
  }, [problem, state]);

  // One reason for everything that blocks every action; none while this panel runs screening.
  let availability: string | null = null;
  if (startFullScreeningRun === null) availability = copy.fullRunServiceUnavailable;
  else if (writerState.phase === 'not-started' || writerState.phase === 'requesting')
    availability = copy.fullRunWriterPending;
  else if (!confirmed)
    availability = `${copy.fullRunReadOnly} ${copy.readOnlyReasonLabel} ${readOnlyReasonText(writerState.reason)}`;
  else if (data !== null && current !== null && !busy) {
    if (current.progress === 'here') availability = copy.screeningActionInProgress;
    else if (current.progress === 'possibly-elsewhere')
      availability = copy.screeningActionPossiblyElsewhere;
    else if (data.storedCaseCount === 0) availability = copy.screeningActionNoRecords;
    else if (data.recordLimit === null) availability = copy.screeningActionConfigurationUnavailable;
    else if (data.storedCaseCount > data.recordLimit)
      availability = recordLimitText(data.recordLimit, data.storedCaseCount);
  }
  const canStart = availability === null && startFullScreeningRun !== null && !busy;
  // "Run screening" and "Retry screening" need the derived status.
  // Run screening is offered only when design 5.11 allows an incremental batch scope.
  const incrementalOk = data?.incrementalEligible === true;
  const canRun =
    canStart &&
    startScreeningRun !== null &&
    current?.state === 'not-yet-screened' &&
    incrementalOk;
  const canRetry = canStart && current?.state === 'failed';
  const showHints = availability === null && current !== null && !busy;

  // "Run screening" is incremental when eligible; "Run full screening" and "Retry screening" are full.
  async function start(incremental = false) {
    const runner = incremental ? startScreeningRun : startFullScreeningRun;
    // Synchronous guard: a second activation before the re-render is ignored.
    if (busyRef.current || runner === null || availability !== null) return;
    busyRef.current = true;
    const controller = new AbortController();
    abortRef.current = controller;
    setCancelling(false);
    lastProgressAnnounced.current = null;
    onRunningChange(true);
    setState({ kind: 'started', text: copy.fullRunRequested, evaluated: 0, expected: null });
    announce(copy.fullRunRequested);
    let final: Exclude<RunState, { kind: 'idle' | 'started' | 'running' }>;
    try {
      const outcome = await runner({
        signal: controller.signal,
        onStatus: (event) => {
          if (event.kind === 'started') {
            const text = fill(copy.fullRunStarted, { expected: formatCount(event.expected) });
            setState({ kind: 'started', text, evaluated: 0, expected: event.expected });
            announce(text);
          } else if (event.kind === 'progress') {
            setState({
              kind: 'running',
              text: event.text,
              evaluated: event.evaluated,
              expected: event.expected,
            });
            const now = Date.now();
            const last = lastProgressAnnounced.current;
            if (last === null || now - last >= PROGRESS_ANNOUNCE_MS) {
              lastProgressAnnounced.current = now;
              announce(event.text);
            }
          }
          // 'completed' and 'failed' are reported from the returned outcome only, so that
          // success is shown only for a run the service returned as committed.
        },
      });
      final = describeOutcome(outcome);
    } catch {
      // The exception is not shown or kept: it could contain stored content.
      final = { kind: 'failed', text: copy.fullRunUnexpected };
    }
    busyRef.current = false;
    abortRef.current = null;
    setCancelling(false);
    setState(final);
    announce(final.text);
    onRunningChange(false);
    if (final.kind !== 'refused') onFinished();
  }

  function cancel() {
    const controller = abortRef.current;
    if (controller === null || controller.signal.aborted) return;
    controller.abort();
    setCancelling(true);
    announce(copy.screeningCancelRequested);
  }

  let runHint: string = copy.screeningHintRun;
  if (current !== null && current.state === 'not-yet-screened' && !incrementalOk) {
    runHint = copy.screeningHintRunNotEligible;
  }
  if (current?.state === 'screened') runHint = copy.screeningHintRunNotNeededScreened;
  else if (current?.state === 'failed') runHint = copy.screeningHintRunNotNeededFailed;
  else if (current?.state === 'out-of-date') runHint = copy.screeningHintRunNotNeededOutOfDate;
  const retryHint = canRetry ? copy.screeningHintRetry : copy.screeningHintRetryNotNeeded;
  const describedBy = (hintId: string): string | undefined =>
    availability !== null ? availabilityId : showHints ? hintId : undefined;

  return (
    <section
      aria-labelledby={headingId}
      className="mb-6 max-w-5xl rounded-card border border-slate-200 bg-white p-4"
    >
      <h2 id={headingId} className="mb-2 text-lg font-semibold">
        {copy.fullRunHeading}
      </h2>
      <p className="mb-3 max-w-prose">{copy.fullRunIntro}</p>
      {data !== null && status !== null && data.storedCaseCount > 0 && (
        <StatusDisplay
          status={status}
          confirmed={confirmed}
          noChannel={!broadcastChannelAvailable}
        />
      )}
      {availability !== null && (
        <p id={availabilityId} className="mb-3 font-medium">
          {availability}
        </p>
      )}
      <div className="flex flex-wrap items-start gap-4">
        <div className="max-w-60">
          <button
            type="button"
            disabled={!canRun}
            aria-describedby={describedBy(runHintId)}
            onClick={() => void start(true)}
            className={ACTION_BUTTON}
          >
            {copy.screeningRunScreening}
          </button>
          {showHints && (
            <p id={runHintId} className="mt-1 text-sm text-ink-muted">
              {runHint}
            </p>
          )}
        </div>
        <div className="max-w-60">
          <button
            type="button"
            disabled={!canStart}
            aria-describedby={describedBy(fullHintId)}
            onClick={() => void start()}
            className={ACTION_BUTTON}
          >
            {copy.startFullScreeningRun}
          </button>
          {showHints && (
            <p id={fullHintId} className="mt-1 text-sm text-ink-muted">
              {copy.screeningHintFull}
            </p>
          )}
        </div>
        <div className="max-w-60">
          <button
            type="button"
            disabled={!canRetry}
            aria-describedby={describedBy(retryHintId)}
            onClick={() => void start()}
            className={ACTION_BUTTON}
          >
            {copy.screeningRetry}
          </button>
          {showHints && (
            <p id={retryHintId} className="mt-1 text-sm text-ink-muted">
              {retryHint}
            </p>
          )}
        </div>
      </div>
      {state.kind !== 'idle' && (
        <div className="mt-3">
          {(state.kind === 'started' || state.kind === 'running') && state.expected !== null && (
            <progress
              aria-label={copy.fullRunProgressLabel}
              value={state.evaluated}
              max={Math.max(state.expected, 1)}
              className="mb-2 block w-full"
            />
          )}
          <p
            ref={resultRef}
            tabIndex={-1}
            data-run-state={state.kind}
            className={
              problem
                ? 'rounded-card border border-error-text/40 bg-error-bg px-3 py-2 font-medium text-error-text'
                : 'font-medium'
            }
          >
            <strong>
              {copy.fullRunStatusLabel} {STATE_WORD[state.kind]}.
            </strong>{' '}
            {state.text}
          </p>
          {busy && (
            <div className="mt-3">
              {cancelling && <p className="mb-2 font-medium">{copy.screeningCancelRequested}</p>}
              <button
                type="button"
                disabled={cancelling}
                onClick={cancel}
                className="min-h-11 min-w-11 rounded-control border border-primary bg-white px-6 py-2 font-semibold text-primary disabled:cursor-not-allowed disabled:border-slate-400 disabled:text-slate-500"
              >
                {copy.screeningCancel}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function CandidateListView({ state }: { state: Loaded<CandidateListData> }) {
  if (state.status === 'loading') return <p aria-busy="true">{copy.candidatesLoading}</p>;
  if (state.status === 'failed') return <ProblemMessage text={copy.candidatesReadFailed} />;
  return <CandidateList data={state.value} />;
}

/**
 * The wording of an empty list (design 5.11). The ADS-7.9 message is used only when the
 * derived status is Screened; every other state says why the list is empty without implying
 * that no duplicates exist.
 */
export function emptyListText(data: CandidateListData): string {
  const { status } = data;
  const count = formatCount(status.unscreenedCount);
  switch (status.state) {
    case 'in-progress':
      return copy.candidatesEmptyInProgress;
    case 'failed':
      return data.latestRun === null ? copy.candidatesNoRun : copy.candidatesEmptyFailed;
    case 'out-of-date':
      return fill(copy.candidatesEmptyHistorical, { count });
    case 'not-yet-screened':
      return status.hasAnyRun
        ? fill(copy.candidatesEmptyIncomplete, { count })
        : copy.candidatesNoRun;
    case 'screened':
      return copy.candidatesEmptyCompleted;
  }
}

function CandidateList({ data }: { data: CandidateListData }) {
  if (data.storedCaseCount === 0) {
    return (
      <div className="max-w-prose rounded-card border border-slate-200 bg-white px-4 py-3">
        <p className="mb-2">{copy.candidatesNoCases}</p>
        <Link to="/import" className="inline-flex min-h-11 items-center text-primary underline">
          {copy.casesEmptyLink}
        </Link>
      </div>
    );
  }
  const latest = data.latestRun;
  return (
    <>
      {latest !== null && (
        <p className={`mb-3 max-w-prose ${BREAK}`}>
          {fill(copy.candidatesLatestRun, {
            runId: latest.screeningRunId,
            scope:
              latest.scopeKind === 'full' ? copy.candidatesScopeFull : copy.candidatesScopeBatch,
            finishedAt: latest.finishedAt,
            pairsCompared: formatCount(latest.pairsCompared),
            candidateCount: formatCount(latest.candidateCount),
          })}
        </p>
      )}
      {data.entries.length === 0 ? (
        <p
          data-empty-list={data.status.state}
          className="max-w-prose rounded-card border border-slate-200 bg-white px-4 py-3 font-medium"
        >
          {emptyListText(data)}
        </p>
      ) : (
        <RankedCandidates data={data} />
      )}
    </>
  );
}

function RankedCandidates({ data }: { data: CandidateListData }) {
  const { entries } = data;
  const announce = useAnnounce();
  const [filter, setFilter] = useState<CandidateFilter>(EMPTY_CANDIDATE_FILTER);
  const shown = useMemo(() => filterCandidates(entries, filter), [entries, filter]);
  const rows = useMemo(() => {
    const rankOf = new Map(entries.map((entry, index) => [entry.pair.pairKey, index + 1]));
    return shown.map((entry) => ({ entry, rank: rankOf.get(entry.pair.pairKey) ?? 0 }));
  }, [entries, shown]);
  const firstRun = entries[0]?.run.screeningRunId ?? '';
  return (
    <>
      {data.unscreenedCount > 0 && data.status.state !== 'not-yet-screened' && (
        <p className={NOTICE}>
          {fill(copy.candidatesUnscreenedNotice, { count: formatCount(data.unscreenedCount) })}
        </p>
      )}
      {data.listFreshness === 'historical' && (
        <p className={NOTICE}>{copy.candidatesVersionsNotice}</p>
      )}
      {data.listFreshness === 'mixed' && (
        <p className={NOTICE}>{copy.candidatesVersionsMixedNotice}</p>
      )}
      {data.listFreshness === 'cannot-be-established' && (
        <p className={NOTICE}>{copy.candidatesVersionsUnknownNotice}</p>
      )}
      <p className={`mb-2 max-w-prose ${BREAK}`}>
        {data.runsShown === 1
          ? fill(copy.candidatesFromOneRun, { count: entries.length, runId: firstRun })
          : fill(copy.candidatesFromSeveralRuns, { count: entries.length, runs: data.runsShown })}
      </p>
      <p className="mb-4 max-w-prose text-sm text-ink-muted">{copy.candidatesOrderNote}</p>
      <CandidateFilters
        entries={entries}
        filter={filter}
        shownCount={shown.length}
        onChange={(next) => {
          setFilter(next);
          const count = filterCandidates(entries, next).length;
          announce(
            count === 0
              ? fill(copy.candidatesNoMatch, { count: entries.length })
              : fill(copy.candidatesShownCount, { shown: count, count: entries.length }),
          );
        }}
      />
      {rows.length === 0 ? (
        <p
          data-no-match="true"
          className="max-w-prose rounded-card border border-slate-200 bg-white px-4 py-3 font-medium"
        >
          {fill(copy.candidatesNoMatch, { count: entries.length })}
        </p>
      ) : (
        <div id={CANDIDATE_ROWS_ID} tabIndex={-1} className="scroll-mt-4">
          <CandidateTable rows={rows} />
          <CandidateCards rows={rows} />
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------
// Search and filters (task 15.2; ADS-7.5 to ADS-7.8)
// ---------------------------------------------------------------------------------------

/** One shown pair with its position in the full ranking, which filtering never changes. */
interface RankedRow {
  entry: CandidateListEntry;
  rank: number;
}

const FILTER_CONTROL =
  'min-h-11 w-full max-w-full rounded-control border border-ink-muted bg-white px-3 py-2';
const RELATIONSHIPS: readonly PairRelationship[] = ['Same_Batch', 'Cross_Import', 'Batch_Unknown'];
const DISPOSITION_OPTIONS: readonly DispositionFilter[] = [NOT_YET_REVIEWED, ...DISPOSITIONS];

function isRelationship(value: string): value is PairRelationship {
  return RELATIONSHIPS.some((known) => known === value);
}

function isDispositionFilter(value: string): value is DispositionFilter {
  return DISPOSITION_OPTIONS.some((known) => known === value);
}

function CandidateFilters({
  entries,
  filter,
  shownCount,
  onChange,
}: {
  entries: readonly CandidateListEntry[];
  filter: CandidateFilter;
  shownCount: number;
  onChange: (next: CandidateFilter) => void;
}) {
  const id = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const ids = {
    search: `${id}-search`,
    searchHint: `${id}-search-hint`,
    relationship: `${id}-relationship`,
    band: `${id}-band`,
    disposition: `${id}-disposition`,
    limited: `${id}-limited`,
  };
  const bands = useMemo(() => {
    const choices = bandChoices(entries);
    // Keep a selected band selectable if a refreshed list no longer holds it.
    if (filter.band !== null && !choices.some((choice) => choice.id === filter.band)) {
      choices.push({ id: filter.band, label: filter.band });
    }
    return choices;
  }, [entries, filter.band]);
  const limitedValue =
    filter.limitedInformation === null ? '' : filter.limitedInformation ? 'flagged' : 'not-flagged';
  return (
    <div
      role="search"
      aria-label={copy.candidatesFilterControlsLabel}
      className="mb-4 max-w-5xl rounded-card border border-slate-200 bg-white px-4 py-3"
    >
      <p className="mb-3 max-w-prose text-sm text-ink-muted">{copy.candidatesFilterNote}</p>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div className="sm:col-span-2 lg:col-span-3">
          <label htmlFor={ids.search} className="block font-semibold">
            {copy.candidatesSearchLabel}
          </label>
          <p id={ids.searchHint} className="mb-2 max-w-prose text-sm text-ink-muted">
            {copy.candidatesSearchHint}
          </p>
          <input
            ref={searchRef}
            id={ids.search}
            type="search"
            autoComplete="off"
            spellCheck={false}
            value={filter.search}
            aria-describedby={ids.searchHint}
            onChange={(event) => onChange({ ...filter, search: event.currentTarget.value })}
            className={`${FILTER_CONTROL} sm:max-w-xl`}
          />
        </div>
        <div>
          <label htmlFor={ids.relationship} className="block font-semibold">
            {copy.candidatesRelationshipFilterLabel}
          </label>
          <select
            id={ids.relationship}
            value={filter.relationship ?? ''}
            onChange={(event) => {
              const value = event.currentTarget.value;
              onChange({ ...filter, relationship: isRelationship(value) ? value : null });
            }}
            className={FILTER_CONTROL}
          >
            <option value="">{copy.candidatesFilterAny}</option>
            {RELATIONSHIPS.map((relationship) => (
              <option key={relationship} value={relationship}>
                {RELATIONSHIP_TEXT[relationship]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={ids.band} className="block font-semibold">
            {copy.candidatesBandFilterLabel}
          </label>
          <select
            id={ids.band}
            value={filter.band ?? ''}
            onChange={(event) => {
              const value = event.currentTarget.value;
              onChange({ ...filter, band: bands.find((b) => b.id === value)?.id ?? null });
            }}
            className={FILTER_CONTROL}
          >
            <option value="">{copy.candidatesFilterAny}</option>
            {bands.map((band) => (
              <option key={band.id} value={band.id}>
                {band.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={ids.disposition} className="block font-semibold">
            {copy.candidatesDispositionFilterLabel}
          </label>
          <select
            id={ids.disposition}
            value={filter.disposition ?? ''}
            onChange={(event) => {
              const value = event.currentTarget.value;
              onChange({ ...filter, disposition: isDispositionFilter(value) ? value : null });
            }}
            className={FILTER_CONTROL}
          >
            <option value="">{copy.candidatesFilterAny}</option>
            {DISPOSITION_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option === NOT_YET_REVIEWED ? copy.candidateNotYetReviewed : option}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={ids.limited} className="block font-semibold">
            {copy.candidatesLimitedFilterLabel}
          </label>
          <select
            id={ids.limited}
            value={limitedValue}
            onChange={(event) => {
              const value = event.currentTarget.value;
              onChange({
                ...filter,
                limitedInformation:
                  value === 'flagged' ? true : value === 'not-flagged' ? false : null,
              });
            }}
            className={FILTER_CONTROL}
          >
            <option value="">{copy.candidatesFilterAny}</option>
            <option value="flagged">{copy.candidatesFilterLimitedFlagged}</option>
            <option value="not-flagged">{copy.candidatesFilterLimitedNotFlagged}</option>
          </select>
        </div>
        <div className="flex items-end">
          <button
            type="button"
            onClick={() => {
              onChange(EMPTY_CANDIDATE_FILTER);
              searchRef.current?.focus();
            }}
            className="min-h-11 min-w-11 rounded-control border border-primary bg-white px-4 py-2 font-medium text-primary"
          >
            {copy.candidatesClearFilters}
          </button>
        </div>
      </div>
      <p
        className="mt-3 text-sm"
        data-filter-active={hasCandidateFilters(filter) ? 'true' : 'false'}
      >
        {fill(copy.candidatesShownCount, { shown: shownCount, count: entries.length })}
      </p>
    </div>
  );
}
// ---------------------------------------------------------------------------------------
// Fields shared by the table rows and the cards
// ---------------------------------------------------------------------------------------

// Compact record block (UX refinement F1): the Case_Reference is the readable name of the
// record, so it comes first and stands out; the full Record_ID (link to the case detail) and
// Batch_ID follow on one line each in small monospace text, so they no longer wrap over three
// lines. Nothing is shortened: every identifier is shown in full.
function RecordBlock({ record, label }: { record: CandidateRecord; label: string }) {
  return (
    <div className="mb-3 last:mb-0">
      <p className="text-xs font-semibold tracking-wide text-ink-muted uppercase">{label}</p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-2">
        <dt className="text-xs text-ink-muted">{copy.candidateCaseReference}</dt>
        <dd className="min-w-0 text-base font-semibold">
          {record.caseReference === null ? (
            copy.candidateRecordMissing
          ) : (
            <SourceValueText value={record.caseReference} />
          )}
        </dd>
        <dt className="text-xs text-ink-muted">{copy.candidateRecordId}</dt>
        <dd className="min-w-0 font-mono text-xs md:whitespace-nowrap max-md:break-all">
          {record.found ? (
            <Link
              to={caseDetailPath(record.recordId)}
              className="inline-flex min-h-11 items-center text-primary underline"
            >
              {record.recordId}
            </Link>
          ) : (
            record.recordId
          )}
        </dd>
        <dt className="text-xs text-ink-muted">{copy.candidateBatchId}</dt>
        <dd className="min-w-0 font-mono text-xs text-ink-muted md:whitespace-nowrap max-md:break-all">
          {record.batchId ?? copy.caseBatchUnknown}
        </dd>
      </dl>
    </div>
  );
}

function Records({ entry }: { entry: CandidateListEntry }) {
  const [a, b] = entry.records;
  return (
    <>
      <RecordBlock record={a} label={copy.candidateRecordA} />
      <RecordBlock record={b} label={copy.candidateRecordB} />
    </>
  );
}

function Score({ entry }: { entry: CandidateListEntry }) {
  return (
    <>
      <span className="block font-semibold tabular-nums">
        {fill(copy.candidateScoreValue, {
          score: scoreTenthsText(entry.pair.score.similarityTenths),
        })}
      </span>
      <span className="block text-xs text-ink-muted">{copy.candidateScoreStatement}</span>
    </>
  );
}

function Band({ entry }: { entry: CandidateListEntry }) {
  return (
    <>
      <span className="block font-semibold">{entry.bandLabel ?? entry.pair.band}</span>
      <span className="block text-xs text-ink-muted">{copy.candidateBandStatement}</span>
      {entry.pair.appliedCaps.map((cap) => (
        <span key={cap.signal} className="mt-1 block text-xs">
          {fill(copy.candidateCap, {
            signal: SIGNAL_LABELS[cap.signal],
            band: entry.capLabels[cap.capBand] ?? cap.capBand,
          })}
        </span>
      ))}
    </>
  );
}

function Coverage({ entry }: { entry: CandidateListEntry }) {
  return (
    <span className="tabular-nums">
      {fill(copy.candidateCoverageValue, { coverage: entry.pair.score.coverage })}
    </span>
  );
}

function LimitedInformation({ entry }: { entry: CandidateListEntry }) {
  return entry.pair.limitedInformation ? (
    <span className="font-semibold">{copy.candidateLimitedYes}</span>
  ) : (
    <span>{copy.candidateLimitedNo}</span>
  );
}

function lineText(item: CandidateSummaryItem, lines: readonly ExplanationLine[]): string {
  const stored = lines.find((line) => line.signal === item.signal && line.outcome === item.outcome);
  if (stored !== undefined) return stored.text;
  const points = item.contributionTenths / 10;
  return fill(copy.candidateContributionFallback, {
    signal: SIGNAL_LABELS[item.signal],
    outcome: item.outcome,
    points: points > 0 ? `+${String(points)}` : String(points),
  });
}

function Summary({ entry }: { entry: CandidateListEntry }) {
  const { pair, summary } = entry;
  const notes = pair.explanation.notes.filter(
    (note) => note !== PAIR_EXPLANATION_TEXT.notes.heuristicScore,
  );
  return (
    <div className={`space-y-2 ${BREAK}`}>
      {pair.conflictRetention && (
        <div className="rounded-control border border-warning-text/40 bg-warning-bg px-2 py-1 text-warning-text">
          <p className="font-semibold">{copy.candidateRetention}</p>
          {pair.retentionReason !== undefined && (
            <p>
              {copy.candidateRetentionReason} {pair.retentionReason.text}
            </p>
          )}
        </div>
      )}
      <div>
        <p className="font-semibold">{copy.candidatePositiveHeading}</p>
        {summary.largestPositive.length === 0 ? (
          <p>{copy.candidatePositiveNone}</p>
        ) : (
          <ul className="list-disc pl-5">
            {summary.largestPositive.map((item) => (
              <li key={item.signal}>{lineText(item, pair.explanation.supporting)}</li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <p className="font-semibold">{copy.candidateConflictsHeading}</p>
        {summary.conflicts.length === 0 ? (
          <p>{copy.candidateConflictsNone}</p>
        ) : (
          <ul className="list-disc pl-5">
            {summary.conflicts.map((item) => (
              <li key={item.signal}>{lineText(item, pair.explanation.conflicting.conflicts)}</li>
            ))}
          </ul>
        )}
      </div>
      {notes.map((note) => (
        <p key={note} className="text-sm text-ink-muted">
          {note}
        </p>
      ))}
    </div>
  );
}

function Disposition({ entry }: { entry: CandidateListEntry }) {
  const current = entry.currentDisposition;
  // A badge makes the review state easy to scan; the word is always visible text and the
  // tones avoid "good"/"bad" colours (Badge primitive rules).
  if (current === null) return <Badge>{copy.candidateNotYetReviewed}</Badge>;
  return (
    <>
      <Badge tone="brand">{current.disposition}</Badge>
      <span className="mt-1 block text-xs">{copy.labelHumanReviewDisposition}</span>
      <span className="block text-xs text-ink-muted">
        {fill(copy.candidateDispositionRecorded, { recordedAt: current.recordedAt })}
      </span>
    </>
  );
}

const VERSION_PART_TEXT: Record<VersionPart, string> = {
  configuration: copy.pairFreshnessPartConfiguration,
  screener: copy.pairFreshnessPartScreener,
  normalization: copy.pairFreshnessPartNormalization,
};

/** Freshness of one pair as text (design 5.12); never relies on colour. */
export function freshnessText(freshness: PairFreshness): string {
  if (freshness.kind === 'current') return copy.pairFreshnessCurrent;
  if (freshness.kind === 'cannot-be-established') return copy.pairFreshnessUnknown;
  return fill(copy.pairFreshnessHistorical, {
    parts: freshness.differing.map((part) => VERSION_PART_TEXT[part]).join(copy.pairFreshnessAnd),
  });
}

function Provenance({ entry }: { entry: CandidateListEntry }) {
  return (
    <>
      <RuleOutputLabel />
      <span className="mt-1 block text-sm font-medium" data-freshness={entry.freshness.kind}>
        {freshnessText(entry.freshness)}
      </span>
      <details className="mt-1 text-sm">
        <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-primary underline">
          {copy.candidateRunDetails}
        </summary>
        <span className={`block ${BREAK}`}>
          {fill(copy.candidateRunLabel, {
            runId: entry.run.screeningRunId,
            finishedAt: entry.pair.runFinishedAt,
            configurationVersion: entry.pair.configurationVersion,
            screenerVersion: entry.pair.screenerVersion,
          })}
        </span>
      </details>
    </>
  );
}

/** The primary action of a candidate: opens its Comparison_View (deadline UX fix). */
function ReviewAction({ entry, rank }: { entry: CandidateListEntry; rank: number }) {
  return (
    <Link
      to={comparisonPath(entry.pair.runId, entry.pair.pairKey)}
      className={`${buttonClasses('primary', { link: true })} whitespace-nowrap`}
    >
      {copy.candidateReviewComparison}
      <span className="sr-only"> ({fill(copy.candidateOpenComparison, { rank })})</span>
    </Link>
  );
}

interface Field {
  label: string;
  render: (entry: CandidateListEntry, rank: number) => ReactNode;
  className?: string;
}

const FIELDS: readonly Field[] = [
  // Column order (UX refinement F1): what a reviewer needs first (the records, the action,
  // the review state, the score and band) comes before the supporting rule-output detail,
  // so it is in view without scrolling sideways on a 1280 px screen. No column is removed.
  {
    label: copy.candidateColumnRecords,
    render: (e) => <Records entry={e} />,
    // Wide enough for a full Record_ID or Batch_ID on one line in small monospace text.
    className: 'min-w-96',
  },
  {
    label: copy.candidateColumnAction,
    render: (e, rank) => <ReviewAction entry={e} rank={rank} />,
  },
  {
    label: copy.candidateDisposition,
    render: (e) => <Disposition entry={e} />,
    className: 'min-w-36',
  },
  {
    label: copy.labelHeuristicSimilarityScore,
    render: (e) => <Score entry={e} />,
    className: 'min-w-32',
  },
  { label: copy.candidateBand, render: (e) => <Band entry={e} />, className: 'min-w-40' },
  {
    label: copy.candidateRelationship,
    render: (e) => RELATIONSHIP_TEXT[e.pair.relationship],
    className: 'min-w-32',
  },
  { label: copy.candidateCoverage, render: (e) => <Coverage entry={e} />, className: 'min-w-28' },
  {
    label: copy.candidateLimitedInformation,
    render: (e) => <LimitedInformation entry={e} />,
    className: 'min-w-32',
  },
  {
    label: copy.candidateColumnSummary,
    render: (e) => <Summary entry={e} />,
    className: 'min-w-80',
  },
  {
    label: copy.candidateColumnProvenance,
    render: (e) => <Provenance entry={e} />,
    className: 'min-w-60',
  },
];

/** Wide screens (768 CSS pixels and wider): one table row per pair. */
function CandidateTable({ rows }: { rows: readonly RankedRow[] }) {
  return (
    <div
      role="region"
      aria-label={copy.candidatesTableCaption}
      tabIndex={0}
      data-layout="table"
      className="hidden max-w-full overflow-x-auto rounded-card border border-slate-200 bg-white md:block"
    >
      <table className="min-w-full text-sm">
        <caption className="px-3 py-2 text-left font-semibold">
          {copy.candidatesTableCaption}
        </caption>
        <thead className="bg-surface">
          <tr>
            <th scope="col" className={CELL}>
              {copy.candidateColumnRank}
            </th>
            {FIELDS.map((field) => (
              <th key={field.label} scope="col" className={CELL}>
                {field.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ entry, rank }) => (
            <tr key={entry.pair.pairKey} className="border-t border-slate-200">
              <th scope="row" className={`${CELL} tabular-nums`}>
                {rank}
              </th>
              {FIELDS.map((field) => (
                <td key={field.label} className={`${CELL} ${field.className ?? ''}`}>
                  {field.render(entry, rank)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Narrow screens (below 768 CSS pixels): one card per pair, in ranking order. */
function CandidateCards({ rows }: { rows: readonly RankedRow[] }) {
  return (
    <ol
      aria-label={copy.candidatesCardListLabel}
      data-layout="cards"
      className="space-y-4 md:hidden"
    >
      {rows.map(({ entry, rank }) => (
        <CandidateCard key={entry.pair.pairKey} entry={entry} rank={rank} />
      ))}
    </ol>
  );
}

function CandidateCard({ entry, rank }: { entry: CandidateListEntry; rank: number }) {
  const headingId = useId();
  return (
    <li>
      <article
        aria-labelledby={headingId}
        className={`rounded-card border border-slate-200 bg-white p-4 text-sm ${BREAK}`}
      >
        <h2 id={headingId} className="mb-2 text-base font-semibold">
          {fill(copy.candidateCardHeading, { rank })}
        </h2>
        <dl className="space-y-3">
          {FIELDS.map((field) => (
            <div key={field.label}>
              <dt className="font-semibold text-ink-muted">{field.label}</dt>
              <dd className="min-w-0">{field.render(entry, rank)}</dd>
            </div>
          ))}
        </dl>
      </article>
    </li>
  );
}
