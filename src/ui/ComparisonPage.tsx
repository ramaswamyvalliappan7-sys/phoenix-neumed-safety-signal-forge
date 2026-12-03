import { Fragment, useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { SIGNAL_IDS, SIGNAL_LABELS } from '../core/config/index.ts';
import { scoreTenthsText } from '../core/decisions/index.ts';
import { PAIR_EXPLANATION_TEXT, pointsText } from '../core/screening/index.ts';
import type {
  AgeDerivation,
  ExplanationLine,
  ItemPairing,
  PairKey,
  ScreeningRunId,
  SignalId,
  SignalResult,
  SourceFieldInput,
  SourceValue,
  StoredCandidatePair,
} from '../core/types.ts';
import type { SubmitDisposition } from '../services/browser-import-service.ts';
import type {
  ComparisonData,
  ComparisonReader,
  ComparisonRecord,
} from '../services/comparison-reader.ts';
import { SourceValueText, caseDetailPath } from './CasesPage.tsx';
import { HumanReviewSection } from './ComparisonReview.tsx';
import { METHOD_LABELS, OUTCOME_LABELS, RELATIONSHIP_LABELS } from './comparison-labels.ts';
import { Button } from './components/Button.tsx';
import { copy } from './copy.ts';
import { RuleOutputLabel, SourceDataLabel } from './labels.tsx';
import { OutcomeBadge } from './OutcomeBadge.tsx';
import type { WriterStatusSource } from './StatusBar.tsx';

// Comparison_View (task 11.5; design 5.9, 5.12, 7, 12.5, 12.6, 13; ADS-4.7, ADS-9.1 to
// ADS-9.4, ADS-9.6 to ADS-9.9, ADS-10.1, ADS-10.3, ADS-10.6, ADS-11.6, ADS-13.2, ADS-13.3,
// ADS-13.5, ADS-14.7).
//
// One stored Candidate_Pair, identified by its Screening_Run_ID and Pair_Key (never by
// Case_References), read through the read-only ComparisonReader, so the view works in a
// Writer_Tab and a Read_Only_Tab. Everything is shown as stored: the nine SignalResults,
// the Field_Contributions, the score, band, caps, and the Pair_Explanation are rule output
// of that run and are never computed again here. Whether the result is the current one is
// stated in words; an earlier result is labelled as earlier and keeps its own run and
// versions. Sections follow design 12.5: header, "Source data", "Rule output", "AI
// suggestion: Not available in this version", "Human review disposition (duplicate
// screening)", "Final medical assessment: Not available in this version". There is no
// control that generates an AI summary or records a final medical assessment.
// Every value from a case is rendered as a React text node, never as markup (design 12.6).

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : whole,
  );
}

/** The hash route of the Comparison_View of one stored result (Screening_Run_ID, Pair_Key). */
export function comparisonPath(runId: ScreeningRunId, pairKey: PairKey): string {
  return `/duplicate-candidates/${encodeURIComponent(runId)}/${encodeURIComponent(pairKey)}`;
}

type Loaded<T> = { status: 'loading' } | { status: 'loaded'; value: T } | { status: 'failed' };

const TEXT_WRAP = 'whitespace-pre-wrap [overflow-wrap:anywhere]';
const BREAK = '[overflow-wrap:anywhere]';
const CELL = 'px-3 py-2 text-left align-top';
const NOTICE =
  'mb-4 max-w-prose rounded-card border border-warning-text/40 bg-warning-bg px-4 py-3 text-warning-text';
const TAG =
  'ml-1 inline-block rounded-control border border-slate-400 px-1.5 text-sm font-medium text-ink-muted';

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

function BackToList() {
  return (
    <p className="mb-2">
      <Link
        to="/duplicate-candidates"
        className="inline-flex min-h-11 items-center text-primary underline"
      >
        {copy.comparisonBackToList}
      </Link>
    </p>
  );
}

// ---------------------------------------------------------------------------------------
// Page and loader
// ---------------------------------------------------------------------------------------

export function ComparisonPage({
  writer,
  reader,
  submitDisposition = null,
}: {
  writer: WriterStatusSource;
  reader: ComparisonReader | null;
  submitDisposition?: SubmitDisposition | null;
}) {
  const { runId = '', pairKey = '' } = useParams();
  return (
    <>
      <BackToList />
      <h1 className="mb-4 text-2xl font-semibold">{copy.comparisonHeading}</h1>
      {reader === null ? (
        <ProblemMessage text={copy.comparisonUnavailable} />
      ) : (
        // A new loader per stored result, so another pair never shows the previous one.
        <ComparisonLoader
          key={`${runId}#${pairKey}`}
          reader={reader}
          runId={runId}
          pairKey={pairKey}
          writer={writer}
          submitDisposition={submitDisposition}
        />
      )}
    </>
  );
}

