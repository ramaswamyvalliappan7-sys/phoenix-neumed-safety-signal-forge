import { useId, useLayoutEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { DEFAULT_INTAKE_LIMITS } from '../core/intake/columns.ts';
import {
  PRIVACY_STRONG_REJECTED_RULE_ID,
  ROW_UNPARSEABLE_RULE_ID,
} from '../core/intake/import-diagnostics.ts';
import type { Finding, ImportReport, IsoDate, Severity } from '../core/types.ts';
import { SEVERITIES } from '../core/validation/config.ts';
import {
  isReferenceDate,
  type CaseFileInput,
  type ImportOutcome,
  type ImportService,
} from '../services/import-service.ts';
import { isScreeningEligible, type ScreenAfterImport } from '../services/browser-import-service.ts';
import type { BatchReader } from '../services/batch-reader.ts';
import type { AutomaticScreeningOutcome } from '../services/screening-service.ts';
import { Link } from 'react-router';
import { useAnnounce } from './announcer.ts';
import { buttonClasses } from './components/Button.tsx';
import { copy } from './copy.ts';
import { ImportHistory } from './ImportHistory.tsx';
import { RuleOutputLabel, SeverityLabel } from './labels.tsx';
import {
  isConfirmedWriter,
  readOnlyReasonText,
  useWriterState,
  type WriterStatusSource,
} from './StatusBar.tsx';

// Import page and Import_Report view (task 11.2; design 3, 12.4, 12.6, Error Handling;
// INT-1.2, INT-1.5, INT-2.9, INT-6.13, INT-8.4, INT-8.7, INT-9.6, INT-9.7).
//
// The page holds no import, privacy, validation, or storage logic. Every import goes through
// the accepted ImportService, which screens, validates, and commits through runWrite; the
// page only shows the Import_Report that the service returned. The Reference_Date check
// before submission uses the service's own isReferenceDate, and the service checks it again.
//
// The Import button is available only when the WriterCoordinator has confirmed this tab as
// the Writer_Tab; runWrite also refuses every write from any other tab. Every value that
// comes from a file or a report is rendered as a React text node, never as markup.
//
// Automatic duplicate screening (design 3 step 6, 5.11; ADS-2.1): after an import that
// stored cases, the submit handler (never a render or an effect, so re-rendering or
// navigation cannot start another run) calls screenAfterImport once. Its status is shown in
// its own section, apart from the Import_Report, and success is shown only when the
// ScreeningService reports a committed Screening_Run. The import is already committed and
// stays unchanged whatever the screening result.

/** Sample files shipped in public/samples (task 10.1), in the documented import order. */
export const SAMPLE_FILES = [
  { name: 'duplicate-sample-set-1-first-import.csv', description: copy.sampleFirstDescription },
  { name: 'duplicate-sample-set-2-second-import.csv', description: copy.sampleSecondDescription },
] as const;
export const SAMPLE_README = 'README.md';
// Relative to the page, so it works on any static host sub-path (base './', hash routing).
const SAMPLE_BASE = './samples/';

/** Today's date in UTC, YYYY-MM-DD. */
export function todayUtcDate(nowMs: number = Date.now()): IsoDate {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : whole,
  );
}

type Tone = 'success' | 'problem';

interface Outcome {
  id: number;
  tone: Tone;
  text: string;
  field?: 'file' | 'reference-date';
}

interface Shown {
  report: ImportReport;
  kind: 'saved' | 'file-rejected' | 'no-case';
}

function savedText(report: ImportReport): string {
  const { counts } = report;
  return fill(copy.importOutcomeSaved, {
    rowsRead: counts.rowsRead,
    casesStored: counts.casesStored,
    casesRejected: counts.casesRejected,
    rowsUnparseable: counts.rowsUnparseable,
    errors: counts.findingsBySeverity.Error,
    warnings: counts.findingsBySeverity.Warning,
    information: counts.findingsBySeverity.Information,
  });
}

