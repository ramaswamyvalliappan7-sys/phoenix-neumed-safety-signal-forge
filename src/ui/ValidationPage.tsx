import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import type { IsoDate, Severity } from '../core/types.ts';
import {
  DEFAULT_VALIDATION_CONFIG_FILE,
  IMPORT_RULE_IDS,
  checkValidationConfigFile,
  type ValidationConfigCheck,
} from '../core/validation/config.ts';
import { SEVERITY_ORDER } from '../services/case-reader.ts';
import { isReferenceDate } from '../services/import-service.ts';
import type {
  ValidationOutcome,
  ValidationRefusalReason,
  ValidationRequest,
} from '../services/validation-service.ts';
import type { ExportService } from '../services/export-service.ts';
import type { ValidationOverview, ValidationRunReader } from '../services/validation-run-reader.ts';
import { useAnnounce } from './announcer.ts';
import { copy } from './copy.ts';
import { ExportPanel } from './ExportPanel.tsx';
import { todayUtcDate } from './ImportPage.tsx';
import { RuleOutputLabel, SeverityLabel } from './labels.tsx';
import {
  isConfirmedWriter,
  readOnlyReasonText,
  useWriterState,
  type WriterStatusSource,
} from './StatusBar.tsx';

// Validation page (task 13.2; design 4, 12.4, 12.6, Error Handling; INT-6.1, INT-6.2,
// INT-6.4, INT-6.13, INT-6.14, INT-7.2, INT-9.3, INT-9.5 to INT-9.7).
//
// The page holds no validation or storage logic. "Run validation on all cases" calls the
// accepted ValidationService, which applies the deterministic rules and commits a new
// ValidationRun through runWrite; success is shown only when the service reports that the
// write committed. The Reference_Date check before submission uses the same isReferenceDate
// as the service, which checks it again; the entered text is never changed.
//
// The button is available only when the WriterCoordinator has confirmed this tab as the
// Writer_Tab; runWrite also refuses every write from any other tab and re-checks the role
// immediately before committing. The stored validation runs and the rule catalogue are read
// only, so they are shown in a Read_Only_Tab too. Stored values are rendered as React text
// nodes, never as markup. Error details are never shown or kept.

/** Starts "Run validation on all cases" through the accepted ValidationService. */
export type ValidateAllCases = (request: ValidationRequest) => Promise<ValidationOutcome>;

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
  dateInvalid: boolean;
}

type Loaded<T> = { status: 'loading' } | { status: 'loaded'; value: T } | { status: 'failed' };

const CELL = 'px-3 py-2 text-left align-top';

const REFUSAL_TEXT: Readonly<Record<ValidationRefusalReason, string>> = {
  'invalid-reference-date': copy.validationReferenceDateInvalid,
  'invalid-configuration': copy.validationConfigurationInvalid,
  'no-cases': copy.validationNoCases,
};

/** The text shown and announced for one ValidationService outcome. */
export function validationOutcomeText(outcome: ValidationOutcome): { tone: Tone; text: string } {
  if (outcome.kind === 'refused') return { tone: 'problem', text: REFUSAL_TEXT[outcome.reason] };
  if (outcome.kind === 'not-saved') {
    const text =
      outcome.write.kind === 'not-writer'
        ? copy.validationNotSavedNotWriter
        : fill(copy.validationNotSaved, { message: outcome.write.message });
    return { tone: 'problem', text };
  }
  return {
    tone: 'success',
    text: fill(copy.validationSaved, {
      caseCount: outcome.caseCount,
      errors: outcome.findingsBySeverity.Error,
      warnings: outcome.findingsBySeverity.Warning,
      information: outcome.findingsBySeverity.Information,
      runId: outcome.run.validationRunId,
      referenceDate: outcome.run.referenceDate,
    }),
  };
}

export interface ValidationPageProps {
  writer: WriterStatusSource;
  /** The accepted ValidationService of this tab; null when it could not be created. */
  validateAllCases: ValidateAllCases | null;
  /** Read-only access to the stored validation runs; null when storage is unavailable. */
  reader: ValidationRunReader | null;
  /** The validation configuration whose rules are shown; defaults to the bundled file. */
  configFile?: unknown;
  /** Today's UTC date for the Reference_Date offered in the form (design 4, S18). */
  todayUtc?: () => IsoDate;
  /** CSV export of the validation report (task 20.1); the panel is shown only when given (null: unavailable). */
  exporter?: ExportService | null | undefined;
}