function ComparisonLoader({
  reader,
  runId,
  pairKey,
  writer,
  submitDisposition,
}: {
  reader: ComparisonReader;
  runId: string;
  pairKey: string;
  writer: WriterStatusSource;
  submitDisposition: SubmitDisposition | null;
}) {
  const [state, setState] = useState<Loaded<ComparisonData | null>>({ status: 'loading' });
  const [reloadFailed, setReloadFailed] = useState(false);
  const active = useRef(true);

  useEffect(() => {
    active.current = true;
    Promise.resolve()
      .then(() => reader.getComparison(runId, pairKey))
      .then(
        (value) => {
          if (active.current) setState({ status: 'loaded', value });
        },
        () => {
          // The error is not shown or kept: it could contain stored content.
          if (active.current) setState({ status: 'failed' });
        },
      );
    return () => {
      active.current = false;
    };
  }, [reader, runId, pairKey]);

  // After a committed disposition: read the stored result and its history again, so the
  // new Decision_Entry and the Current_Disposition come from storage, not from the form.
  const refresh = useCallback(() => {
    Promise.resolve()
      .then(() => reader.getComparison(runId, pairKey))
      .then(
        (value) => {
          if (!active.current) return;
          setReloadFailed(false);
          setState({ status: 'loaded', value });
        },
        () => {
          if (active.current) setReloadFailed(true);
        },
      );
  }, [reader, runId, pairKey]);

  if (state.status === 'loading') return <p aria-busy="true">{copy.comparisonLoading}</p>;
  if (state.status === 'failed') return <ProblemMessage text={copy.comparisonReadFailed} />;
  if (state.value === null) {
    return (
      <section aria-labelledby="comparison-not-found" className="max-w-prose">
        <h2 id="comparison-not-found" className="mb-2 text-xl font-semibold">
          {copy.comparisonNotFoundHeading}
        </h2>
        <p>{copy.comparisonNotFoundBody}</p>
      </section>
    );
  }
  return (
    <ComparisonView
      data={state.value}
      review={
        <HumanReviewSection
          data={state.value}
          writer={writer}
          submitDisposition={submitDisposition}
          onSaved={refresh}
          reloadFailed={reloadFailed}
        />
      }
    />
  );
}

// ---------------------------------------------------------------------------------------
// The view (header and sections)
// ---------------------------------------------------------------------------------------

function CurrencyNotice({ data }: { data: ComparisonData }) {
  const runId = data.pair.runId;
  switch (data.currency) {
    case 'current':
      return (
        <p data-currency="current" className="mb-4 max-w-prose font-medium">
          {copy.comparisonCurrent}
        </p>
      );
    case 'superseded':
      return (
        <p data-currency="superseded" className={NOTICE}>
          {fill(copy.comparisonSuperseded, {
            latestRunId: data.latestComparingRunId ?? '',
            runId,
          })}
        </p>
      );
    case 'not-listed':
      return (
        <p data-currency="not-listed" className={NOTICE}>
          {fill(copy.comparisonNotListed, { runId })}
        </p>
      );
    default:
      return (
        <p data-currency="scope-unverified" className={NOTICE}>
          {fill(copy.comparisonScopeUnverified, { runId })}
        </p>
      );
  }
}

/** The content of one comparison; `review` is the Human review disposition section. */
export function ComparisonView({ data, review }: { data: ComparisonData; review: ReactNode }) {
  const id = useId();
  const ids = {
    records: `${id}-records`,
    source: `${id}-source`,
    rule: `${id}-rule`,
    ai: `${id}-ai`,
    final: `${id}-final`,
    review: `${id}-review`,
  };
  const [a, b] = data.records;
  // Jump links (deadline UX fix): move to a section and put keyboard focus on it.
  const jump = (targetId: string) => {
    const target = document.getElementById(targetId);
    if (target === null) return;
    if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'start' });
    target.focus();
  };
  return (
    <>
      <p className="mb-3 max-w-prose">{copy.comparisonIntro}</p>
      <div role="group" aria-label={copy.comparisonJumpLabel} className="mb-4 flex flex-wrap gap-2">
        <Button onClick={() => jump(ids.review)}>{copy.comparisonJumpReview}</Button>
        <Button variant="secondary" onClick={() => jump(ids.rule)}>
          {copy.comparisonJumpEvidence}
        </Button>
      </div>
      <CurrencyNotice data={data} />

      <section aria-labelledby={ids.records} className="mb-8">
        <h2 id={ids.records} className="mb-3 text-xl font-semibold">
          {copy.comparisonRecordsHeading}
        </h2>
        <div className="mb-4 grid grid-cols-1 gap-4 md:grid-cols-2">
          <RecordHeader
            record={a}
            label={copy.comparisonRecordA}
            linkText={copy.comparisonOpenCaseA}
            accent="border-t-brand-700"
          />
          <RecordHeader
            record={b}
            label={copy.comparisonRecordB}
            linkText={copy.comparisonOpenCaseB}
            accent="border-t-ink-muted"
          />
        </div>
        <EvidenceOverview pair={data.pair} />
        <PairSummary data={data} />
      </section>

      {/* The human review disposition sits directly after the two records, before the long
          evidence sections (deadline UX fix). All evidence stays on this page, unchanged. */}
      <div id={ids.review} tabIndex={-1} className="scroll-mt-4">
        {review}
      </div>

      <section aria-labelledby={ids.source} className="mb-8">
        <h2 id={ids.source} className="mb-2 text-xl font-semibold">
          {copy.labelSourceData}
        </h2>
        <p className="mb-3 max-w-prose text-sm text-ink-muted">{copy.comparisonSourceIntro}</p>
        <div className="space-y-3">
          <NarrativePanel record={a} summary={copy.comparisonNarrativeA} />
          <NarrativePanel record={b} summary={copy.comparisonNarrativeB} />
        </div>
      </section>

      <section
        id={ids.rule}
        tabIndex={-1}
        aria-labelledby={`${ids.rule}-heading`}
        className="mb-8 scroll-mt-4"
      >
        <h2 id={`${ids.rule}-heading`} className="mb-2 text-xl font-semibold">
          {copy.labelRuleOutput}
        </h2>
        <p className="mb-3">
          <RuleOutputLabel />
        </p>
        <SignalComparison pair={data.pair} ageDerivations={data.ageDerivations} />
        <PairExplanationView data={data} />
      </section>

      <section
        aria-labelledby={ids.ai}
        className="mb-8 max-w-prose rounded-card border-2 border-dashed border-slate-400 px-4 py-3"
      >
        <h2 id={ids.ai} className="text-lg font-semibold">
          {copy.labelAiSuggestionNotAvailable}
        </h2>
      </section>

      <section
        aria-labelledby={ids.final}
        className="mb-6 max-w-prose rounded-card border-2 border-dashed border-slate-400 px-4 py-3"
      >
        <h2 id={ids.final} className="text-lg font-semibold">
          {copy.labelFinalMedicalAssessmentNotAvailable}
        </h2>
      </section>
    </>
  );
}

