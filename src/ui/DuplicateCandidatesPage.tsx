import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { SIGNAL_LABELS } from '../core/config/index.ts';
import { scoreTenthsText } from '../core/decisions/index.ts';
import { PAIR_EXPLANATION_TEXT, type CandidateSummaryItem } from '../core/screening/index.ts';
import type { ExplanationLine, PairRelationship } from '../core/types.ts';
import type { StartFullScreeningRun } from '../services/browser-import-service.ts';
import type {
  CandidateListData,
  CandidateListEntry,
  CandidateReader,
  CandidateRecord,
} from '../services/candidate-reader.ts';
import type { ScreeningOutcome } from '../services/screening-service.ts';
import { formatCount } from '../services/screening-service.ts';
import { useAnnounce } from './announcer.ts';
import { SourceValueText, caseDetailPath } from './CasesPage.tsx';
import { comparisonPath } from './ComparisonPage.tsx';
import { copy } from './copy.ts';
import { RuleOutputLabel } from './labels.tsx';
import {
  isConfirmedWriter,
  readOnlyReasonText,
  useWriterState,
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
// Filters, search, and CSV export are later tasks.

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : whole,
  );
}

type Loaded<T> = { status: 'loading' } | { status: 'loaded'; value: T } | { status: 'failed' };

const BREAK = '[overflow-wrap:anywhere]';
const CELL = 'px-3 py-2 text-left align-top';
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

export function DuplicateCandidatesPage({
  writer,
  reader,
  startFullScreeningRun = null,
}: {
  writer: WriterStatusSource;
  reader: CandidateReader | null;
  startFullScreeningRun?: StartFullScreeningRun | null;
}) {
  // A new loader after each finished full run, so that the list shows the stored result.
  const [generation, setGeneration] = useState(0);
  return (
    <>
      <h1 className="mb-4 text-2xl font-semibold">{copy.navDuplicateCandidates}</h1>
      <ScientificStatement />
      <FullRunControl
        writer={writer}
        startFullScreeningRun={startFullScreeningRun}
        onFinished={() => setGeneration((g) => g + 1)}
      />
      {reader === null ? (
        <ProblemMessage text={copy.candidatesUnavailable} />
      ) : (
        <CandidateListLoader key={generation} reader={reader} />
      )}
    </>
  );
}