export function ValidationPage({
  writer,
  validateAllCases,
  reader,
  configFile = DEFAULT_VALIDATION_CONFIG_FILE,
  todayUtc = todayUtcDate,
  exporter,
}: ValidationPageProps) {
  const announce = useAnnounce();
  const writerState = useWriterState(writer);
  const confirmed = isConfirmedWriter(writerState);
  const config = useMemo(() => checkValidationConfigFile(configFile), [configFile]);
  const [referenceDate, setReferenceDate] = useState<string>(() => todayUtc());
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const outcomeRef = useRef<HTMLDivElement>(null);
  const nextId = useRef(1);
  const [reloadKey, setReloadKey] = useState(0);
  const [overview, setOverview] = useState<Loaded<ValidationOverview>>({ status: 'loading' });
  const ids = {
    date: useId(),
    dateHint: useId(),
    availability: useId(),
    outcome: useId(),
    formHeading: useId(),
  };

  useEffect(() => {
    if (reader === null) return undefined;
    let active = true;
    Promise.resolve()
      .then(() => reader.readOverview())
      .then(
        (value) => {
          if (active) setOverview({ status: 'loaded', value });
        },
        () => {
          // The error is not shown or kept: it could contain stored content.
          if (active) setOverview({ status: 'failed' });
        },
      );
    return () => {
      active = false;
    };
  }, [reader, reloadKey]);

  // Focus moves to the outcome message after every attempt (INT-9.7, design 12.6).
  useLayoutEffect(() => {
    if (outcome !== null) outcomeRef.current?.focus();
  }, [outcome]);

  let availability: string | null = null;
  if (validateAllCases === null || !config.ok) availability = copy.validationServiceUnavailable;
  else if (writerState.phase === 'not-started' || writerState.phase === 'requesting')
    availability = copy.validationWriterPending;
  else if (!confirmed)
    availability = `${copy.validationWriterUnavailable} ${copy.readOnlyReasonLabel} ${readOnlyReasonText(writerState.reason)}`;
  const canRun = availability === null && validateAllCases !== null;

  let ready: string | null = null;
  if (canRun && !busy && overview.status === 'loaded') {
    ready =
      overview.value.caseCount > 0
        ? fill(copy.validationReady, { count: overview.value.caseCount })
        : copy.validationReadyNoCases;
  }

  function finish(tone: Tone, text: string, dateInvalid = false) {
    const id = nextId.current;
    nextId.current += 1;
    setOutcome({ id, tone, text, dateInvalid });
    announce(text);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Synchronous guard: a second activation before the re-render is ignored.
    if (busyRef.current || !canRun) return;
    if (!isReferenceDate(referenceDate)) {
      finish('problem', copy.validationReferenceDateInvalid, true);
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setOutcome(null);
    announce(copy.validationRunning);
    try {
      const result = await validateAllCases({ referenceDate });
      const described = validationOutcomeText(result);
      finish(
        described.tone,
        described.text,
        result.kind === 'refused' && result.reason === 'invalid-reference-date',
      );
      if (result.kind === 'committed') setReloadKey((key) => key + 1);
    } catch {
      // The exception is not shown or kept: it could contain stored content.
      finish('problem', copy.validationUnexpectedFailure);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const dateInvalid = outcome?.dateInvalid === true;
  const describedBy = [ids.dateHint, dateInvalid ? ids.outcome : null]
    .filter((item): item is string => item !== null)
    .join(' ');

  return (
    <>
      <h1 className="mb-4 text-2xl font-semibold">{copy.navValidation}</h1>
      <p className="mb-2 max-w-prose">{copy.validationIntro}</p>
      <p className="mb-6 max-w-prose">{copy.validationMipNote}</p>

      <section aria-labelledby={ids.formHeading} className="mb-6 max-w-prose">
        <h2 id={ids.formHeading} className="mb-2 text-xl font-semibold">
          {copy.validationFormHeading}
        </h2>
        <form
          aria-label={copy.validationFormLabel}
          noValidate
          onSubmit={(event) => void onSubmit(event)}
          className="space-y-5 rounded-card border border-slate-200 bg-white p-4"
        >
          <div>
            <label htmlFor={ids.date} className="block font-semibold">
              {copy.importReferenceDateLabel}
            </label>
            <p id={ids.dateHint} className="mb-2 text-sm text-ink-muted">
              {copy.validationReferenceDateHint}
            </p>
            <input
              id={ids.date}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              spellCheck={false}
              value={referenceDate}
              aria-describedby={describedBy}
              aria-invalid={dateInvalid || undefined}
              disabled={busy}
              onChange={(event) => setReferenceDate(event.currentTarget.value)}
              className="min-h-11 w-48 max-w-full rounded-control border border-slate-400 px-3 py-2 tabular-nums"
            />
          </div>
          <div>
            <button
              type="submit"
              disabled={!canRun || busy}
              aria-describedby={availability === null ? undefined : ids.availability}
              className="min-h-11 min-w-11 rounded-control bg-primary px-6 py-2 font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-400"
            >
              {copy.validationRunButton}
            </button>
            {availability !== null && (
              <p id={ids.availability} className="mt-2 text-sm">
                {availability}
              </p>
            )}
            {busy && <p className="mt-2 text-sm font-medium">{copy.validationRunning}</p>}
            {ready !== null && <p className="mt-2 text-sm">{ready}</p>}
          </div>
        </form>
      </section>

      {outcome !== null && (
        <div
          ref={outcomeRef}
          id={ids.outcome}
          tabIndex={-1}
          className={`mb-6 max-w-prose rounded-card border px-4 py-3 ${
            outcome.tone === 'problem'
              ? 'border-error-text/40 bg-error-bg text-error-text'
              : 'border-primary/40 bg-white text-ink'
          }`}
        >
          {outcome.tone === 'problem' && (
            <h2 className="mb-1 text-lg font-semibold">{copy.validationErrorHeading}</h2>
          )}
          <p className="font-medium">{outcome.text}</p>
        </div>
      )}

      <StoredRuns reader={reader} overview={overview} />
      {exporter !== undefined && <ExportPanel exporter={exporter} type="validation-report" />}
      <RuleCatalogue config={config} />
    </>
  );
}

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

function SeverityCounts({ counts }: { counts: Record<Severity, number> }) {
  return (
    <ul className="flex flex-wrap gap-2">
      {SEVERITY_ORDER.map((severity) => (
        <li key={severity} className="flex items-center gap-1">
          <SeverityLabel severity={severity} />
          <span className="tabular-nums">{counts[severity]}</span>
        </li>
      ))}
    </ul>
  );
}

function StoredRuns({
  reader,
  overview,
}: {
  reader: ValidationRunReader | null;
  overview: Loaded<ValidationOverview>;
}) {
  const headingId = useId();
  let body;
  if (reader === null) body = <ProblemMessage text={copy.validationRunsUnavailable} />;
  else if (overview.status === 'loading')
    body = <p aria-busy="true">{copy.validationRunsLoading}</p>;
  else if (overview.status === 'failed')
    body = <ProblemMessage text={copy.validationRunsReadFailed} />;
  else if (overview.value.runs.length === 0) body = <p>{copy.validationRunsEmpty}</p>;
  else {
    body = (
      <div
        role="region"
        aria-label={copy.validationRunsCaption}
        tabIndex={0}
        className="max-w-full overflow-x-auto rounded-card border border-slate-200 bg-white"
      >
        <table className="min-w-full border-collapse text-sm">
          <caption className="px-3 py-2 text-left font-semibold">
            {copy.validationRunsCaption}
          </caption>
          <thead className="bg-slate-100">
            <tr>
              <th scope="col" className={CELL}>
                {copy.validationRunsColumnId}
              </th>
              <th scope="col" className={CELL}>
                {copy.validationRunsColumnCreatedAt}
              </th>
              <th scope="col" className={CELL}>
                {copy.validationRunsColumnReferenceDate}
              </th>
              <th scope="col" className={CELL}>
                {copy.validationRunsColumnSeverityConfiguration}
              </th>
              <th scope="col" className={CELL}>
                {copy.validationRunsColumnCases}
              </th>
              <th scope="col" className={CELL}>
                {copy.validationRunsColumnFindings}
              </th>
            </tr>
          </thead>
          <tbody>
            {overview.value.runs.map(({ run, findingsBySeverity }) => (
              <tr key={run.validationRunId} className="border-t border-slate-200">
                <th scope="row" className={`${CELL} font-normal [overflow-wrap:anywhere]`}>
                  {run.validationRunId}
                </th>
                <td className={`${CELL} tabular-nums [overflow-wrap:anywhere]`}>
                  <time dateTime={run.createdAt}>{run.createdAt}</time>
                </td>
                <td className={`${CELL} tabular-nums`}>{run.referenceDate}</td>
                <td className={`${CELL} [overflow-wrap:anywhere]`}>
                  {run.severityConfigurationId}
                </td>
                <td className={`${CELL} tabular-nums`}>{run.recordIds.length}</td>
                <td className={CELL}>
                  <SeverityCounts counts={findingsBySeverity} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return (
    <section aria-labelledby={headingId} className="mb-8">
      <h2 id={headingId} className="mb-2 flex flex-wrap items-center gap-2 text-xl font-semibold">
        {copy.validationRunsHeading} <RuleOutputLabel />
      </h2>
      <p className="mb-3 max-w-prose">{copy.validationRunsIntro}</p>
      {body}
    </section>
  );
}

function RuleCatalogue({ config }: { config: ValidationConfigCheck }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="mb-8">
      <h2 id={headingId} className="mb-2 flex flex-wrap items-center gap-2 text-xl font-semibold">
        {copy.validationCatalogueHeading} <RuleOutputLabel />
      </h2>
      <p className="mb-2 max-w-prose font-semibold">{copy.validationCatalogueDefaults}</p>
      {!config.ok ? (
        <div
          role="alert"
          className="max-w-prose rounded-card border border-error-text/40 bg-error-bg px-4 py-3 text-error-text"
        >
          <p className="mb-2 font-medium">{copy.validationCatalogueUnavailable}</p>
          <ul className="list-disc pl-5">
            {config.problems.map((problem, index) => (
              <li key={index}>{problem}</li>
            ))}
          </ul>
        </div>
      ) : (
        <>
          <p className="mb-2 max-w-prose">{copy.validationCatalogueIntro}</p>
          <p className="mb-3 max-w-prose text-sm">
            {fill(copy.validationCatalogueConfiguration, {
              label: config.file.label,
              status: config.file.approvalStatus,
            })}
          </p>
          <div
            role="region"
            aria-label={copy.validationCatalogueCaption}
            tabIndex={0}
            className="max-w-full overflow-x-auto rounded-card border border-slate-200 bg-white"
          >
            <table className="min-w-full border-collapse text-sm">
              <caption className="px-3 py-2 text-left font-semibold">
                {copy.validationCatalogueCaption}
              </caption>
              <thead className="bg-slate-100">
                <tr>
                  <th scope="col" className={CELL}>
                    {copy.validationCatalogueColumnRule}
                  </th>
                  <th scope="col" className={CELL}>
                    {copy.validationCatalogueColumnDescription}
                  </th>
                  <th scope="col" className={CELL}>
                    {copy.validationCatalogueColumnSeverity}
                  </th>
                  <th scope="col" className={CELL}>
                    {copy.validationCatalogueColumnApplied}
                  </th>
                </tr>
              </thead>
              <tbody>
                {config.file.rules.map((rule) => (
                  <tr key={rule.id} className="border-t border-slate-200">
                    <th scope="row" className={`${CELL} font-normal [overflow-wrap:anywhere]`}>
                      {rule.id}
                    </th>
                    <td className={`${CELL} max-w-prose`}>{rule.description}</td>
                    <td className={CELL}>
                      <SeverityLabel severity={rule.severity} />
                    </td>
                    <td className={CELL}>
                      {IMPORT_RULE_IDS.includes(rule.id)
                        ? copy.validationCatalogueAppliedImport
                        : copy.validationCatalogueAppliedEachRun}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
