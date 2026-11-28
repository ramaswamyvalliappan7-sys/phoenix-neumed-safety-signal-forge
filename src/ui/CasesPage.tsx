import { useEffect, useId, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import type { IsoUtc, Normalization, RecordId, Severity, SourceValue } from '../core/types.ts';
import {
  SEVERITY_ORDER,
  countBySeverity,
  matchNormalizations,
  sourceDataFields,
  type CaseDetailData,
  type CaseListEntry,
  type CaseReader,
} from '../services/case-reader.ts';
import { copy } from './copy.ts';
import { RuleOutputLabel, SeverityLabel } from './labels.tsx';

// Case list and Case detail views (task 11.3; design 4, 12.2, 12.4, 12.6; INT-1.6, INT-3.4,
// INT-4.1, INT-4.8, INT-5.1 to INT-5.4, INT-5.10, INT-7.1, INT-9.3; ADS-1.4, ADS-1.5).
//
// Both views only read. They use the CaseReader, which reads the Local_Store and never
// writes, so they work in a Writer_Tab and in a Read_Only_Tab and never ask for writer
// access. They show stored data as stored: Source_Data, the stored Normalized_Values beside
// it, and the stored Rule_Output Findings. Nothing is normalized, validated, or screened
// again here. Every value from a case is rendered as a React text node, never as markup
// (INT-1.6, design 12.6). Search, filters, and sort controls are added by task 13.1; human
// comments by a later task.

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : whole,
  );
}

/** The hash route of the Case detail view of one Record_ID. */
export function caseDetailPath(recordId: RecordId): string {
  return `/cases/${encodeURIComponent(recordId)}`;
}

type Loaded<T> = { status: 'loading' } | { status: 'loaded'; value: T } | { status: 'failed' };

const TEXT_WRAP = 'whitespace-pre-wrap [overflow-wrap:anywhere]';
const CELL = 'px-3 py-2 text-left align-top';

