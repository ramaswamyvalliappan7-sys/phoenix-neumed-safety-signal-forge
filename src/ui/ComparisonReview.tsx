import { useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { SIGNAL_IDS, SIGNAL_LABELS } from '../core/config/index.ts';
import {
  DISPOSITIONS,
  EVIDENCE_CHANGED_NOTICE_TEXT,
  evidenceChanged,
  evidenceChangedNotice,
  scoreTenthsText,
  type DispositionFormField,
} from '../core/decisions/index.ts';
import type { DecisionEntry, Disposition } from '../core/types.ts';
import type { SubmitDisposition } from '../services/browser-import-service.ts';
import { useUnsavedWork } from './unsaved-work.ts';
import type { ComparisonData } from '../services/comparison-reader.ts';
import {
  FICTIONAL_REVIEWER_IDENTITIES,
  type RedactionNotice,
  type ReviewOutcome,
  type ReviewTextField,
} from '../services/review-service.ts';
import { useAnnounce } from './announcer.ts';
import { OUTCOME_LABELS } from './comparison-labels.ts';
import { copy } from './copy.ts';
import {
  isConfirmedWriter,
  readOnlyReasonText,
  useWriterState,
  type WriterStatusSource,
} from './StatusBar.tsx';

// "Human review disposition (duplicate screening)" section of the Comparison_View (task
// 11.5; design 7, 12.5, 12.6; ADS-10.1, ADS-10.3, ADS-10.6, ADS-11.5, ADS-11.6, ADS-14.7).
//
// The form never chooses, suggests, or fills in a disposition, identity, or rationale.
// Every check is done by the accepted ReviewService (validateDispositionForm, privacy
// screening, writer check, evidence check, one append-only Decision_Entry through runWrite);
// this component only shows its outcome. Success is shown only for an outcome the service
// returned as 'committed'. Refused outcomes move focus to their message, and every outcome
// is announced in the one polite live region. The entered values stay in the form after a
// refusal; they are transient state of this tab and are never stored or put in a message.
// A weak (name-like) match is saved as "[REDACTED]" only after the reviewer ticks the
// confirmation for that field; a strong match is always refused by the service.
//
// The history is the pair's complete Decision_History (located by Pair_Key, oldest first),
// and the Current_Disposition is its latest entry; both come from the ComparisonReader.

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : whole,
  );
}

const TEXT_WRAP = 'whitespace-pre-wrap [overflow-wrap:anywhere]';
const INPUT =
  'block min-h-11 w-full rounded-control border border-ink-muted bg-white px-3 py-2 disabled:cursor-not-allowed disabled:bg-slate-100';

type Result =
  | { kind: 'saved'; text: string }
  | { kind: 'problem'; text: string; missing: DispositionFormField[] };

function Statement({ id }: { id?: string }) {
  return (
    <span id={id} className="block text-sm text-ink-muted">
      {copy.reviewDispositionStatement}
    </span>
  );
}