/** What the page shows for one ImportService outcome. */
function describeOutcome(outcome: Exclude<ImportOutcome, { kind: 'repeat-detected' }>): {
  tone: Tone;
  text: string;
  shown: Shown | null;
} {
  if (outcome.kind === 'refused') return { tone: 'problem', text: outcome.message, shown: null };
  if (outcome.kind === 'not-saved') {
    const text =
      outcome.write.kind === 'not-writer' ? copy.importNotSavedNotWriter : outcome.write.message;
    return { tone: 'problem', text, shown: null };
  }
  const { report } = outcome;
  if (outcome.writeKind === 'import' && report.counts.casesStored > 0) {
    return { tone: 'success', text: savedText(report), shown: { report, kind: 'saved' } };
  }
  if (report.structuralRejections.length > 0) {
    return {
      tone: 'problem',
      text: copy.importOutcomeFileRejected,
      shown: { report, kind: 'file-rejected' },
    };
  }
  return {
    tone: 'problem',
    text: fill(copy.importOutcomeNoCaseStored, {
      rowsRead: report.counts.rowsRead,
      casesRejected: report.counts.casesRejected,
      rowsUnparseable: report.counts.rowsUnparseable,
    }),
    shown: { report, kind: 'no-case' },
  };
}

type RepeatDetected = Extract<ImportOutcome, { kind: 'repeat-detected' }>;

/** A repeated-content warning waiting for the user's choice; nothing has been saved. */
interface RepeatPending {
  id: number;
  file: CaseFileInput;
  referenceDate: IsoDate;
  outcome: RepeatDetected;
}

export interface ImportPageProps {
  writer: WriterStatusSource;
  /** The accepted ImportService of this tab; null when it could not be created. */
  importService: ImportService | null;
  /** Starts the automatic Screening_Run after a committed import; null when unavailable. */
  screenAfterImport?: ScreenAfterImport | null;
  /** Today's UTC date for the Reference_Date default. */
  todayUtc?: () => IsoDate;
  /** Read-only access to the stored Import_Batches ("Previously Imported Files"). */
  batchReader?: BatchReader | null;
}

interface ScreeningView {
  tone: Tone | 'running';
  text: string;
  /** Pairs listed for human review by a committed run; only then is the review link shown. */
  candidateCount?: number;
}

/** What the page shows for the automatic screening result (design 5.11). */
function describeScreening(result: AutomaticScreeningOutcome): ScreeningView {
  if (result.kind === 'committed') {
    return {
      tone: 'success',
      text: fill(copy.screeningAfterImportCompleted, {
        pairsCompared: result.run.pairsCompared,
        candidateCount: result.candidateCount,
        runId: result.run.screeningRunId,
      }),
      candidateCount: result.candidateCount,
    };
  }
  return {
    tone: 'problem',
    text: fill(copy.screeningAfterImportNotCompleted, { message: result.message }),
  };
}

