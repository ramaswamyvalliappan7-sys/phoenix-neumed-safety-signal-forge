import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router';
import type { RecordId } from '../core/types.ts';
import type {
  DecisionHistoryData,
  DecisionHistoryItem,
  DecisionHistoryReader,
} from '../services/decision-history-reader.ts';
import { caseDetailPath } from './CasesPage.tsx';
import { comparisonPath } from './ComparisonPage.tsx';
import { ENTRY_ROW, HistoryEntry } from './ComparisonReview.tsx';
import { Badge } from './components/Badge.tsx';
import type { ExportService } from '../services/export-service.ts';
import { copy } from './copy.ts';
import { ExportPanel } from './ExportPanel.tsx';

// Decision history page (task 11.6; design 7, 12.4, 12.6; ADS-11.1, ADS-11.5, ADS-11.6,
// ADS-11.8, ADS-11.9, ADS-15.23).
//
// Every stored Decision_Entry of every Pair_Key, oldest first, read through the read-only
// DecisionHistoryReader, so the page works in a Writer_Tab and a Read_Only_Tab and never
// writes. Each entry shows every stored field (the same entry view as the pair history of
// the Comparison_View, plus the Pair_Key and both records) and states whether it is the
// Current_Disposition of its pair or an earlier entry kept unchanged; that status comes from
// the accepted currentDisposition, never from a score. Each entry links to the Comparison_View
// of the exact Screening_Run_ID and Pair_Key it cites. Stored text is rendered as React text
// nodes only, never as markup. Read errors are not shown or kept.

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : whole,
  );
}

type Loaded<T> = { status: 'loading' } | { status: 'loaded'; value: T } | { status: 'failed' };

const TEXT_WRAP = 'whitespace-pre-wrap [overflow-wrap:anywhere]';
const LINK = 'inline-flex min-h-11 items-center text-primary underline [overflow-wrap:anywhere]';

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

function Statement() {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="mb-6 max-w-prose rounded-card border border-warning-text/40 bg-warning-bg px-4 py-3 text-warning-text"
    >
      <h2 id={headingId} className="mb-2 text-lg font-semibold">
        {copy.decisionHistoryStatementLabel}
      </h2>
      <ul className="list-disc space-y-1 pl-5">
        <li>{copy.noticeDecisionHistoryNotAuditTrail}</li>
        <li>{copy.decisionHistoryAppendOnlyLimit}</li>
        <li>{copy.decisionHistoryHumanJudgments}</li>
        <li>{copy.candidatesStatementNoConclusion}</li>
        <li>{copy.candidatesStatementHeuristic}</li>
        <li>{copy.candidatesStatementCaseLevel}</li>
      </ul>
    </section>
  );
}

export function DecisionHistoryPage({
  reader,
  exporter,
}: {
  reader: DecisionHistoryReader | null;
  /** CSV export of the decision history (task 20.1); the panel is shown only when given. */
  exporter?: ExportService | null | undefined;
}) {
  return (
    <>
      <h1 className="mb-4 text-2xl font-semibold">{copy.navDecisionHistory}</h1>
      <p className="mb-4 max-w-prose">{copy.decisionHistoryIntro}</p>
      <Statement />
      {reader === null ? (
        <ProblemMessage text={copy.decisionHistoryUnavailable} />
      ) : (
        <DecisionHistoryLoader reader={reader} />
      )}
      {exporter !== undefined && <ExportPanel exporter={exporter} type="decision-history" />}
    </>
  );
}