export function HumanReviewSection({
  data,
  writer,
  submitDisposition,
  onSaved,
  reloadFailed,
}: {
  data: ComparisonData;
  writer: WriterStatusSource;
  submitDisposition: SubmitDisposition | null;
  onSaved: () => void;
  reloadFailed: boolean;
}) {
  const headingId = useId();
  const current = data.currentDisposition;
  return (
    <section
      aria-labelledby={headingId}
      className="mb-8 rounded-card border-2 border-brand-700 bg-brand-50 p-4 sm:p-6"
    >
      <h2 id={headingId} className="mb-2 text-xl font-semibold">
        {copy.labelHumanReviewDisposition}
      </h2>
      <p className="mb-4 max-w-prose">{copy.comparisonReviewIntro}</p>

      {/* Wide screens (1280 CSS pixels and wider): the form on the left, the current
          disposition and this pair's history on the right (UX refinement F2), so the panel
          is shorter. The reading and focus order stays: current, form, history. */}
      <div className="xl:grid xl:grid-cols-2 xl:items-start xl:gap-x-6">
        <div className="xl:col-start-2 xl:row-start-1">
          <h3 className="mb-2 text-lg font-semibold">{copy.comparisonCurrentHeading}</h3>
          <div
            data-current-disposition
            className="mb-6 max-w-prose rounded-card border border-slate-200 bg-white px-4 py-3"
          >
            {current === null ? (
              <p className="font-medium">{copy.candidateNotYetReviewed}</p>
            ) : (
              <>
                <p className="font-semibold">{current.disposition}</p>
                <Statement />
                <p className="mt-1 text-sm [overflow-wrap:anywhere]">
                  {fill(copy.comparisonCurrentRecorded, {
                    recordedAt: current.recordedAt,
                    runId: current.screeningRunId,
                    decisionEntryId: current.decisionEntryId,
                  })}
                </p>
                <EvidenceChangedNotice data={data} current={current} />
              </>
            )}
          </div>
        </div>

        <div className="xl:col-start-1 xl:row-span-3 xl:row-start-1">
          <DispositionFormBlock
            data={data}
            writer={writer}
            submit={submitDisposition}
            onSaved={onSaved}
          />
        </div>
        <div className="xl:col-start-2">
          {reloadFailed && (
            <p className="mb-4 max-w-prose rounded-card border border-warning-text/40 bg-warning-bg px-4 py-3 text-warning-text">
              {copy.comparisonHistoryReloadFailed}
            </p>
          )}
          <PairHistory history={data.history} bandLabels={data.bandLabels} />
        </div>
      </div>
    </section>
  );
}

/**
 * Evidence_Changed_Notice (design 5.12, 7; ADS-11.7): the Current_Disposition's stored
 * evidence against the latest stored result of the Pair_Key, by the accepted
 * evidenceChangedNotice. A decision snapshot is never listed. Nothing is changed.
 * Unavailable evidence, a latest run that retained no result, and changed evidence are
 * worded differently; unchanged evidence of a listed result shows no notice.
 */