/** A Source_Data value, keeping blank, stated-unknown, and redacted values distinguishable. */
export function SourceValueText({ value }: { value: SourceValue }) {
  if (value.blank) return <span className="italic text-ink-muted">{copy.caseValueBlank}</span>;
  let tag: string | null = null;
  if (value.redacted) tag = copy.caseValueRedacted;
  else if (value.explicitUnknown) tag = copy.caseValueStatedUnknown;
  return (
    <>
      <span className={TEXT_WRAP}>{value.text}</span>
      {tag !== null && (
        <span className="ml-2 inline-block rounded-control border border-slate-400 px-1.5 text-sm font-medium text-ink-muted">
          {tag}
        </span>
      )}
    </>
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

function ImportDate({ importedAt }: { importedAt: IsoUtc | null }) {
  if (importedAt === null) return <>{copy.caseImportTimeUnknown}</>;
  const date = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T/.test(importedAt) ? importedAt.slice(0, 10) : null;
  if (date === null) return <span className="break-all">{importedAt}</span>;
  return (
    <time dateTime={importedAt} className="tabular-nums">
      {date}
    </time>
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

// ---------------------------------------------------------------------------------------
// Case list
// ---------------------------------------------------------------------------------------

export function CaseListPage({ reader }: { reader: CaseReader | null }) {
  return (
    <>
      <h1 className="mb-4 text-2xl font-semibold">{copy.navCases}</h1>
      <p className="mb-4 max-w-prose">{copy.casesIntro}</p>
      {reader === null ? (
        <ProblemMessage text={copy.casesUnavailable} />
      ) : (
        <CaseListLoader reader={reader} />
      )}
    </>
  );
}

function CaseListLoader({ reader }: { reader: CaseReader }) {
  const [state, setState] = useState<Loaded<CaseListEntry[]>>({ status: 'loading' });
  useEffect(() => {
    let active = true;
    Promise.resolve()
      .then(() => reader.listCases())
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

  if (state.status === 'loading') return <p aria-busy="true">{copy.casesLoading}</p>;
  if (state.status === 'failed') return <ProblemMessage text={copy.casesReadFailed} />;
  if (state.value.length === 0) {
    return (
      <div className="max-w-prose rounded-card border border-slate-200 bg-white px-4 py-3">
        <p className="mb-2">{copy.casesEmpty}</p>
        <Link to="/import" className="inline-flex min-h-11 items-center text-primary underline">
          {copy.casesEmptyLink}
        </Link>
      </div>
    );
  }
  return <CaseTable entries={state.value} />;
}

function CaseTable({ entries }: { entries: CaseListEntry[] }) {
  return (
    <>
      <p className="mb-3 tabular-nums">{fill(copy.casesCount, { count: entries.length })}</p>
      <div
        role="region"
        aria-label={copy.casesTableCaption}
        tabIndex={0}
        className="max-w-full overflow-x-auto rounded-card border border-slate-200 bg-white"
      >
        <table className="min-w-full text-sm">
          <caption className="px-3 py-2 text-left font-semibold">{copy.casesTableCaption}</caption>
          <thead className="bg-surface">
            <tr>
              <th scope="col" className={CELL}>
                {copy.caseColumnRecordId}
              </th>
              <th scope="col" className={CELL}>
                {copy.caseColumnCaseReference}
              </th>
              <th scope="col" className={CELL}>
                {copy.caseColumnFindings}
              </th>
              <th scope="col" className={CELL}>
                {copy.caseColumnImportDate}
              </th>
              <th scope="col" className={CELL}>
                {copy.caseColumnBatchId}
              </th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => (
              <tr key={entry.recordId} className="border-t border-slate-200">
                <th scope="row" className={`${CELL} font-normal`}>
                  <Link
                    to={caseDetailPath(entry.recordId)}
                    className="inline-flex min-h-11 items-center font-mono break-all text-primary underline"
                  >
                    {entry.recordId}
                  </Link>
                </th>
                <td className={`${CELL} min-w-28`}>
                  <SourceValueText value={entry.caseReference} />
                </td>
                <td className={`${CELL} min-w-48`}>
                  <SeverityCounts counts={entry.findingCounts} />
                </td>
                <td className={CELL}>
                  <ImportDate importedAt={entry.importedAt} />
                </td>
                <td className={`${CELL} font-mono break-all`}>
                  {entry.batchId ?? copy.caseBatchUnknown}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------------
// Case detail
// ---------------------------------------------------------------------------------------

function BackToList() {
  return (
    <p className="mb-2">
      <Link to="/cases" className="inline-flex min-h-11 items-center text-primary underline">
        {copy.caseBackToList}
      </Link>
    </p>
  );
}

export function CaseDetailPage({ reader }: { reader: CaseReader | null }) {
  const { recordId = '' } = useParams();
  if (reader === null) {
    return (
      <>
        <BackToList />
        <h1 className="mb-4 text-2xl font-semibold">{copy.caseDetailHeading}</h1>
        <ProblemMessage text={copy.casesUnavailable} />
      </>
    );
  }
  // A new loader per Record_ID, so that a different case never shows the previous one.
  return <CaseDetailLoader key={recordId} reader={reader} recordId={recordId} />;
}

function CaseDetailLoader({ reader, recordId }: { reader: CaseReader; recordId: string }) {
  const [state, setState] = useState<Loaded<CaseDetailData | null>>({ status: 'loading' });
  useEffect(() => {
    let active = true;
    Promise.resolve()
      .then(() => reader.getCase(recordId))
      .then(
        (value) => {
          if (active) setState({ status: 'loaded', value });
        },
        () => {
          if (active) setState({ status: 'failed' });
        },
      );
    return () => {
      active = false;
    };
  }, [reader, recordId]);

  if (state.status === 'loaded' && state.value === null) {
    return (
      <>
        <BackToList />
        <h1 className="mb-4 text-2xl font-semibold">{copy.caseNotFoundHeading}</h1>
        <p className="max-w-prose">{copy.caseNotFoundBody}</p>
      </>
    );
  }
  return (
    <>
      <BackToList />
      <h1 className="mb-4 text-2xl font-semibold">{copy.caseDetailHeading}</h1>
      {state.status === 'loading' && <p aria-busy="true">{copy.caseDetailLoading}</p>}
      {state.status === 'failed' && <ProblemMessage text={copy.caseDetailReadFailed} />}
      {state.status === 'loaded' && state.value !== null && <CaseDetailView data={state.value} />}
    </>
  );
}

function NormalizedText({ normalization }: { normalization: Normalization | undefined }) {
  if (normalization === undefined) {
    return <span className="text-ink-muted">{copy.caseNormalizedNone}</span>;
  }
  return (
    <>
      <span className={TEXT_WRAP}>{String(normalization.normalized)}</span>
      <span className="block text-sm text-ink-muted">
        {fill(copy.caseNormalizationMethod, { method: normalization.method })}
      </span>
    </>
  );
}

function ScrollTable({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className="max-w-full overflow-x-auto rounded-card border border-slate-200 bg-white"
    >
      {children}
    </div>
  );
}

/** The content of one case (header and sections); pure, for the given stored data. */
export function CaseDetailView({ data }: { data: CaseDetailData }) {
  const { record, findings, validationRun, findingsWithMissingRun } = data;
  const fields = sourceDataFields(record);
  const { byField, unmatched } = matchNormalizations(fields, record.normalizations);
  const id = useId();
  const ids = {
    source: `${id}-source`,
    other: `${id}-other`,
    rule: `${id}-rule`,
    ai: `${id}-ai`,
    final: `${id}-final`,
  };
  return (
    <>
      <dl
        aria-label={copy.caseIdentificationLabel}
        className="mb-8 grid max-w-prose grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[max-content_1fr]"
      >
        <dt className="font-semibold">{copy.caseRecordId}</dt>
        <dd className="font-mono break-all">{record.recordId}</dd>
        <dt className="font-semibold">{copy.caseCaseReference}</dt>
        <dd>
          <SourceValueText value={record.caseReference} />
        </dd>
        <dt className="font-semibold">{copy.caseBatchId}</dt>
        <dd className="font-mono break-all">{record.batchId ?? copy.caseBatchUnknown}</dd>
        <dt className="font-semibold">{copy.caseImportedAt}</dt>
        <dd className="tabular-nums break-all">
          {record.importedAt ?? copy.caseImportTimeUnknown}
        </dd>
        <dt className="font-semibold">{copy.caseRowNumber}</dt>
        <dd className="tabular-nums">{record.rowNumber}</dd>
      </dl>

      <section aria-labelledby={ids.source} className="mb-8">
        <h2 id={ids.source} className="mb-2 text-xl font-semibold">
          {copy.labelSourceData}
        </h2>
        <p className="mb-3 max-w-prose text-sm text-ink-muted">{copy.caseSourceIntro}</p>
        <ScrollTable label={copy.caseSourceCaption}>
          <table className="min-w-full text-sm">
            <caption className="px-3 py-2 text-left font-semibold">
              {copy.caseSourceCaption}
            </caption>
            <thead className="bg-surface">
              <tr>
                <th scope="col" className={CELL}>
                  {copy.caseColumnField}
                </th>
                <th scope="col" className={CELL}>
                  {copy.caseColumnSourceValue}
                </th>
                <th scope="col" className={CELL}>
                  {copy.caseColumnNormalizedValue}
                </th>
              </tr>
            </thead>
            <tbody>
              {fields.map((item) => (
                <tr key={item.field} className="border-t border-slate-200">
                  <th
                    scope="row"
                    className={`${CELL} font-mono font-normal [overflow-wrap:anywhere]`}
                  >
                    {item.field}
                  </th>
                  <td className={CELL}>
                    <SourceValueText value={item.value} />
                  </td>
                  <td className={CELL}>
                    <NormalizedText normalization={byField.get(item.field)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollTable>
        {unmatched.length > 0 && (
          <section aria-labelledby={ids.other} className="mt-4">
            <h3 id={ids.other} className="mb-2 text-lg font-semibold">
              {copy.caseOtherNormalizationsHeading}
            </h3>
            <p className="mb-2 max-w-prose text-sm text-ink-muted">
              {copy.caseOtherNormalizationsIntro}
            </p>
            <ScrollTable label={copy.caseOtherNormalizationsCaption}>
              <table className="min-w-full text-sm">
                <caption className="px-3 py-2 text-left font-semibold">
                  {copy.caseOtherNormalizationsCaption}
                </caption>
                <thead className="bg-surface">
                  <tr>
                    <th scope="col" className={CELL}>
                      {copy.caseColumnField}
                    </th>
                    <th scope="col" className={CELL}>
                      {copy.caseColumnSourceText}
                    </th>
                    <th scope="col" className={CELL}>
                      {copy.caseColumnNormalizedValue}
                    </th>
                    <th scope="col" className={CELL}>
                      {copy.caseColumnMethod}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {unmatched.map((item, index) => (
                    <tr key={`${item.field}-${index}`} className="border-t border-slate-200">
                      <td className={`${CELL} font-mono [overflow-wrap:anywhere]`}>{item.field}</td>
                      <td className={CELL}>
                        <span className={TEXT_WRAP}>{item.sourceText}</span>
                      </td>
                      <td className={CELL}>
                        <span className={TEXT_WRAP}>{String(item.normalized)}</span>
                      </td>
                      <td className={`${CELL} font-mono`}>{item.method}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollTable>
          </section>
        )}
      </section>

      <section aria-labelledby={ids.rule} className="mb-8">
        <h2 id={ids.rule} className="mb-2 text-xl font-semibold">
          {copy.labelRuleOutput}
        </h2>
        <p className="mb-2 max-w-prose text-sm text-ink-muted">{copy.caseRuleOutputIntro}</p>
        <p className="mb-2 max-w-prose [overflow-wrap:anywhere]">
          {validationRun === null
            ? copy.caseNoValidationRun
            : fill(copy.caseValidationRun, {
                validationRunId: validationRun.validationRunId,
                referenceDate: validationRun.referenceDate,
              })}
        </p>
        {findingsWithMissingRun > 0 && (
          <p className="mb-2 max-w-prose font-medium">
            {fill(copy.caseFindingsMissingRun, { count: findingsWithMissingRun })}
          </p>
        )}
        <div className="mb-3">
          <SeverityCounts counts={countBySeverity(findings)} />
        </div>
        {findings.length === 0 ? (
          <p>{copy.caseFindingsNone}</p>
        ) : (
          <ScrollTable label={copy.caseFindingsCaption}>
            <table className="min-w-full text-sm">
              <caption className="px-3 py-2 text-left font-semibold">
                <span className="mr-2">{copy.caseFindingsCaption}</span> <RuleOutputLabel />
              </caption>
              <thead className="bg-surface">
                <tr>
                  <th scope="col" className={CELL}>
                    {copy.reportColumnRuleId}
                  </th>
                  <th scope="col" className={CELL}>
                    {copy.reportColumnSeverity}
                  </th>
                  <th scope="col" className={CELL}>
                    {copy.reportColumnField}
                  </th>
                  <th scope="col" className={CELL}>
                    {copy.reportColumnMessage}
                  </th>
                  <th scope="col" className={CELL}>
                    {copy.caseColumnProvenance}
                  </th>
                </tr>
              </thead>
              <tbody>
                {findings.map((finding) => (
                  <tr key={finding.findingId} className="border-t border-slate-200">
                    <td className={`${CELL} font-mono [overflow-wrap:anywhere]`}>
                      {finding.ruleId}
                    </td>
                    <td className={CELL}>
                      <SeverityLabel severity={finding.severity} />
                    </td>
                    <td className={`${CELL} font-mono [overflow-wrap:anywhere]`}>
                      {finding.field}
                    </td>
                    <td className={`${CELL} min-w-48`}>
                      <span className={TEXT_WRAP}>{finding.message}</span>
                    </td>
                    <td className={CELL}>
                      <RuleOutputLabel />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollTable>
        )}
      </section>

      <section
        aria-labelledby={ids.ai}
        className="mb-6 max-w-prose rounded-card border-2 border-dashed border-slate-400 px-4 py-3"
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
          {copy.labelCaseFinalMedicalAssessmentNotAvailable}
        </h2>
      </section>
    </>
  );
}