function RecordHeader({
  record,
  label,
  linkText,
  accent,
}: {
  record: ComparisonRecord;
  label: string;
  linkText: string;
  /** Top-border colour class that tells Record A from Record B (the label stays the text). */
  accent: string;
}) {
  const headingId = useId();
  const stored = record.stored;
  return (
    <article
      aria-labelledby={headingId}
      className={`rounded-card border border-t-4 border-slate-200 bg-white p-4 ${accent} ${BREAK}`}
    >
      <h3 id={headingId} className="mb-2 text-lg font-semibold">
        {label}
      </h3>
      <dl className="grid grid-cols-1 gap-x-3 gap-y-1 sm:grid-cols-[max-content_minmax(0,1fr)]">
        <dt className="font-semibold">{copy.candidateRecordId}</dt>
        <dd className="min-w-0 font-mono break-all">{record.recordId}</dd>
        {stored !== null && (
          <>
            <dt className="font-semibold">{copy.candidateCaseReference}</dt>
            <dd className="min-w-0 font-semibold">
              <SourceValueText value={stored.caseReference} />
            </dd>
            <dt className="font-semibold">{copy.candidateBatchId}</dt>
            <dd className="min-w-0 font-mono break-all">
              {stored.batchId ?? copy.caseBatchUnknown}
            </dd>
            <dt className="font-semibold">{copy.comparisonImportedAt}</dt>
            <dd className="min-w-0 tabular-nums break-all">
              {stored.importedAt ?? copy.comparisonImportTimeUnknown}
            </dd>
          </>
        )}
      </dl>
      {stored === null ? (
        <p className="mt-2 font-medium text-error-text">{copy.comparisonRecordMissing}</p>
      ) : (
        <Link
          to={caseDetailPath(record.recordId)}
          className="mt-2 inline-flex min-h-11 items-center text-primary underline"
        >
          {linkText}
        </Link>
      )}
    </article>
  );
}

function PairSummary({ data }: { data: ComparisonData }) {
  const { pair, run } = data;
  const labels = data.bandLabels[pair.configurationVersion] ?? {};
  const headingId = useId();
  const row = 'grid grid-cols-1 gap-x-3 sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]';
  return (
    <section
      aria-labelledby={headingId}
      className={`rounded-card border border-slate-200 bg-white p-4 ${BREAK}`}
    >
      <h3 id={headingId} className="mb-2 text-lg font-semibold">
        {copy.comparisonPairSummaryHeading}
      </h3>
      <dl className="space-y-2" data-pair-summary>
        <div className={row}>
          <dt className="font-semibold">{copy.comparisonPairKey}</dt>
          <dd className="font-mono break-all">{pair.pairKey}</dd>
        </div>
        <div className={row}>
          <dt className="font-semibold">{copy.labelHeuristicSimilarityScore}</dt>
          <dd>
            <span className="block font-semibold tabular-nums">
              {fill(copy.candidateScoreValue, {
                score: scoreTenthsText(pair.score.similarityTenths),
              })}
            </span>
            <span className="block text-sm text-ink-muted">{copy.candidateScoreStatement}</span>
          </dd>
        </div>
        <div className={row}>
          <dt className="font-semibold">{copy.candidateBand}</dt>
          <dd>
            <span className="block font-semibold">{labels[pair.band] ?? pair.band}</span>
            <span className="block text-sm text-ink-muted">{copy.candidateBandStatement}</span>
            {pair.appliedCaps.map((cap) => (
              <span key={cap.signal} className="mt-1 block text-sm">
                {fill(copy.candidateCap, {
                  signal: SIGNAL_LABELS[cap.signal],
                  band: labels[cap.capBand] ?? cap.capBand,
                })}
              </span>
            ))}
          </dd>
        </div>
        <div className={row}>
          <dt className="font-semibold">{copy.candidateCoverage}</dt>
          <dd className="tabular-nums">
            {fill(copy.candidateCoverageValue, { coverage: pair.score.coverage })}
          </dd>
        </div>
        <div className={row}>
          <dt className="font-semibold">{copy.candidateLimitedInformation}</dt>
          <dd>{pair.limitedInformation ? copy.candidateLimitedYes : copy.candidateLimitedNo}</dd>
        </div>
        <div className={row}>
          <dt className="font-semibold">{copy.candidateRelationship}</dt>
          <dd>{RELATIONSHIP_LABELS[pair.relationship]}</dd>
        </div>
        {pair.conflictRetention && (
          <div className={row}>
            <dt className="font-semibold">{copy.candidateRetention}</dt>
            <dd>
              {pair.retentionReason !== undefined &&
                `${copy.candidateRetentionReason} ${pair.retentionReason.text}`}
            </dd>
          </div>
        )}
        <div className={row}>
          <dt className="font-semibold">{copy.comparisonScreeningRun}</dt>
          <dd>
            <span className="block font-mono break-all">{pair.runId}</span>
            <span className="block text-sm text-ink-muted">
              {fill(copy.comparisonRunFinished, { finishedAt: run.finishedAt })}
            </span>
          </dd>
        </div>
        <div className={row}>
          <dt className="font-semibold">{copy.comparisonConfigurationVersion}</dt>
          <dd className="font-mono break-all">{pair.configurationVersion}</dd>
        </div>
        <div className={row}>
          <dt className="font-semibold">{copy.comparisonVersions}</dt>
          <dd>
            {fill(copy.comparisonVersionsValue, {
              screenerVersion: pair.screenerVersion,
              normalizationVersion: pair.normalizationVersion,
            })}
          </dd>
        </div>
      </dl>
    </section>
  );
}