function EvidenceChangedNotice({
  data,
  current,
}: {
  data: ComparisonData;
  current: DecisionEntry;
}) {
  const latest = data.latestResult;
  let text: string | null;
  let basis = '';
  let kind: string;
  if (latest === null) {
    kind = 'unavailable';
    text = copy.comparisonEvidenceNoticeNoRun;
  } else if (latest.pair === null) {
    // The latest run compared the pair but retained no result for it.
    kind = 'not-retained';
    text = EVIDENCE_CHANGED_NOTICE_TEXT.notListed;
    basis = fill(copy.comparisonEvidenceNoticeNoResult, { latestRunId: latest.runId });
  } else {
    basis = fill(copy.comparisonEvidenceNoticeBasis, {
      latestRunId: latest.runId,
      entryRunId: current.screeningRunId,
    });
    try {
      const snapshot = {
        ...latest.pair,
        listed: latest.pair.kind === 'candidate' && latest.pair.listed,
      };
      text = evidenceChangedNotice(current, snapshot);
      // With no changed evidence, the only sentence left is the no-longer-listed note.
      kind = evidenceChanged(current, snapshot) ? 'changed' : 'not-listed';
    } catch {
      kind = 'invalid';
      text = copy.comparisonEvidenceNoticeInvalid;
    }
  }
  if (text === null) return null;
  return (
    <div
      role="note"
      data-evidence-changed-notice={kind}
      className="mt-3 rounded-card border border-warning-text/40 bg-warning-bg px-3 py-2 text-warning-text"
    >
      <p className="font-semibold">{copy.comparisonEvidenceNoticeLabel}</p>
      <p>{text}</p>
      {basis !== '' && <p className="mt-1 text-sm">{basis}</p>}
      <p className="mt-1 text-sm">{copy.comparisonEvidenceNoticeUnchangedDisposition}</p>
    </div>
  );
}
function DispositionFormBlock({
  data,
  writer,
  submit,
  onSaved,
}: {
  data: ComparisonData;
  writer: WriterStatusSource;
  submit: SubmitDisposition | null;
  onSaved: () => void;
}) {
  const announce = useAnnounce();
  const writerState = useWriterState(writer);
  const confirmed = isConfirmedWriter(writerState);
  const [disposition, setDisposition] = useState<Disposition | null>(null);
  const [identity, setIdentity] = useState('');
  const [rationale, setRationale] = useState('');
  const [redactions, setRedactions] = useState<RedactionNotice[]>([]);
  const [accepted, setAccepted] = useState<ReviewTextField[]>([]);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [result, setResult] = useState<Result | null>(null);
  const resultRef = useRef<HTMLParagraphElement>(null);
  // Any entry in the form is unsaved work: a selected disposition (even with an empty
  // rationale), a reviewer identity, a rationale, or an accepted redaction (task 18.1).
  useUnsavedWork(
    disposition !== null || identity !== '' || rationale !== '' || accepted.length > 0,
  );
  const id = useId();
  const ids = {
    heading: `${id}-heading`,
    instructions: `${id}-instructions`,
    availability: `${id}-availability`,
    identity: `${id}-identity`,
    identityHint: `${id}-identity-hint`,
    rationale: `${id}-rationale`,
    rationaleHint: `${id}-rationale-hint`,
    result: `${id}-result`,
    statement: (index: number) => `${id}-statement-${String(index)}`,
    redaction: (field: ReviewTextField) => `${id}-redaction-${field}`,
  };

  // A refused submission moves focus to its message (design 7, 12.6; ADS-10.3).
  useLayoutEffect(() => {
    if (result?.kind === 'problem') resultRef.current?.focus();
  }, [result]);

  const bothStored = data.records.every((r) => r.stored !== null);
  let availability: string | null = null;
  if (submit === null) availability = copy.comparisonServiceUnavailable;
  else if (!bothStored) availability = copy.comparisonRecordMissing;
  else if (writerState.phase === 'not-started' || writerState.phase === 'requesting')
    availability = copy.comparisonWriterPending;
  else if (!confirmed)
    availability = `${copy.comparisonReadOnly} ${copy.readOnlyReasonLabel} ${readOnlyReasonText(writerState.reason)}`;
  const canSubmit = availability === null && submit !== null;
  const disabled = !canSubmit || busy;
  const missing = result?.kind === 'problem' ? result.missing : [];

  function changed(field: ReviewTextField) {
    // A changed text needs a new check, so its earlier notice and acceptance no longer apply.
    setRedactions((list) => list.filter((r) => r.field !== field));
    setAccepted((list) => list.filter((f) => f !== field));
  }

  function problem(text: string, missingItems: DispositionFormField[] = []) {
    setResult({ kind: 'problem', text, missing: missingItems });
    announce(text);
  }

  function describe(outcome: ReviewOutcome) {
    switch (outcome.kind) {
      case 'committed':
        setResult({ kind: 'saved', text: outcome.message });
        announce(outcome.message);
        setDisposition(null);
        setIdentity('');
        setRationale('');
        setRedactions([]);
        setAccepted([]);
        onSaved();
        return;
      case 'incomplete':
        problem(outcome.message, outcome.missing);
        return;
      case 'privacy-refused':
        problem(outcome.message);
        return;
      case 'redaction-not-accepted':
        setRedactions(outcome.redactions);
        problem(outcome.message);
        return;
      case 'refused':
        problem(
          `${outcome.message} ${copy.readOnlyReasonLabel} ${readOnlyReasonText(outcome.readOnlyReason)} ${copy.reviewFormKept}`,
        );
        return;
      default:
        problem(`${outcome.message} ${copy.reviewFormKept}`);
    }
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Synchronous guard: a second activation before the re-render is ignored.
    if (busyRef.current || !canSubmit) return;
    busyRef.current = true;
    setBusy(true);
    let outcome: ReviewOutcome | null;
    try {
      outcome = await submit({
        target: { runId: data.pair.runId, pairKey: data.pair.pairKey },
        form: { disposition, reviewerIdentity: identity, rationale },
        acceptedRedactions: accepted,
      });
    } catch {
      // The exception is not shown or kept: it could contain entered or stored text.
      outcome = null;
    }
    busyRef.current = false;
    setBusy(false);
    if (outcome === null) problem(copy.comparisonReviewUnexpected);
    else describe(outcome);
  }

  // A render helper (not a nested component), so the checkbox keeps focus across renders.
  function redactionConfirm(field: ReviewTextField) {
    const notice = redactions.find((r) => r.field === field);
    if (notice === undefined) return null;
    return (
      <div className="mt-2 rounded-card border border-warning-text/40 bg-warning-bg px-3 py-2 text-warning-text">
        <p id={ids.redaction(field)}>{notice.notice}</p>
        <label className="mt-1 flex min-h-11 items-center gap-3 font-medium">
          <input
            type="checkbox"
            className="h-6 w-6 shrink-0"
            checked={accepted.includes(field)}
            disabled={disabled}
            aria-describedby={ids.redaction(field)}
            onChange={(e) => {
              const on = e.currentTarget.checked;
              setAccepted((list) => (on ? [...list, field] : list.filter((f) => f !== field)));
            }}
          />
          {fill(copy.comparisonRedactionAccept, { field: notice.label })}
        </label>
      </div>
    );
  }

  const describedBy = (...parts: (string | false)[]) =>
    parts.filter((x): x is string => x !== false).join(' ') || undefined;

  return (
    <section
      aria-labelledby={ids.heading}
      className="mb-6 max-w-prose rounded-card border border-slate-200 bg-white p-4"
    >
      <h3 id={ids.heading} className="mb-2 text-lg font-semibold">
        {copy.comparisonFormHeading}
      </h3>
      <p id={ids.instructions} className="mb-3">
        {fill(copy.comparisonFormInstructions, { runId: data.pair.runId })}
      </p>
      {availability !== null && (
        <p id={ids.availability} className="mb-3 font-medium">
          {availability}
        </p>
      )}
      <form noValidate onSubmit={(e) => void onSubmit(e)} aria-describedby={ids.instructions}>
        <fieldset
          className="mb-4"
          aria-invalid={missing.includes('disposition') || undefined}
          aria-describedby={missing.includes('disposition') ? ids.result : undefined}
        >
          <legend className="mb-2 font-semibold">{copy.reviewFieldDisposition}</legend>
          <div className="space-y-2">
            {DISPOSITIONS.map((value, index) => (
              <label
                key={value}
                className="flex min-h-11 items-start gap-3 rounded-control border border-slate-300 px-3 py-2"
              >
                <input
                  type="radio"
                  name={`${id}-disposition`}
                  value={value}
                  className="mt-0.5 h-6 w-6 shrink-0"
                  checked={disposition === value}
                  disabled={disabled}
                  aria-describedby={ids.statement(index)}
                  onChange={() => setDisposition(value)}
                />
                <span>
                  <span className="block font-semibold">{value}</span>
                  <Statement id={ids.statement(index)} />
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="mb-4">
          <label htmlFor={ids.identity} className="mb-1 block font-semibold">
            {copy.reviewFieldReviewerIdentity}
          </label>
          <p id={ids.identityHint} className="mb-1 text-sm text-ink-muted">
            {copy.reviewFictionalIdentityHint}{' '}
            {fill(copy.comparisonIdentityExamples, {
              examples: FICTIONAL_REVIEWER_IDENTITIES.join('; '),
            })}
          </p>
          <input
            id={ids.identity}
            type="text"
            autoComplete="off"
            className={INPUT}
            value={identity}
            disabled={disabled}
            aria-invalid={missing.includes('reviewerIdentity') || undefined}
            aria-describedby={describedBy(
              ids.identityHint,
              missing.includes('reviewerIdentity') && ids.result,
              redactions.some((r) => r.field === 'reviewerIdentity') &&
                ids.redaction('reviewerIdentity'),
            )}
            onChange={(e) => {
              setIdentity(e.currentTarget.value);
              changed('reviewerIdentity');
            }}
          />
          {redactionConfirm('reviewerIdentity')}
        </div>

        <div className="mb-4">
          <label htmlFor={ids.rationale} className="mb-1 block font-semibold">
            {copy.reviewFieldRationale}
          </label>
          <p id={ids.rationaleHint} className="mb-1 text-sm text-ink-muted">
            {copy.comparisonRationaleHint}
          </p>
          <textarea
            id={ids.rationale}
            rows={4}
            className={INPUT}
            value={rationale}
            disabled={disabled}
            aria-invalid={missing.includes('rationale') || undefined}
            aria-describedby={describedBy(
              ids.rationaleHint,
              missing.includes('rationale') && ids.result,
              redactions.some((r) => r.field === 'rationale') && ids.redaction('rationale'),
            )}
            onChange={(e) => {
              setRationale(e.currentTarget.value);
              changed('rationale');
            }}
          />
          {redactionConfirm('rationale')}
        </div>

        <button
          type="submit"
          disabled={disabled}
          aria-describedby={availability !== null ? ids.availability : undefined}
          className="min-h-11 min-w-11 rounded-control bg-primary px-6 py-2 font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-400"
        >
          {copy.comparisonSubmit}
        </button>
        {busy && <p className="mt-3 font-medium">{copy.comparisonSubmitting}</p>}
      </form>
      {result !== null && (
        <p
          id={ids.result}
          ref={resultRef}
          tabIndex={-1}
          data-review-result={result.kind}
          className={
            result.kind === 'problem'
              ? 'mt-3 rounded-card border border-error-text/40 bg-error-bg px-3 py-2 font-medium text-error-text'
              : 'mt-3 rounded-card border border-slate-300 bg-surface px-3 py-2 font-medium'
          }
        >
          {result.text}
        </p>
      )}
    </section>
  );
}

function PairHistory({
  history,
  bandLabels,
}: {
  history: DecisionEntry[];
  bandLabels: ComparisonData['bandLabels'];
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <h3 id={headingId} className="mb-2 text-lg font-semibold">
        {copy.comparisonHistoryHeading}
      </h3>
      <p className="mb-3 max-w-prose text-sm text-ink-muted">{copy.comparisonHistoryIntro}</p>
      {history.length === 0 ? (
        <p
          data-history-empty
          className="max-w-prose rounded-card border border-slate-200 bg-white px-4 py-3"
        >
          {copy.comparisonHistoryEmpty}
        </p>
      ) : (
        <ol aria-labelledby={headingId} className="space-y-4">
          {history.map((entry, index) => (
            <li key={entry.decisionEntryId}>
              <HistoryEntry
                entry={entry}
                number={index + 1}
                total={history.length}
                bandLabel={bandLabels[entry.configurationVersion]?.[entry.band] ?? null}
              />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** Grid classes of one label/value row of a Decision_Entry (also used by task 11.6). */
export const ENTRY_ROW = 'grid grid-cols-1 gap-x-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]';

/**
 * One stored Decision_Entry with every stored field. The Decision history page (task 11.6)
 * adds its own heading, rows for the Pair_Key and records, and a footer; the pair history
 * of the Comparison_View uses the defaults.
 */
export function HistoryEntry({
  entry,
  number,
  total,
  bandLabel,
  heading,
  level = 4,
  pairRows,
  summary,
  footer,
}: {
  entry: DecisionEntry;
  number: number;
  total: number;
  bandLabel: string | null;
  heading?: string;
  level?: 3 | 4;
  pairRows?: ReactNode;
  /** A short line under the heading for scanning (Decision history page); repeats stored fields only. */
  summary?: ReactNode;
  footer?: ReactNode;
}) {
  const headingId = useId();
  const row = ENTRY_ROW;
  const Heading = level === 3 ? 'h3' : 'h4';
  return (
    <article
      aria-labelledby={headingId}
      data-decision-entry={entry.decisionEntryId}
      className="rounded-card border border-slate-200 bg-white p-4 text-sm [overflow-wrap:anywhere]"
    >
      <Heading id={headingId} className="mb-2 text-base font-semibold">
        {heading ?? fill(copy.comparisonEntryHeading, { number, total })}
      </Heading>
      {summary}
      <dl className="space-y-2">
        {pairRows}
        <div className={row}>
          <dt className="font-semibold text-ink-muted">{copy.comparisonEntryId}</dt>
          <dd className="font-mono">{entry.decisionEntryId}</dd>
        </div>
        <div className={row}>
          <dt className="font-semibold text-ink-muted">{copy.comparisonEntryRecordedAt}</dt>
          <dd className="tabular-nums">
            <time dateTime={entry.recordedAt}>{entry.recordedAt}</time>
          </dd>
        </div>
        <div className={row}>
          <dt className="font-semibold text-ink-muted">{copy.comparisonEntryDisposition}</dt>
          <dd>
            <span className="block font-semibold">{entry.disposition}</span>
            <Statement />
          </dd>
        </div>
        <div className={row}>
          <dt className="font-semibold text-ink-muted">{copy.comparisonEntryReviewer}</dt>
          <dd className={TEXT_WRAP}>{entry.reviewerIdentity}</dd>
        </div>
        <div className={row}>
          <dt className="font-semibold text-ink-muted">{copy.comparisonEntryRationale}</dt>
          <dd className={TEXT_WRAP}>{entry.rationale}</dd>
        </div>
        <div className={row}>
          <dt className="font-semibold text-ink-muted">{copy.comparisonEntryRun}</dt>
          <dd className="font-mono">{entry.screeningRunId}</dd>
        </div>
        <div className={row}>
          <dt className="font-semibold text-ink-muted">{copy.comparisonEntryScore}</dt>
          <dd>
            <span className="block tabular-nums">
              {fill(copy.candidateScoreValue, { score: scoreTenthsText(entry.similarityTenths) })}
            </span>
            <span className="block text-ink-muted">{copy.labelHeuristicSimilarityScore}</span>
          </dd>
        </div>
        <div className={row}>
          <dt className="font-semibold text-ink-muted">{copy.comparisonEntryBand}</dt>
          <dd>{bandLabel === null ? entry.band : `${bandLabel} (${entry.band})`}</dd>
        </div>
        <div className={row}>
          <dt className="font-semibold text-ink-muted">{copy.comparisonConfigurationVersion}</dt>
          <dd className="font-mono">{entry.configurationVersion}</dd>
        </div>
        <div className={row}>
          <dt className="font-semibold text-ink-muted">{copy.comparisonVersions}</dt>
          <dd>
            {fill(copy.comparisonVersionsValue, {
              screenerVersion: entry.screenerVersion,
              normalizationVersion: entry.normalizationVersion,
            })}
          </dd>
        </div>
        <div className={row}>
          <dt className="font-semibold text-ink-muted">{copy.comparisonEntryOutcomes}</dt>
          <dd>
            <ul className="space-y-0.5">
              {SIGNAL_IDS.map((signal) => {
                const outcome = entry.signalOutcomes[signal];
                return (
                  <li key={signal}>
                    {SIGNAL_LABELS[signal]}: {OUTCOME_LABELS[outcome]} ({outcome})
                  </li>
                );
              })}
            </ul>
          </dd>
        </div>
      </dl>
      {footer}
    </article>
  );
}