function ScientificStatement() {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="mb-6 max-w-prose rounded-card border border-warning-text/40 bg-warning-bg px-4 py-3 text-warning-text"
    >
      <h2 id={headingId} className="mb-2 font-semibold">
        {copy.candidatesStatementLabel}
      </h2>
      <ul className="list-disc space-y-1 pl-5">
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

function FullRunControl({
  writer,
  startFullScreeningRun,
  onFinished,
}: {
  writer: WriterStatusSource;
  startFullScreeningRun: StartFullScreeningRun | null;
  onFinished: () => void;
}) {
  const announce = useAnnounce();
  const writerState = useWriterState(writer);
  const confirmed = isConfirmedWriter(writerState);
  const [state, setState] = useState<RunState>({ kind: 'idle' });
  const [cancelling, setCancelling] = useState(false);
  const busyRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const lastProgressAnnounced = useRef<number | null>(null);
  const resultRef = useRef<HTMLParagraphElement>(null);
  const headingId = useId();
  const availabilityId = useId();
  const busy = state.kind === 'started' || state.kind === 'running';
  const problem =
    state.kind === 'refused' ||
    state.kind === 'incomplete' ||
    state.kind === 'cancelled' ||
    state.kind === 'failed';

  // A refused or failed run moves focus to its message (design 12.6).
  useLayoutEffect(() => {
    if (problem) resultRef.current?.focus();
  }, [problem, state]);

  let availability: string | null = null;
  if (startFullScreeningRun === null) availability = copy.fullRunServiceUnavailable;
  else if (writerState.phase === 'not-started' || writerState.phase === 'requesting')
    availability = copy.fullRunWriterPending;
  else if (!confirmed)
    availability = `${copy.fullRunReadOnly} ${copy.readOnlyReasonLabel} ${readOnlyReasonText(writerState.reason)}`;
  const canStart = availability === null && startFullScreeningRun !== null;

  async function start() {
    // Synchronous guard: a second activation before the re-render is ignored.
    if (busyRef.current || !canStart) return;
    busyRef.current = true;
    const controller = new AbortController();
    abortRef.current = controller;
    setCancelling(false);
    lastProgressAnnounced.current = null;
    setState({ kind: 'started', text: copy.fullRunRequested, evaluated: 0, expected: null });
    announce(copy.fullRunRequested);
    let final: Exclude<RunState, { kind: 'idle' | 'started' | 'running' }>;
    try {
      const outcome = await startFullScreeningRun({
        signal: controller.signal,
        onStatus: (status) => {
          if (status.kind === 'started') {
            const text = fill(copy.fullRunStarted, { expected: formatCount(status.expected) });
            setState({ kind: 'started', text, evaluated: 0, expected: status.expected });
            announce(text);
          } else if (status.kind === 'progress') {
            setState({
              kind: 'running',
              text: status.text,
              evaluated: status.evaluated,
              expected: status.expected,
            });
            const now = Date.now();
            const last = lastProgressAnnounced.current;
            if (last === null || now - last >= PROGRESS_ANNOUNCE_MS) {
              lastProgressAnnounced.current = now;
              announce(status.text);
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
    if (final.kind !== 'refused') onFinished();
  }

  function cancel() {
    const controller = abortRef.current;
    if (controller === null || controller.signal.aborted) return;
    controller.abort();
    setCancelling(true);
    announce(copy.screeningCancelRequested);
  }

  return (
    <section
      aria-labelledby={headingId}
      className="mb-6 max-w-prose rounded-card border border-slate-200 bg-white p-4"
    >
      <h2 id={headingId} className="mb-2 text-lg font-semibold">
        {copy.fullRunHeading}
      </h2>
      <p className="mb-3">{copy.fullRunIntro}</p>
      {availability !== null && (
        <p id={availabilityId} className="mb-3 font-medium">
          {availability}
        </p>
      )}
      <button
        type="button"
        disabled={!canStart || busy}
        aria-describedby={availability !== null ? availabilityId : undefined}
        onClick={() => void start()}
        className="min-h-11 min-w-11 rounded-control bg-primary px-6 py-2 font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-400"
      >
        {copy.startFullScreeningRun}
      </button>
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

// ---------------------------------------------------------------------------------------
// Candidate list
// ---------------------------------------------------------------------------------------

function CandidateListLoader({ reader }: { reader: CandidateReader }) {
  const [state, setState] = useState<Loaded<CandidateListData>>({ status: 'loading' });
  useEffect(() => {
    let active = true;
    Promise.resolve()
      .then(() => reader.listCandidates())
      .then(
        (value) => {
          if (active) setState({ status: 'loaded', value });
        },
        () => {
          // The error is not shown or kept: it could contain stored content.
          if (active) setState({ status: 'failed' });
        },
      );
    return () => {
      active = false;
    };
  }, [reader]);

  if (state.status === 'loading') return <p aria-busy="true">{copy.candidatesLoading}</p>;
  if (state.status === 'failed') return <ProblemMessage text={copy.candidatesReadFailed} />;
  return <CandidateList data={state.value} />;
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
  const attempt =
    data.latestAttempt === 'failed'
      ? copy.candidatesAttemptFailed
      : data.latestAttempt === 'unfinished'
        ? copy.candidatesAttemptUnfinished
        : null;
  const latest = data.latestRun;
  return (
    <>
      {attempt !== null && <p className={NOTICE}>{attempt}</p>}
      {latest === null ? (
        <p className="max-w-prose rounded-card border border-slate-200 bg-white px-4 py-3">
          {copy.candidatesNoRun}
        </p>
      ) : (
        <>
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
          {data.entries.length === 0 ? (
            <p className="max-w-prose rounded-card border border-slate-200 bg-white px-4 py-3 font-medium">
              {data.unscreenedCount === 0
                ? copy.candidatesEmptyCompleted
                : fill(copy.candidatesEmptyIncomplete, {
                    count: formatCount(data.unscreenedCount),
                  })}
            </p>
          ) : (
            <RankedCandidates data={data} />
          )}
        </>
      )}
    </>
  );
}

function RankedCandidates({ data }: { data: CandidateListData }) {
  const { entries } = data;
  const firstRun = entries[0]?.run.screeningRunId ?? '';
  return (
    <>
      {data.unscreenedCount > 0 && (
        <p className={NOTICE}>
          {fill(copy.candidatesUnscreenedNotice, { count: formatCount(data.unscreenedCount) })}
        </p>
      )}
      {data.mixedOrEarlierVersions && <p className={NOTICE}>{copy.candidatesVersionsNotice}</p>}
      <p className={`mb-2 max-w-prose ${BREAK}`}>
        {data.runsShown === 1
          ? fill(copy.candidatesFromOneRun, { count: entries.length, runId: firstRun })
          : fill(copy.candidatesFromSeveralRuns, { count: entries.length, runs: data.runsShown })}
      </p>
      <p className="mb-4 max-w-prose text-sm text-ink-muted">{copy.candidatesOrderNote}</p>
      <CandidateTable entries={entries} />
      <CandidateCards entries={entries} />
    </>
  );
}

// ---------------------------------------------------------------------------------------
// Fields shared by the table rows and the cards
// ---------------------------------------------------------------------------------------

function RecordBlock({ record, label }: { record: CandidateRecord; label: string }) {
  return (
    <div className="mb-2 last:mb-0">
      <p className="font-semibold">{label}</p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2">
        <dt className="text-ink-muted">{copy.candidateRecordId}</dt>
        <dd className="min-w-0 font-mono break-all">
          {record.found ? (
            <Link to={caseDetailPath(record.recordId)} className="text-primary underline">
              {record.recordId}
            </Link>
          ) : (
            record.recordId
          )}
        </dd>
        <dt className="text-ink-muted">{copy.candidateCaseReference}</dt>
        <dd className="min-w-0">
          {record.caseReference === null ? (
            copy.candidateRecordMissing
          ) : (
            <SourceValueText value={record.caseReference} />
          )}
        </dd>
        <dt className="text-ink-muted">{copy.candidateBatchId}</dt>
        <dd className="min-w-0 font-mono break-all">{record.batchId ?? copy.caseBatchUnknown}</dd>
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
      <span className="block text-sm text-ink-muted">{copy.candidateScoreStatement}</span>
    </>
  );
}

function Band({ entry }: { entry: CandidateListEntry }) {
  return (
    <>
      <span className="block font-semibold">{entry.bandLabel ?? entry.pair.band}</span>
      <span className="block text-sm text-ink-muted">{copy.candidateBandStatement}</span>
      {entry.pair.appliedCaps.map((cap) => (
        <span key={cap.signal} className="mt-1 block text-sm">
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
  if (current === null) return <span>{copy.candidateNotYetReviewed}</span>;
  return (
    <>
      <span className="block font-semibold">{current.disposition}</span>
      <span className="block text-sm">{copy.labelHumanReviewDisposition}</span>
      <span className="block text-sm text-ink-muted">
        {fill(copy.candidateDispositionRecorded, { recordedAt: current.recordedAt })}
      </span>
    </>
  );
}

function Provenance({ entry, rank }: { entry: CandidateListEntry; rank: number }) {
  return (
    <>
      <RuleOutputLabel />
      <span className={`mt-1 block text-sm ${BREAK}`}>
        {fill(copy.candidateRunLabel, {
          runId: entry.run.screeningRunId,
          finishedAt: entry.pair.runFinishedAt,
          configurationVersion: entry.pair.configurationVersion,
          screenerVersion: entry.pair.screenerVersion,
        })}
      </span>
      <Link
        to={comparisonPath(entry.pair.runId, entry.pair.pairKey)}
        className="mt-1 inline-flex min-h-11 items-center font-semibold text-primary underline"
      >
        {fill(copy.candidateOpenComparison, { rank })}
      </Link>
    </>
  );
}

interface Field {
  label: string;
  render: (entry: CandidateListEntry, rank: number) => ReactNode;
  className?: string;
}

const FIELDS: readonly Field[] = [
  {
    label: copy.candidateColumnRecords,
    render: (e) => <Records entry={e} />,
    className: 'min-w-72',
  },
  {
    label: copy.candidateRelationship,
    render: (e) => RELATIONSHIP_TEXT[e.pair.relationship],
    className: 'min-w-32',
  },
  {
    label: copy.labelHeuristicSimilarityScore,
    render: (e) => <Score entry={e} />,
    className: 'min-w-36',
  },
  { label: copy.candidateBand, render: (e) => <Band entry={e} />, className: 'min-w-44' },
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
    label: copy.candidateDisposition,
    render: (e) => <Disposition entry={e} />,
    className: 'min-w-36',
  },
  {
    label: copy.candidateColumnProvenance,
    render: (e, rank) => <Provenance entry={e} rank={rank} />,
    className: 'min-w-60',
  },
];

/** Wide screens (768 CSS pixels and wider): one table row per pair. */
function CandidateTable({ entries }: { entries: CandidateListEntry[] }) {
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
          {entries.map((entry, index) => (
            <tr key={entry.pair.pairKey} className="border-t border-slate-200">
              <th scope="row" className={`${CELL} tabular-nums`}>
                {index + 1}
              </th>
              {FIELDS.map((field) => (
                <td key={field.label} className={`${CELL} ${field.className ?? ''}`}>
                  {field.render(entry, index + 1)}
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
function CandidateCards({ entries }: { entries: CandidateListEntry[] }) {
  return (
    <ol
      aria-label={copy.candidatesCardListLabel}
      data-layout="cards"
      className="space-y-4 md:hidden"
    >
      {entries.map((entry, index) => (
        <CandidateCard key={entry.pair.pairKey} entry={entry} rank={index + 1} />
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