// ---------------------------------------------------------------------------------------
// Evidence overview (UX refinement F2): the nine stored signals in one compact table near
// the top, so the reviewer sees the evidence before the disposition form. It repeats stored
// values only (source values, Signal_Outcome, points); nothing is computed again, and the
// full signal-by-signal evidence with methods and Comparison_Values stays below, unchanged.
// ---------------------------------------------------------------------------------------

/** The stored source values of one side of a signal as one line of text. */
function overviewValues(fields: readonly SourceFieldInput[]): string {
  if (fields.length === 0) return copy.comparisonValueBlank;
  return fields
    .map((field) =>
      field.absent === 'blank'
        ? copy.comparisonValueBlank
        : field.absent === 'redacted'
          ? copy.comparisonValueRedacted
          : field.sourceText,
    )
    .join('; ');
}

function EvidenceOverview({ pair }: { pair: StoredCandidatePair }) {
  const headingId = useId();
  const rows = signalRows(pair);
  return (
    <section
      aria-labelledby={headingId}
      data-evidence-overview
      className="mb-4 rounded-card border border-slate-200 bg-white p-4"
    >
      <h3 id={headingId} className="mb-1 text-lg font-semibold">
        {copy.comparisonOverviewHeading}
      </h3>
      <p className="mb-3 max-w-prose text-sm text-ink-muted">{copy.comparisonOverviewIntro}</p>
      <div
        role="region"
        aria-label={copy.comparisonOverviewCaption}
        tabIndex={0}
        className="max-w-full overflow-x-auto"
      >
        <table className="min-w-full text-sm">
          <caption className="sr-only">{copy.comparisonOverviewCaption}</caption>
          <thead className="bg-surface">
            <tr>
              <th scope="col" className={CELL}>
                {copy.comparisonColumnSignal}
              </th>
              <th scope="col" className={`${CELL} hidden md:table-cell`}>
                {copy.comparisonRecordA}
              </th>
              <th scope="col" className={`${CELL} hidden md:table-cell`}>
                {copy.comparisonRecordB}
              </th>
              <th scope="col" className={CELL}>
                {copy.comparisonColumnOutcome}
              </th>
              <th scope="col" className={`${CELL} text-right`}>
                {copy.comparisonColumnPoints}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.signal}
                data-overview-signal={row.signal}
                className="border-t border-slate-200"
              >
                <th scope="row" className={`${CELL} min-w-32 font-semibold`}>
                  {SIGNAL_LABELS[row.signal]}
                </th>
                {row.result === undefined ? (
                  <td colSpan={4} className={CELL}>
                    {copy.comparisonSignalMissing}
                  </td>
                ) : (
                  <>
                    <td className={`${CELL} hidden md:table-cell ${TEXT_WRAP}`}>
                      {overviewValues(row.result.sourceFieldsA)}
                    </td>
                    <td className={`${CELL} hidden md:table-cell ${TEXT_WRAP}`}>
                      {overviewValues(row.result.sourceFieldsB)}
                    </td>
                    <td className={`${CELL} whitespace-nowrap`}>
                      <OutcomeBadge outcome={row.result.outcome} showCode={false} />
                    </td>
                    <td className={`${CELL} text-right whitespace-nowrap`}>
                      <Points tenths={row.tenths} />
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------
// Source data
// ---------------------------------------------------------------------------------------

/** A stored Source_Data value with the Comparison_View representations of ADS-9.4. */
function ComparisonSourceValue({ value }: { value: SourceValue }) {
  if (value.blank)
    return <span className="italic text-ink-muted">{copy.comparisonValueBlank}</span>;
  if (value.redacted) return <span className="font-medium">{copy.comparisonValueRedacted}</span>;
  return (
    <>
      <span className={TEXT_WRAP}>{value.text}</span>
      {value.explicitUnknown && <span className={TAG}>{copy.comparisonValueStatedUnknown}</span>}
    </>
  );
}

function NarrativePanel({ record, summary }: { record: ComparisonRecord; summary: string }) {
  return (
    <details className="rounded-card border border-slate-200 bg-white">
      <summary className="flex min-h-11 cursor-pointer items-center px-4 py-2 font-semibold">
        {summary}
      </summary>
      <div className="border-t border-slate-200 px-4 py-3" data-narrative={record.recordId}>
        <p className="mb-2">
          <SourceDataLabel />
        </p>
        <p className="max-w-prose">
          {record.stored === null ? (
            copy.comparisonRecordMissing
          ) : (
            <ComparisonSourceValue value={record.stored.source.narrative} />
          )}
        </p>
      </div>
    </details>
  );
}

// ---------------------------------------------------------------------------------------
// Signal-by-signal comparison (rule output)
// ---------------------------------------------------------------------------------------

function signedPoints(tenths: number): string {
  return fill(copy.comparisonPointsValue, {
    points: tenths > 0 ? `+${pointsText(tenths)}` : pointsText(tenths),
  });
}

/** One stored source field (or list position) with its own state (ADS-9.4). */
function FieldValue({ field }: { field: SourceFieldInput }) {
  switch (field.absent) {
    case 'blank':
      return <span className="italic text-ink-muted">{copy.comparisonValueBlank}</span>;
    case 'redacted':
      return <span className="font-medium">{copy.comparisonValueRedacted}</span>;
    case 'stated-unknown':
      return (
        <>
          <span className={TEXT_WRAP}>{field.sourceText}</span>
          <span className={TAG}>{copy.comparisonValueStatedUnknown}</span>
        </>
      );
    case 'not-comparable':
      return (
        <>
          <span className={TEXT_WRAP}>{field.sourceText}</span>
          <span className={TAG}>{copy.comparisonValueNotComparable}</span>
        </>
      );
    default:
      return <span className={TEXT_WRAP}>{field.sourceText}</span>;
  }
}

function SourceFields({ fields }: { fields: readonly SourceFieldInput[] }) {
  if (fields.length === 0) {
    return <span className="italic text-ink-muted">{copy.comparisonValueBlank}</span>;
  }
  return (
    <ul className="space-y-1">
      {fields.map((field) => (
        <li key={field.field}>
          <span className="block font-mono text-xs text-ink-muted">{field.field}</span>
          <FieldValue field={field} />
        </li>
      ))}
    </ul>
  );
}

function ComparisonValues({ result }: { result: SignalResult }) {
  const value = (text: string) =>
    text === '' ? (
      <span className="italic text-ink-muted">{copy.comparisonValueNone}</span>
    ) : (
      <span className={TEXT_WRAP}>{text}</span>
    );
  return (
    <>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2">
        <dt className="font-semibold">{copy.comparisonValueA}</dt>
        <dd className="min-w-0">{value(result.comparisonA)}</dd>
        <dt className="font-semibold">{copy.comparisonValueB}</dt>
        <dd className="min-w-0">{value(result.comparisonB)}</dd>
      </dl>
      <p className="mt-1 text-sm text-ink-muted">
        {fill(copy.comparisonMethod, {
          method: `${METHOD_LABELS[result.method]} (${result.method})`,
        })}
      </p>
    </>
  );
}

function explanationLines(pair: StoredCandidatePair): ExplanationLine[] {
  const e = pair.explanation;
  return [
    ...e.supporting,
    ...e.conflicting.conflicts,
    ...e.conflicting.differences,
    ...e.notCompared,
  ];
}

function Outcome({ result, line }: { result: SignalResult; line: ExplanationLine | undefined }) {
  return (
    <>
      <OutcomeBadge outcome={result.outcome} />
      {line !== undefined && <span className="mt-1 block text-sm">{line.text}</span>}
      {result.incompleteEvidence === true && (
        <span className="mt-1 block text-sm text-ink-muted">
          {copy.comparisonIncompleteEvidence}
        </span>
      )}
    </>
  );
}

interface SignalRow {
  signal: SignalId;
  result: SignalResult | undefined;
  line: ExplanationLine | undefined;
  tenths: number | undefined;
}

function signalRows(pair: StoredCandidatePair): SignalRow[] {
  const lines = explanationLines(pair);
  return SIGNAL_IDS.map((signal) => ({
    signal,
    result: pair.signals.find((r) => r.signal === signal),
    line: lines.find((l) => l.signal === signal),
    tenths: pair.score.contributionsTenths[signal],
  }));
}

function Points({ tenths }: { tenths: number | undefined }) {
  return (
    <span className="font-semibold tabular-nums">
      {tenths === undefined ? copy.comparisonSignalMissing : signedPoints(tenths)}
    </span>
  );
}

function SignalComparison({
  pair,
  ageDerivations,
}: {
  pair: StoredCandidatePair;
  ageDerivations: readonly (AgeDerivation | null)[];
}) {
  const headingId = useId();
  const rows = signalRows(pair);
  return (
    <section aria-labelledby={headingId} className="mb-6">
      <h3 id={headingId} className="mb-2 text-lg font-semibold">
        {copy.comparisonSignalsHeading}
      </h3>
      <p className="mb-3 max-w-prose text-sm text-ink-muted">{copy.comparisonSignalsIntro}</p>

      {/* Wide screens (768 CSS pixels and wider): one table row per signal. */}
      <div
        role="region"
        aria-label={copy.comparisonSignalsCaption}
        tabIndex={0}
        data-layout="table"
        className="hidden max-w-full overflow-x-auto rounded-card border border-slate-200 bg-white md:block"
      >
        <table className="min-w-full text-sm">
          <caption className="px-3 py-2 text-left font-semibold">
            {copy.comparisonSignalsCaption}
          </caption>
          <thead className="bg-surface">
            <tr>
              <th scope="col" className={CELL}>
                {copy.comparisonColumnSignal}
              </th>
              <th scope="col" className={CELL}>
                {copy.comparisonColumnSourceA}
              </th>
              <th scope="col" className={CELL}>
                {copy.comparisonColumnSourceB}
              </th>
              <th scope="col" className={CELL}>
                {copy.comparisonColumnComparisonValues}
              </th>
              <th scope="col" className={CELL}>
                {copy.comparisonColumnOutcome}
              </th>
              <th scope="col" className={CELL}>
                {copy.comparisonColumnPoints}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Fragment key={row.signal}>
                <tr data-signal={row.signal} className="border-t border-slate-200">
                  <th scope="row" className={`${CELL} min-w-28 bg-subtle font-semibold`}>
                    {SIGNAL_LABELS[row.signal]}
                  </th>
                  {row.result === undefined ? (
                    <td colSpan={5} className={CELL}>
                      {copy.comparisonSignalMissing}
                    </td>
                  ) : (
                    <>
                      <td className={`${CELL} min-w-44`}>
                        <SourceFields fields={row.result.sourceFieldsA} />
                      </td>
                      <td className={`${CELL} min-w-44`}>
                        <SourceFields fields={row.result.sourceFieldsB} />
                      </td>
                      <td className={`${CELL} min-w-48`}>
                        <ComparisonValues result={row.result} />
                      </td>
                      <td className={`${CELL} min-w-48`}>
                        <Outcome result={row.result} line={row.line} />
                      </td>
                      <td className={`${CELL} min-w-24`}>
                        <Points tenths={row.tenths} />
                      </td>
                    </>
                  )}
                </tr>
                {row.result !== undefined && hasDetail(row.result) && (
                  <tr data-signal-detail={row.signal}>
                    <td colSpan={6} className={`${CELL} bg-surface`}>
                      <SignalDetail
                        result={row.result}
                        ageDerivations={ageDerivations}
                        layout="table"
                      />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>

      {/* Narrow screens (below 768 CSS pixels): one card per signal, same order. */}
      <ol
        aria-label={copy.comparisonSignalsCardsLabel}
        data-layout="cards"
        className="space-y-3 md:hidden"
      >
        {rows.map((row) => (
          <SignalCard key={row.signal} row={row} ageDerivations={ageDerivations} />
        ))}
      </ol>
    </section>
  );
}

function SignalCard({
  row,
  ageDerivations,
}: {
  row: SignalRow;
  ageDerivations: readonly (AgeDerivation | null)[];
}) {
  const headingId = useId();
  const field = (label: string, content: ReactNode) => (
    <div>
      <dt className="font-semibold text-ink-muted">{label}</dt>
      <dd className="min-w-0">{content}</dd>
    </div>
  );
  return (
    <li data-signal={row.signal}>
      <article
        aria-labelledby={headingId}
        className={`rounded-card border border-slate-200 bg-white p-4 text-sm ${BREAK}`}
      >
        <h4 id={headingId} className="mb-2 text-base font-semibold">
          {SIGNAL_LABELS[row.signal]}
        </h4>
        {row.result === undefined ? (
          <p>{copy.comparisonSignalMissing}</p>
        ) : (
          <dl className="space-y-2">
            {field(
              copy.comparisonColumnSourceA,
              <SourceFields fields={row.result.sourceFieldsA} />,
            )}
            {field(
              copy.comparisonColumnSourceB,
              <SourceFields fields={row.result.sourceFieldsB} />,
            )}
            {field(copy.comparisonColumnComparisonValues, <ComparisonValues result={row.result} />)}
            {field(copy.comparisonColumnOutcome, <Outcome result={row.result} line={row.line} />)}
            {field(copy.comparisonColumnPoints, <Points tenths={row.tenths} />)}
          </dl>
        )}
        {row.result !== undefined && hasDetail(row.result) && (
          <div className="mt-3 border-t border-slate-200 pt-3">
            <SignalDetail result={row.result} ageDerivations={ageDerivations} layout="cards" />
          </div>
        )}
      </article>
    </li>
  );
}

// ---------------------------------------------------------------------------------------
// Item pairing, composite sub-attributes, age-group derivation (task 15.1; ADS-3.5, ADS-3.8,
// ADS-9.5). Everything is shown as stored in the SignalResult; no item is paired again.
// ---------------------------------------------------------------------------------------

type DetailLayout = 'table' | 'cards';

function hasDetail(result: SignalResult): boolean {
  return (
    result.signal === 'ageGroup' || result.items !== undefined || result.subResults !== undefined
  );
}

function pairingLabel(p: ItemPairing): string {
  if (p.outcome === 'exact') return copy.comparisonItemExact;
  if (p.outcome === 'approximate') return copy.comparisonItemApproximate;
  return p.a !== undefined && p.b === undefined
    ? copy.comparisonItemNoCounterpartB
    : copy.comparisonItemNoCounterpartA;
}

function ItemCell({
  field,
  source,
  comparison,
}: {
  field: string | undefined;
  source: string | undefined;
  comparison: string | undefined;
}) {
  if (source === undefined && comparison === undefined) {
    return <span className="italic text-ink-muted">{copy.comparisonItemNoItem}</span>;
  }
  return (
    <>
      {field !== undefined && (
        <span className="block font-mono text-xs text-ink-muted">{field}</span>
      )}
      <span className={`block ${TEXT_WRAP}`}>
        {copy.comparisonItemSource} {source ?? comparison}
      </span>
      <span className={`block text-xs text-ink-muted ${TEXT_WRAP}`}>
        {copy.comparisonItemComparison} {comparison}
      </span>
    </>
  );
}

function PairingResult({ pairing }: { pairing: ItemPairing }) {
  return (
    <>
      <span className="block font-semibold">{pairingLabel(pairing)}</span>
      {pairing.outcome === 'approximate' && pairing.similarity !== undefined && (
        <span className="block text-xs text-ink-muted">
          {fill(copy.comparisonItemSimilarity, { similarity: pairing.similarity.toFixed(2) })}
        </span>
      )}
    </>
  );
}

function ItemPairings({ result, layout }: { result: SignalResult; layout: DetailLayout }) {
  const items = result.items ?? [];
  const name = SIGNAL_LABELS[result.signal];
  const counts = result.itemCounts;
  const excluded = (['A', 'B'] as const).flatMap((side) =>
    (side === 'A' ? result.sourceFieldsA : result.sourceFieldsB)
      .filter((f) => f.absent !== null && f.absent !== 'blank')
      .map((f) => ({ side, field: f })),
  );
  let body: ReactNode;
  if (items.length === 0) {
    body = <p>{copy.comparisonItemsNone}</p>;
  } else if (layout === 'table') {
    body = (
      <table className="min-w-full text-sm">
        <caption className="py-1 text-left font-semibold">
          {fill(copy.comparisonItemsCaption, { signal: name })}
        </caption>
        <thead>
          <tr>
            <th scope="col" className={CELL}>
              {copy.comparisonItemColumnA}
            </th>
            <th scope="col" className={CELL}>
              {copy.comparisonItemColumnB}
            </th>
            <th scope="col" className={CELL}>
              {copy.comparisonItemColumnResult}
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((p, index) => (
            <tr key={index} data-pairing={p.outcome} className="border-t border-slate-200">
              <td className={CELL}>
                <ItemCell field={p.fieldA} source={p.sourceA} comparison={p.a} />
              </td>
              <td className={CELL}>
                <ItemCell field={p.fieldB} source={p.sourceB} comparison={p.b} />
              </td>
              <td className={CELL}>
                <PairingResult pairing={p} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  } else {
    body = (
      <ol aria-label={fill(copy.comparisonItemsCardsLabel, { signal: name })} className="space-y-2">
        {items.map((p, index) => (
          <li
            key={index}
            data-pairing={p.outcome}
            className="rounded-card border border-slate-200 bg-white p-3"
          >
            <dl className="space-y-1">
              <div>
                <dt className="font-semibold text-ink-muted">{copy.comparisonItemColumnA}</dt>
                <dd>
                  <ItemCell field={p.fieldA} source={p.sourceA} comparison={p.a} />
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-ink-muted">{copy.comparisonItemColumnB}</dt>
                <dd>
                  <ItemCell field={p.fieldB} source={p.sourceB} comparison={p.b} />
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-ink-muted">{copy.comparisonItemColumnResult}</dt>
                <dd>
                  <PairingResult pairing={p} />
                </dd>
              </div>
            </dl>
          </li>
        ))}
      </ol>
    );
  }
  return (
    <div data-item-pairing={result.signal} className={`space-y-2 ${BREAK}`}>
      {body}
      {counts !== undefined && (
        <p className="text-sm">
          {fill(copy.comparisonItemCounts, {
            usableA: counts.usableA,
            usableB: counts.usableB,
            exact: counts.exact,
            approximate: counts.approximate,
            unmatchedA: counts.unmatchedA,
            unmatchedB: counts.unmatchedB,
          })}
        </p>
      )}
      {excluded.length > 0 && (
        <div data-item-excluded>
          <p className="font-semibold">{copy.comparisonItemExcludedList}</p>
          <ul className="space-y-1 text-sm">
            {excluded.map(({ side, field }) => (
              <li key={`${side}-${field.field}`}>
                {fill(copy.comparisonItemExcludedSide, { side, field: field.field })}:{' '}
                <FieldValue field={field} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function SubResults({ result, layout }: { result: SignalResult; layout: DetailLayout }) {
  const subs = result.subResults ?? [];
  const name = SIGNAL_LABELS[result.signal];
  const fieldName = (s: SignalResult) => s.field ?? s.sourceFieldsA[0]?.field ?? '';
  const outcome = (s: SignalResult) => `${OUTCOME_LABELS[s.outcome]} (${s.outcome})`;
  return (
    <div data-sub-results={result.signal} className={`space-y-2 ${BREAK}`}>
      {layout === 'table' ? (
        <table className="min-w-full text-sm">
          <caption className="py-1 text-left font-semibold">
            {fill(copy.comparisonSubCaption, { signal: name })}
          </caption>
          <thead>
            <tr>
              <th scope="col" className={CELL}>
                {copy.comparisonSubColumnField}
              </th>
              <th scope="col" className={CELL}>
                {copy.comparisonSubColumnA}
              </th>
              <th scope="col" className={CELL}>
                {copy.comparisonSubColumnB}
              </th>
              <th scope="col" className={CELL}>
                {copy.comparisonSubColumnOutcome}
              </th>
            </tr>
          </thead>
          <tbody>
            {subs.map((s, index) => (
              <tr key={index} className="border-t border-slate-200">
                <th scope="row" className={`${CELL} font-mono text-xs`}>
                  {fieldName(s)}
                </th>
                <td className={CELL}>
                  <SourceFields fields={s.sourceFieldsA} />
                </td>
                <td className={CELL}>
                  <SourceFields fields={s.sourceFieldsB} />
                </td>
                <td className={`${CELL} font-semibold`}>{outcome(s)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <ol aria-label={fill(copy.comparisonSubCardsLabel, { signal: name })} className="space-y-2">
          {subs.map((s, index) => (
            <li key={index} className="rounded-card border border-slate-200 bg-white p-3">
              <p className="font-mono text-xs font-semibold">{fieldName(s)}</p>
              <dl className="space-y-1">
                <div>
                  <dt className="font-semibold text-ink-muted">{copy.comparisonSubColumnA}</dt>
                  <dd>
                    <SourceFields fields={s.sourceFieldsA} />
                  </dd>
                </div>
                <div>
                  <dt className="font-semibold text-ink-muted">{copy.comparisonSubColumnB}</dt>
                  <dd>
                    <SourceFields fields={s.sourceFieldsB} />
                  </dd>
                </div>
                <div>
                  <dt className="font-semibold text-ink-muted">
                    {copy.comparisonSubColumnOutcome}
                  </dt>
                  <dd className="font-semibold">{outcome(s)}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ol>
      )}
      {result.incompleteEvidence === true && (
        <p className="text-sm text-ink-muted">{copy.comparisonSubIncomplete}</p>
      )}
    </div>
  );
}

function AgeDetail({
  result,
  ageDerivations,
}: {
  result: SignalResult;
  ageDerivations: readonly (AgeDerivation | null)[];
}) {
  const sides = [
    {
      side: 'A',
      group: result.comparisonA,
      fields: result.sourceFieldsA,
      derivation: ageDerivations[0],
    },
    {
      side: 'B',
      group: result.comparisonB,
      fields: result.sourceFieldsB,
      derivation: ageDerivations[1],
    },
  ];
  return (
    <div role="group" aria-label={copy.comparisonAgeHeading} data-age-derivation className={BREAK}>
      <p className="font-semibold">{copy.comparisonAgeHeading}</p>
      <ul className="space-y-1 text-sm">
        {sides.map(({ side, group, fields, derivation }) => {
          const age = fields.find((f) => f.field === 'patient_age');
          let content: ReactNode;
          if (derivation !== null && derivation !== undefined && derivation.groupId === group) {
            content = fill(copy.comparisonAgeDerived, {
              age: age?.sourceText ?? '',
              unit: derivation.unit,
              conversion: derivation.conversion,
              years: String(Number(derivation.ageYears.toFixed(4))),
              label: derivation.groupLabel,
              groupId: derivation.groupId,
            });
          } else if (group !== '') {
            content = fill(copy.comparisonAgeDetailUnavailable, { groupId: group });
          } else {
            content = (
              <>
                {copy.comparisonAgeNotDerived} <SourceFields fields={fields} />
              </>
            );
          }
          return (
            <li key={side}>
              <span className="font-semibold">{fill(copy.comparisonAgeRecord, { side })}: </span>
              {content}
            </li>
          );
        })}
      </ul>
      <p className="mt-1 text-xs text-ink-muted">{copy.comparisonAgeGroupNote}</p>
    </div>
  );
}

function SignalDetail({
  result,
  ageDerivations,
  layout,
}: {
  result: SignalResult;
  ageDerivations: readonly (AgeDerivation | null)[];
  layout: DetailLayout;
}) {
  return (
    <div className="space-y-3">
      {result.signal === 'ageGroup' && (
        <AgeDetail result={result} ageDerivations={ageDerivations} />
      )}
      {result.items !== undefined && <ItemPairings result={result} layout={layout} />}
      {result.subResults !== undefined && <SubResults result={result} layout={layout} />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------
// Pair_Explanation (rule output, stored)
// ---------------------------------------------------------------------------------------

function Lines({ lines }: { lines: readonly ExplanationLine[] }) {
  if (lines.length === 0) return <p>{copy.comparisonExplanationNone}</p>;
  return (
    <ul className="list-disc space-y-1 pl-5">
      {lines.map((line) => (
        <li key={line.signal}>{line.text}</li>
      ))}
    </ul>
  );
}

function PairExplanationView({ data }: { data: ComparisonData }) {
  const { explanation } = data.pair;
  const labels = data.bandLabels[data.pair.configurationVersion] ?? {};
  const headingId = useId();
  const sections = PAIR_EXPLANATION_TEXT.sections;
  return (
    <section
      aria-labelledby={headingId}
      data-pair-explanation
      className={`max-w-prose rounded-card border border-slate-200 bg-white p-4 ${BREAK}`}
    >
      <h3 id={headingId} className="mb-3 text-lg font-semibold">
        {copy.comparisonExplanationHeading}
      </h3>
      <h4 className="mb-1 font-semibold">{sections.supporting}</h4>
      <div className="mb-3">
        <Lines lines={explanation.supporting} />
      </div>
      <h4 className="mb-1 font-semibold">{sections.conflicting}</h4>
      <div className="mb-3 space-y-2 pl-2">
        <h5 className="font-semibold">{sections.conflicts}</h5>
        <Lines lines={explanation.conflicting.conflicts} />
        <h5 className="font-semibold">{sections.differences}</h5>
        <Lines lines={explanation.conflicting.differences} />
      </div>
      <h4 className="mb-1 font-semibold">{sections.notCompared}</h4>
      <div className="mb-3">
        <Lines lines={explanation.notCompared} />
      </div>
      {explanation.retention !== undefined && (
        <p className="mb-3">
          <span className="font-semibold">{copy.candidateRetention}.</span>{' '}
          {explanation.retention.text}
        </p>
      )}
      <h4 className="mb-1 font-semibold">{copy.comparisonCapsHeading}</h4>
      <div className="mb-3">
        {explanation.caps.length === 0 ? (
          <p>{copy.comparisonCapsNone}</p>
        ) : (
          <ul className="list-disc space-y-1 pl-5">
            {explanation.caps.map((cap) => (
              <li key={cap.signal}>
                {fill(copy.candidateCap, {
                  signal: SIGNAL_LABELS[cap.signal],
                  band: labels[cap.capBand] ?? cap.capBand,
                })}
              </li>
            ))}
          </ul>
        )}
      </div>
      <ul className="space-y-1 text-sm text-ink-muted">
        {explanation.notes.map((note) => (
          <li key={note}>{note}</li>
        ))}
      </ul>
    </section>
  );
}