export function ImportPage({
  writer,
  importService,
  screenAfterImport = null,
  todayUtc = todayUtcDate,
  batchReader = null,
}: ImportPageProps) {
  const announce = useAnnounce();
  const writerState = useWriterState(writer);
  const confirmed = isConfirmedWriter(writerState);
  const [file, setFile] = useState<CaseFileInput | null>(null);
  const [referenceDate, setReferenceDate] = useState<string>(() => todayUtc());
  const [phase, setPhase] = useState<'importing' | 'screening' | null>(null);
  const busy = phase !== null;
  const [screening, setScreening] = useState<ScreeningView | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const screeningAbort = useRef<AbortController | null>(null);
  const busyRef = useRef(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [repeat, setRepeat] = useState<RepeatPending | null>(null);
  // Increases after each confirmed commit, so "Previously Imported Files" is read again.
  const [historyVersion, setHistoryVersion] = useState(0);
  const repeatRef = useRef<HTMLElement>(null);
  const outcomeRef = useRef<HTMLDivElement>(null);
  const nextId = useRef(1);
  const ids = {
    file: useId(),
    fileHint: useId(),
    date: useId(),
    dateHint: useId(),
    availability: useId(),
    outcome: useId(),
  };

  // Focus moves to the outcome message after every submission (INT-9.7, design 12.6). A
  // layout effect moves it in the same commit that shows the message.
  useLayoutEffect(() => {
    if (outcome !== null) outcomeRef.current?.focus();
  }, [outcome]);
  // Focus moves to the repeated-content warning when it appears.
  useLayoutEffect(() => {
    if (repeat !== null) repeatRef.current?.focus();
  }, [repeat]);

  let availability: string | null = null;
  if (importService === null) availability = copy.importServiceUnavailable;
  else if (writerState.phase === 'not-started' || writerState.phase === 'requesting')
    availability = copy.importWriterPending;
  else if (!confirmed)
    availability = `${copy.importWriterUnavailable} ${copy.readOnlyReasonLabel} ${readOnlyReasonText(writerState.reason)}`;
  const canImport = availability === null && importService !== null;

  function finish(next: Omit<Outcome, 'id'>, nextShown: Shown | null) {
    const id = nextId.current;
    nextId.current += 1;
    setShown(nextShown);
    setOutcome({ ...next, id });
    announce(next.text);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Synchronous guard: a second activation before the re-render is ignored.
    if (busyRef.current || !canImport) return;
    if (file === null) {
      finish({ tone: 'problem', text: copy.importNoFileChosen, field: 'file' }, null);
      return;
    }
    if (!isReferenceDate(referenceDate)) {
      finish(
        { tone: 'problem', text: copy.importReferenceDateInvalid, field: 'reference-date' },
        null,
      );
      return;
    }
    await runImport(importService, file, referenceDate, null);
  }

  async function runImport(
    service: ImportService,
    chosen: CaseFileInput,
    date: IsoDate,
    confirmedFingerprint: string | null,
  ) {
    busyRef.current = true;
    setPhase('importing');
    setShown(null);
    setOutcome(null);
    setScreening(null);
    setRepeat(null);
    announce(copy.importProcessing);
    try {
      const result = await service.importCaseFile({
        file: chosen,
        referenceDate: date,
        ...(confirmedFingerprint === null
          ? {}
          : { confirmedRepeatFingerprint: confirmedFingerprint }),
      });
      if (result.kind === 'repeat-detected') {
        // Nothing was saved. The user chooses to cancel or to import again deliberately.
        const id = nextId.current;
        nextId.current += 1;
        setRepeat({ id, file: chosen, referenceDate: date, outcome: result });
        announce(copy.importRepeatAnnouncement);
        return;
      }
      const described = describeOutcome(result);
      finish({ tone: described.tone, text: described.text }, described.shown);
      // Only a commit that runWrite confirmed refreshes the history.
      if (result.kind === 'committed') setHistoryVersion((value) => value + 1);
      if (screenAfterImport !== null && isScreeningEligible(result)) {
        setPhase('screening');
        setScreening({ tone: 'running', text: copy.screeningAfterImportStarted });
        const controller = new AbortController();
        screeningAbort.current = controller;
        setCancelling(false);
        let view: ScreeningView;
        try {
          const screened = await screenAfterImport(result, {
            signal: controller.signal,
            onStatus: (status) => {
              if (status.kind === 'progress') setScreening({ tone: 'running', text: status.text });
            },
          });
          view = describeScreening(screened);
        } catch {
          view = { tone: 'problem', text: copy.screeningAfterImportUnexpected };
        }
        screeningAbort.current = null;
        setCancelling(false);
        setScreening(view);
        announce(view.text);
      }
    } catch {
      // The exception is not shown or kept: it could contain file content.
      finish({ tone: 'problem', text: copy.importUnexpectedFailure }, null);
    } finally {
      busyRef.current = false;
      setPhase(null);
    }
  }

  function confirmRepeat() {
    if (repeat === null || busyRef.current || !canImport || importService === null) return;
    void runImport(importService, repeat.file, repeat.referenceDate, repeat.outcome.fingerprint);
  }

  function cancelRepeat() {
    if (repeat === null || busyRef.current) return;
    setRepeat(null);
    finish({ tone: 'success', text: copy.importRepeatCancelled }, null);
  }

  function cancelScreening() {
    const controller = screeningAbort.current;
    if (controller === null || controller.signal.aborted) return;
    controller.abort();
    setCancelling(true);
    announce(copy.screeningCancelRequested);
  }

  const fileInvalid = outcome?.field === 'file';
  const dateInvalid = outcome?.field === 'reference-date';
  const describedBy = (...list: (string | false)[]) =>
    list.filter((item): item is string => item !== false).join(' ');

  return (
    <>
      <h1 className="mb-4 text-2xl font-semibold">{copy.navImport}</h1>
      <p className="mb-4 max-w-prose rounded-card border border-warning-text/40 bg-warning-bg px-4 py-3 font-semibold text-warning-text">
        {copy.noticeImportPage}
      </p>
      <p className="mb-6 max-w-prose">{copy.importIntro}</p>

      <form
        aria-label={copy.importFormLabel}
        noValidate
        onSubmit={(event) => void onSubmit(event)}
        className="mb-6 max-w-prose space-y-5 rounded-card border border-slate-200 bg-white p-4"
      >
        <div>
          <label htmlFor={ids.file} className="block font-semibold">
            {copy.importFileLabel}
          </label>
          <p id={ids.fileHint} className="mb-2 text-sm text-ink-muted">
            {fill(copy.importFileHint, {
              maxMegabytes: DEFAULT_INTAKE_LIMITS.maxBytes / (1024 * 1024),
              maxRows: DEFAULT_INTAKE_LIMITS.maxRows,
            })}
          </p>
          <input
            id={ids.file}
            type="file"
            accept=".csv,text/csv"
            aria-describedby={describedBy(ids.fileHint, fileInvalid && ids.outcome)}
            aria-invalid={fileInvalid || undefined}
            disabled={busy}
            onChange={(event) => {
              setFile(event.currentTarget.files?.[0] ?? null);
              setRepeat(null);
            }}
            className="block min-h-11 w-full max-w-full text-sm file:mr-3 file:min-h-11 file:rounded-control file:border file:border-primary file:bg-white file:px-4 file:py-2 file:font-medium file:text-primary"
          />
        </div>
        <div>
          <label htmlFor={ids.date} className="block font-semibold">
            {copy.importReferenceDateLabel}
          </label>
          <p id={ids.dateHint} className="mb-2 text-sm text-ink-muted">
            {copy.importReferenceDateHint}
          </p>
          <input
            id={ids.date}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            spellCheck={false}
            value={referenceDate}
            aria-describedby={describedBy(ids.dateHint, dateInvalid && ids.outcome)}
            aria-invalid={dateInvalid || undefined}
            disabled={busy}
            onChange={(event) => {
              setReferenceDate(event.currentTarget.value);
              setRepeat(null);
            }}
            className="min-h-11 w-48 max-w-full rounded-control border border-ink-muted px-3 py-2 tabular-nums"
          />
        </div>
        <div>
          <button
            type="submit"
            disabled={!canImport || busy}
            aria-describedby={availability === null ? undefined : ids.availability}
            className="min-h-11 min-w-11 rounded-control bg-primary px-6 py-2 font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-400"
          >
            {copy.importButton}
          </button>
          {availability !== null && (
            <p id={ids.availability} className="mt-2 text-sm">
              {availability}
            </p>
          )}
          {phase !== null && (
            <p className="mt-2 text-sm font-medium">
              {phase === 'importing' ? copy.importProcessing : copy.importWaitScreening}
            </p>
          )}
        </div>
      </form>

      {outcome !== null && (
        <OutcomeMessage outcome={outcome} id={ids.outcome} focusRef={outcomeRef} />
      )}
      {repeat !== null && (
        <RepeatWarning
          key={repeat.id}
          pending={repeat.outcome}
          focusRef={repeatRef}
          confirmDisabled={!canImport || busy}
          cancelDisabled={busy}
          onConfirm={confirmRepeat}
          onCancel={cancelRepeat}
        />
      )}
      {screening !== null && (
        <ScreeningStatus
          view={screening}
          cancelling={cancelling}
          onCancel={phase === 'screening' ? cancelScreening : null}
        />
      )}
      {shown !== null && <ImportReportView report={shown.report} kind={shown.kind} />}

      <ImportHistory reader={batchReader} version={historyVersion} />

      <SampleFiles />
    </>
  );
}

/**
 * The repeated-content warning (shown before anything is saved). Every batch value is a
 * stored value rendered as a React text node.
 */
function RepeatWarning({
  pending,
  focusRef,
  confirmDisabled,
  cancelDisabled,
  onConfirm,
  onCancel,
}: {
  pending: RepeatDetected;
  focusRef: RefObject<HTMLElement | null>;
  confirmDisabled: boolean;
  cancelDisabled: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const headingId = useId();
  return (
    <section
      ref={focusRef}
      tabIndex={-1}
      aria-labelledby={headingId}
      data-repeat-warning
      className="mb-6 max-w-prose rounded-card border border-warning-text/40 bg-warning-bg px-4 py-3 text-warning-text"
    >
      <h2 id={headingId} className="mb-2 text-lg font-semibold">
        {copy.importRepeatHeading}
      </h2>
      <p className="mb-2 font-medium">
        {fill(copy.importRepeatText, {
          caseCount: pending.caseCount,
          batchCount: pending.matches.length,
        })}
      </p>
      <p className="mb-2">{copy.importRepeatMethod}</p>
      <p className="mb-3">{copy.importRepeatMeaning}</p>
      <div
        role="region"
        aria-label={copy.importRepeatTableCaption}
        tabIndex={0}
        className="mb-3 max-h-72 max-w-full overflow-auto rounded-card border border-slate-200 bg-white text-ink"
      >
        <table className="min-w-full text-sm">
          <caption className="px-2 py-2 text-left font-semibold">
            {copy.importRepeatTableCaption}
          </caption>
          <thead className="bg-surface">
            <tr>
              <th scope="col" className="px-2 py-1 text-left">
                {copy.importRepeatColumnImportedAt}
              </th>
              <th scope="col" className="px-2 py-1 text-left">
                {copy.importRepeatColumnBatch}
              </th>
              <th scope="col" className="px-2 py-1 text-left">
                {copy.importRepeatColumnFile}
              </th>
              <th scope="col" className="px-2 py-1 text-right">
                {copy.importRepeatColumnCases}
              </th>
            </tr>
          </thead>
          <tbody>
            {pending.matches.map((match) => (
              <tr key={match.batchId} className="border-t border-slate-200 align-top">
                <td className="px-2 py-1 tabular-nums">{match.importedAt}</td>
                <td className="px-2 py-1 break-all">{match.batchId}</td>
                <td className="px-2 py-1 break-all">{match.fileName}</td>
                <td className="px-2 py-1 text-right tabular-nums">{match.storedCaseCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mb-3">{copy.importRepeatQuestion}</p>
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          disabled={cancelDisabled}
          onClick={onCancel}
          className={buttonClasses('primary')}
        >
          {copy.importRepeatCancel}
        </button>
        <button
          type="button"
          disabled={confirmDisabled}
          onClick={onConfirm}
          className={buttonClasses('secondary')}
        >
          {copy.importRepeatConfirm}
        </button>
      </div>
    </section>
  );
}

function ScreeningStatus({
  view,
  cancelling,
  onCancel,
}: {
  view: ScreeningView;
  cancelling: boolean;
  /** "Cancel screening" while the automatic run is in progress (design 5.10; task 14.1). */
  onCancel: (() => void) | null;
}) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      aria-busy={view.tone === 'running'}
      className={`mb-6 max-w-prose rounded-card border px-4 py-3 ${
        view.tone === 'problem'
          ? 'border-error-text/40 bg-error-bg text-error-text'
          : 'border-provenance-rule/40 bg-white text-ink'
      }`}
    >
      <h2 id={headingId} className="mb-1 text-lg font-semibold">
        {copy.screeningAfterImportHeading}
      </h2>
      <p className="font-medium">{view.text}</p>
      {/* The next step of the workflow, shown only after a committed Screening_Run (UX
          refinement F3). With no listed pair, the link still opens the page that explains
          what the empty result means. */}
      {view.tone === 'success' && view.candidateCount !== undefined && (
        <Link
          to="/duplicate-candidates"
          data-review-candidates
          className={`${buttonClasses(view.candidateCount > 0 ? 'primary' : 'secondary', { link: true })} mt-3`}
        >
          {view.candidateCount > 0 ? copy.importReviewCandidates : copy.importOpenCandidates}
        </Link>
      )}
      {view.tone === 'running' && onCancel !== null && (
        <div className="mt-3">
          {cancelling && <p className="mb-2 font-medium">{copy.screeningCancelRequested}</p>}
          <button
            type="button"
            disabled={cancelling}
            onClick={onCancel}
            className="min-h-11 min-w-11 rounded-control border border-primary bg-white px-6 py-2 font-semibold text-primary disabled:cursor-not-allowed disabled:border-slate-400 disabled:text-slate-500"
          >
            {copy.screeningCancel}
          </button>
        </div>
      )}
    </section>
  );
}

function OutcomeMessage({
  outcome,
  id,
  focusRef,
}: {
  outcome: Outcome;
  id: string;
  focusRef: RefObject<HTMLDivElement | null>;
}) {
  const problem = outcome.tone === 'problem';
  return (
    <div
      ref={focusRef}
      id={id}
      tabIndex={-1}
      className={`mb-6 max-w-prose rounded-card border px-4 py-3 ${
        problem
          ? 'border-error-text/40 bg-error-bg text-error-text'
          : 'border-primary/40 bg-white text-ink'
      }`}
    >
      {problem && <h2 className="mb-1 text-lg font-semibold">{copy.importErrorHeading}</h2>}
      <p className="font-medium">{outcome.text}</p>
    </div>
  );
}

function orNotRecorded(value: string | number | null): string {
  return value === null || value === '' ? copy.reportNotRecorded : String(value);
}

const RESULT_TEXT: Record<Shown['kind'], string> = {
  saved: copy.reportResultSaved,
  'file-rejected': copy.reportResultFileRejected,
  'no-case': copy.reportResultNoCase,
};

export function ImportReportView({ report, kind }: { report: ImportReport; kind: Shown['kind'] }) {
  const headingId = useId();
  const { counts } = report;
  const rules = Object.keys(report.severityConfiguration).sort();
  const fileRejected = report.structuralRejections.length > 0;
  return (
    <section aria-labelledby={headingId} className="mb-8 space-y-6">
      <h2 id={headingId} className="text-xl font-semibold">
        {copy.reportHeading}
      </h2>
      <p>
        <strong className="font-semibold">{copy.reportResultLabel}:</strong> {RESULT_TEXT[kind]}
      </p>

      <dl
        aria-label={copy.reportDetailsLabel}
        className="grid max-w-prose grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[max-content_1fr]"
      >
        <dt className="font-semibold">{copy.reportFileName}</dt>
        <dd className="break-all">{report.fileName}</dd>
        <dt className="font-semibold">{copy.reportReferenceDate}</dt>
        <dd className="tabular-nums">{report.referenceDate}</dd>
        <dt className="font-semibold">{copy.reportCreatedAt}</dt>
        <dd className="tabular-nums">{report.createdAt}</dd>
        <dt className="font-semibold">{copy.reportId}</dt>
        <dd className="break-all">{report.reportId}</dd>
        <dt className="font-semibold">{copy.reportBatchId}</dt>
        <dd className={report.batchId === null ? '' : 'break-all'}>
          {report.batchId ?? copy.reportNoBatch}
        </dd>
      </dl>

      <section aria-labelledby={`${headingId}-counts`}>
        <h3 id={`${headingId}-counts`} className="mb-2 text-lg font-semibold">
          {copy.reportCountsHeading}
        </h3>
        <dl className="grid max-w-prose grid-cols-[1fr_max-content] gap-x-4 gap-y-1">
          <dt>{copy.reportRowsRead}</dt>
          <dd className="text-right tabular-nums">{counts.rowsRead}</dd>
          <dt>{copy.reportCasesStored}</dt>
          <dd className="text-right tabular-nums">{counts.casesStored}</dd>
          <dt>{copy.reportCasesRejected}</dt>
          <dd className="text-right tabular-nums">{counts.casesRejected}</dd>
          <dt>{copy.reportRowsUnparseable}</dt>
          <dd className="text-right tabular-nums">{counts.rowsUnparseable}</dd>
        </dl>
        <h4 className="mt-3 mb-1 font-semibold">{copy.reportFindingsBySeverity}</h4>
        <ul className="flex flex-wrap gap-3">
          {SEVERITIES.map((severity) => (
            <li key={severity} className="flex items-center gap-2">
              <SeverityLabel severity={severity} />
              <span className="tabular-nums">{counts.findingsBySeverity[severity]}</span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby={`${headingId}-file`}>
        <h3 id={`${headingId}-file`} className="mb-2 text-lg font-semibold">
          {copy.reportFileLevelHeading}
        </h3>
        <p className="mb-2 max-w-prose text-sm text-ink-muted">{copy.reportFileLevelIntro}</p>
        {fileRejected ? (
          <ul className="max-w-prose list-disc space-y-1 pl-6">
            {report.structuralRejections.map((item) => (
              <li key={item.reason}>{item.message}</li>
            ))}
          </ul>
        ) : (
          <p>{copy.reportFileLevelNone}</p>
        )}
      </section>

      <section aria-labelledby={`${headingId}-rows`}>
        <h3 id={`${headingId}-rows`} className="mb-2 text-lg font-semibold">
          {copy.reportRowFindingsHeading}
        </h3>
        <p className="mb-3 max-w-prose text-sm text-ink-muted">
          {fill(copy.reportRowFindingsIntro, {
            strongRuleId: PRIVACY_STRONG_REJECTED_RULE_ID,
            unparseableRuleId: ROW_UNPARSEABLE_RULE_ID,
          })}
        </p>
        {fileRejected ? (
          <p>{copy.reportRowFindingsFileRejected}</p>
        ) : report.rowFindings.length === 0 ? (
          <p>{copy.reportRowFindingsNone}</p>
        ) : (
          SEVERITIES.map((severity) => (
            <SeverityGroup
              key={severity}
              severity={severity}
              findings={report.rowFindings.filter((finding) => finding.severity === severity)}
            />
          ))
        )}
      </section>

      <section aria-labelledby={`${headingId}-severity`}>
        <h3 id={`${headingId}-severity`} className="mb-2 text-lg font-semibold">
          {copy.reportSeverityConfigHeading}
        </h3>
        <p className="mb-2 max-w-prose text-sm text-ink-muted">{copy.reportSeverityConfigIntro}</p>
        <p className="mb-2">
          <strong className="font-semibold">{copy.reportSeverityConfigId}:</strong>{' '}
          <span className="break-all">{report.severityConfigurationId}</span>
        </p>
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center font-medium text-primary underline">
            {fill(copy.reportSeverityConfigShow, { count: rules.length })}
          </summary>
          <div className="max-w-full overflow-x-auto">
            <table className="mt-2 text-sm">
              <caption className="mb-1 text-left font-semibold">
                {copy.reportSeverityConfigCaption}
              </caption>
              <thead>
                <tr>
                  <th scope="col" className="px-2 py-1 text-left">
                    {copy.reportColumnRuleId}
                  </th>
                  <th scope="col" className="px-2 py-1 text-left">
                    {copy.reportColumnSeverity}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rules.map((rule) => {
                  const severity = report.severityConfiguration[rule];
                  return (
                    <tr key={rule} className="border-t border-slate-200">
                      <td className="px-2 py-1 font-mono">{rule}</td>
                      <td className="px-2 py-1">
                        {severity === undefined ? null : <SeverityLabel severity={severity} />}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </details>
      </section>

      <section aria-labelledby={`${headingId}-notice`}>
        <h3 id={`${headingId}-notice`} className="mb-2 text-lg font-semibold">
          {copy.reportNoticeHeading}
        </h3>
        <p className="max-w-prose">{report.notice}</p>
      </section>
    </section>
  );
}

function SeverityGroup({ severity, findings }: { severity: Severity; findings: Finding[] }) {
  const caption = fill(copy.reportSeverityGroupCaption, { severity });
  if (findings.length === 0) return null;
  return (
    <div className="mb-5">
      <h4 className="mb-2 flex items-center gap-2 font-semibold">
        <SeverityLabel severity={severity} />
        <span className="tabular-nums">
          {fill(copy.reportSeverityGroupHeading, { severity, count: findings.length })}
        </span>
      </h4>
      <div
        role="region"
        aria-label={caption}
        tabIndex={0}
        className="max-w-full overflow-x-auto rounded-card border border-slate-200 bg-white"
      >
        <table className="min-w-full text-sm">
          <caption className="px-2 py-2 text-left font-semibold">
            <span className="mr-2">{caption}</span> <RuleOutputLabel />
          </caption>
          <thead className="bg-surface">
            <tr>
              <th scope="col" className="px-2 py-1 text-left">
                {copy.reportColumnRow}
              </th>
              <th scope="col" className="px-2 py-1 text-left">
                {copy.reportColumnCaseReference}
              </th>
              <th scope="col" className="px-2 py-1 text-left">
                {copy.reportColumnRecordId}
              </th>
              <th scope="col" className="px-2 py-1 text-left">
                {copy.reportColumnField}
              </th>
              <th scope="col" className="px-2 py-1 text-left">
                {copy.reportColumnRuleId}
              </th>
              <th scope="col" className="px-2 py-1 text-left">
                {copy.reportColumnSeverity}
              </th>
              <th scope="col" className="px-2 py-1 text-left">
                {copy.reportColumnMessage}
              </th>
            </tr>
          </thead>
          <tbody>
            {findings.map((finding) => (
              <tr key={finding.findingId} className="border-t border-slate-200 align-top">
                <td className="px-2 py-1 tabular-nums">{orNotRecorded(finding.rowNumber)}</td>
                <td className="px-2 py-1">{orNotRecorded(finding.caseReference)}</td>
                <td className="px-2 py-1 break-all">
                  {finding.recordId ?? copy.reportRowNotStored}
                </td>
                <td className="px-2 py-1 font-mono">{finding.field}</td>
                <td className="px-2 py-1 font-mono">{finding.ruleId}</td>
                <td className="px-2 py-1">{finding.severity}</td>
                <td className="min-w-64 px-2 py-1">{finding.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SampleFiles() {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="max-w-prose">
      <h2 id={headingId} className="mb-2 text-xl font-semibold">
        {copy.samplesHeading}
      </h2>
      <p className="mb-3">{copy.samplesIntro}</p>
      <ol className="mb-3 list-decimal space-y-2 pl-6">
        {SAMPLE_FILES.map((sample) => (
          <li key={sample.name}>
            <a
              href={`${SAMPLE_BASE}${sample.name}`}
              download={sample.name}
              className="inline-flex min-h-11 items-center break-all text-primary underline"
            >
              {sample.name}
            </a>
            <span className="block text-sm">{sample.description}</span>
          </li>
        ))}
      </ol>
      <p>
        <a
          href={`${SAMPLE_BASE}${SAMPLE_README}`}
          className="inline-flex min-h-11 items-center text-primary underline"
        >
          {SAMPLE_README}
        </a>
        <span className="block text-sm">{copy.sampleReadmeDescription}</span>
      </p>
    </section>
  );
}