function DecisionHistoryLoader({ reader }: { reader: DecisionHistoryReader }) {
  const [state, setState] = useState<Loaded<DecisionHistoryData>>({ status: 'loading' });
  useEffect(() => {
    let active = true;
    Promise.resolve()
      .then(() => reader.listDecisionHistory())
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
  if (state.status === 'loading') return <p aria-busy="true">{copy.decisionHistoryLoading}</p>;
  if (state.status === 'failed') return <ProblemMessage text={copy.decisionHistoryReadFailed} />;
  if (state.value.items.length === 0) {
    return (
      <div
        data-decision-history-empty
        className="max-w-prose rounded-card border border-slate-200 bg-white px-4 py-3"
      >
        <p className="mb-2">{copy.decisionHistoryEmpty}</p>
        <Link to="/duplicate-candidates" className={LINK}>
          {copy.decisionHistoryEmptyLink}
        </Link>
      </div>
    );
  }
  return <DecisionHistoryList data={state.value} />;
}

/** The loaded, non-empty list of every Decision_Entry, oldest first. */
export function DecisionHistoryList({ data }: { data: DecisionHistoryData }) {
  const headingId = useId();
  const total = data.items.length;
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-2 text-xl font-semibold">
        {copy.decisionHistoryListHeading}
      </h2>
      <p className="mb-1 tabular-nums">
        {fill(copy.decisionHistoryCount, { count: total, pairs: data.pairCount })}
      </p>
      <p className="mb-4 max-w-prose text-sm text-ink-muted">{copy.decisionHistoryOrderNote}</p>
      <ol aria-labelledby={headingId} className="max-w-4xl space-y-4">
        {data.items.map((item, index) => (
          <li key={item.entry.decisionEntryId}>
            <GlobalEntry
              item={item}
              number={index + 1}
              total={total}
              bandLabel={
                data.bandLabels[item.entry.configurationVersion]?.[item.entry.band] ?? null
              }
            />
          </li>
        ))}
      </ol>
    </section>
  );
}

function RecordRow({
  label,
  recordId,
  caseReference,
  stored,
}: {
  label: string;
  recordId: RecordId;
  caseReference: string;
  stored: boolean;
}) {
  return (
    <div className={ENTRY_ROW}>
      <dt className="font-semibold text-ink-muted">{label}</dt>
      <dd>
        {stored ? (
          <Link to={caseDetailPath(recordId)} className={`${LINK} font-mono`}>
            {recordId}
          </Link>
        ) : (
          <>
            <span className="block font-mono">{recordId}</span>
            <span className="block font-medium">{copy.decisionHistoryCaseMissing}</span>
          </>
        )}
        <span className="block">
          {copy.decisionHistoryCaseReference} <span className={TEXT_WRAP}>{caseReference}</span>
        </span>
      </dd>
    </div>
  );
}

function GlobalEntry({
  item,
  number,
  total,
  bandLabel,
}: {
  item: DecisionHistoryItem;
  number: number;
  total: number;
  bandLabel: string | null;
}) {
  const { entry } = item;
  const position = { position: item.pairPosition, total: item.pairTotal };
  return (
    <HistoryEntry
      entry={entry}
      number={number}
      total={total}
      bandLabel={bandLabel}
      level={3}
      heading={fill(copy.decisionHistoryEntryHeading, { number, total })}
      summary={
        // Scanning line (UX refinement F10): the disposition, whether it is the pair's current
        // one, and the two Case_References. Every field stays in full in the rows below.
        <div data-entry-summary className="mb-3 flex flex-wrap items-center gap-2">
          <Badge tone="brand">{entry.disposition}</Badge>
          <Badge>
            {item.isCurrent ? copy.decisionHistoryBadgeCurrent : copy.decisionHistoryBadgeEarlier}
          </Badge>
          <span className={`text-ink-muted ${TEXT_WRAP}`}>
            {fill(copy.decisionHistorySummaryCases, {
              a: entry.caseReferences[0],
              b: entry.caseReferences[1],
            })}
          </span>
        </div>
      }
      pairRows={
        <>
          <div className={ENTRY_ROW}>
            <dt className="font-semibold text-ink-muted">{copy.decisionHistoryStatus}</dt>
            <dd data-entry-status={item.isCurrent ? 'current' : 'earlier'} className="font-medium">
              {item.isCurrent
                ? fill(copy.decisionHistoryCurrent, position)
                : fill(copy.decisionHistoryEarlier, {
                    ...position,
                    currentId: item.currentEntryId,
                  })}
            </dd>
          </div>
          <div className={ENTRY_ROW}>
            <dt className="font-semibold text-ink-muted">{copy.decisionHistoryPairKey}</dt>
            <dd className="font-mono">{entry.pairKey}</dd>
          </div>
          <RecordRow
            label={copy.decisionHistoryRecordA}
            recordId={entry.recordIds[0]}
            caseReference={entry.caseReferences[0]}
            stored={item.casesStored[0]}
          />
          <RecordRow
            label={copy.decisionHistoryRecordB}
            recordId={entry.recordIds[1]}
            caseReference={entry.caseReferences[1]}
            stored={item.casesStored[1]}
          />
        </>
      }
      footer={
        <div className="mt-3 border-t border-slate-200 pt-3">
          {item.evidenceStored ? (
            <>
              <Link
                to={comparisonPath(entry.screeningRunId, entry.pairKey)}
                className={`${LINK} font-medium`}
              >
                {fill(copy.decisionHistoryOpenComparison, {
                  number,
                  runId: entry.screeningRunId,
                })}
              </Link>
              <p className="text-ink-muted">{copy.decisionHistoryComparisonNote}</p>
            </>
          ) : (
            <p data-evidence-missing className="font-medium">
              {fill(copy.decisionHistoryEvidenceMissing, { runId: entry.screeningRunId })}
            </p>
          )}
        </div>
      }
    />
  );
}
