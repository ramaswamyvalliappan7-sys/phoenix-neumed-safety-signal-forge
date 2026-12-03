import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { ExportType } from '../core/exports/index.ts';
import type { ExportOutcome, ExportService } from '../services/export-service.ts';
import { useAnnounce } from './announcer.ts';
import { copy } from './copy.ts';

// CSV export controls (task 20.1; design 9.1, 12.4, 12.6; ADS-18.4, ADS-18.5, ADS-18.13,
// ADS-14.7, ADS-14.1; INT-7.8, INT-7.9, INT-9.6).
//
// The panel holds no export logic. It shows the complete export statement before the button, and
// the button starts the ExportService, which reads the stored data (read only), checks it, and
// asks the browser to download the file. The panel needs no writer access, so it is the same in a
// Writer_Tab and a Read_Only_Tab, and it uses no network.
//
// Success is worded as "the browser was asked to download": the application cannot observe
// whether the file was saved. Every outcome is announced and shown as text; outcome texts contain
// only column names, safe identifiers, counts, and fixed wording, never stored values.
// The human-comments export has its own checkbox, unchecked each time the page opens and never
// remembered; the button stays disabled until it is ticked.

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : whole,
  );
}

type Tone = 'success' | 'problem';

const BUTTON_TEXT: Readonly<Record<ExportType, string>> = {
  'validation-report': copy.exportButtonValidation,
  'candidate-list': copy.exportButtonCandidates,
  'decision-history': copy.exportButtonDecisions,
  'reviewer-comments': copy.exportButtonComments,
};

// A distinct heading per export (UX refinement F9): the Local data page shows all four
// panels, and identical headings were hard to tell apart in a list of headings.
const HEADING_TEXT: Readonly<Record<ExportType, string>> = {
  'validation-report': copy.exportHeadingValidation,
  'candidate-list': copy.exportHeadingCandidates,
  'decision-history': copy.exportHeadingDecisions,
  'reviewer-comments': copy.exportHeadingComments,
};

const SCOPE_TEXT: Readonly<Record<ExportType, string>> = {
  'validation-report': copy.exportScopeValidation,
  'candidate-list': copy.exportScopeCandidates,
  'decision-history': copy.exportScopeDecisions,
  'reviewer-comments': copy.exportScopeComments,
};

/** Whether the statement about heuristic scores applies to this export. */
const HAS_SCORES: Readonly<Record<ExportType, boolean>> = {
  'validation-report': false,
  'candidate-list': true,
  'decision-history': true,
  'reviewer-comments': false,
};

/** The text shown and announced for one ExportService outcome. */
export function exportOutcomeText(outcome: ExportOutcome): { tone: Tone; text: string } {
  switch (outcome.kind) {
    case 'download-started': {
      const started = fill(copy.exportStarted, {
        fileName: outcome.fileName,
        count: outcome.rowCount,
      });
      const text =
        outcome.redactedValueCount > 0
          ? `${started} ${fill(copy.exportRedactedNote, { count: outcome.redactedValueCount })}`
          : started;
      return { tone: 'success', text };
    }
    case 'refused-privacy':
      return {
        tone: 'problem',
        text: fill(copy.exportRefusedPrivacy, {
          field: outcome.field,
          row: outcome.rowId === null ? '' : ` of item ${outcome.rowId}`,
          category: outcome.category,
        }),
      };
    case 'refused-identifier':
      return {
        tone: 'problem',
        text: fill(copy.exportRefusedIdentifier, {
          field: outcome.field,
          row: outcome.rowId === null ? '' : ` of item ${outcome.rowId}`,
        }),
      };
    case 'refused-numeric':
      return {
        tone: 'problem',
        text: fill(copy.exportRefusedNumeric, { column: outcome.column, rowId: outcome.rowId }),
      };
    case 'refused-comments-not-enabled':
      return { tone: 'problem', text: copy.exportRefusedComments };
    case 'failed': {
      const text =
        outcome.reason === 'read-failed'
          ? copy.exportFailedRead
          : outcome.reason === 'projection-failed'
            ? copy.exportFailedProjection
            : outcome.reason === 'provenance-missing'
              ? copy.exportFailedProvenance
              : copy.exportFailedDownload;
      return { tone: 'problem', text };
    }
  }
}

interface Outcome {
  id: number;
  tone: Tone;
  text: string;
}

export function ExportPanel({
  exporter,
  type,
}: {
  /** The ExportService of this tab; null when the stored data cannot be opened. */
  exporter: ExportService | null;
  type: ExportType;
}) {
  const announce = useAnnounce();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [includeComments, setIncludeComments] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const outcomeRef = useRef<HTMLDivElement>(null);
  const nextId = useRef(1);
  const ids = {
    heading: useId(),
    statement: useId(),
    checkbox: useId(),
    hint: useId(),
  };
  const isComments = type === 'reviewer-comments';
  const needsOptIn = isComments && !includeComments;

  // Focus moves to the outcome message after every attempt (INT-9.7, design 12.6).
  useLayoutEffect(() => {
    if (outcome !== null) outcomeRef.current?.focus();
  }, [outcome]);

  function finish(tone: Tone, text: string) {
    const id = nextId.current;
    nextId.current += 1;
    setOutcome({ id, tone, text });
    announce(text);
  }

  async function start() {
    // Synchronous guard: a second activation before the re-render is ignored.
    if (busyRef.current || exporter === null || needsOptIn) return;
    busyRef.current = true;
    setBusy(true);
    setOutcome(null);
    announce(copy.exportBusy);
    try {
      const result = await exporter.exportCsv(
        isComments ? { type, includeHumanComments: true } : { type },
      );
      const described = exportOutcomeText(result);
      finish(described.tone, described.text);
    } catch {
      // The exception is not shown or kept: it could contain stored content.
      finish('problem', copy.exportFailedUnexpected);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const disabled = exporter === null || busy || needsOptIn;
  const hint =
    exporter === null ? copy.exportUnavailable : needsOptIn ? copy.exportCommentsNeeded : null;

  return (
    <section
      aria-labelledby={ids.heading}
      data-export-panel={type}
      className="my-6 max-w-prose rounded-card border border-slate-200 bg-white p-4"
    >
      <h2 id={ids.heading} className="mb-2 text-xl font-semibold">
        {HEADING_TEXT[type]}
      </h2>
      <p className="mb-3">{SCOPE_TEXT[type]}</p>
      <div
        role="group"
        aria-labelledby={ids.statement}
        className="mb-3 rounded-card border border-warning-text/40 bg-warning-bg px-4 py-3 text-warning-text"
      >
        <h3 id={ids.statement} className="mb-1 font-semibold">
          {copy.exportStatementHeading}
        </h3>
        <ul className="list-disc space-y-1 pl-5">
          <li>{copy.exportStatementMandatory}</li>
          <li>{copy.exportStatementScreening}</li>
          <li>{copy.exportStatementViewingOnly}</li>
          {HAS_SCORES[type] && <li>{copy.exportStatementScores}</li>}
          <li>{copy.exportAvailability}</li>
        </ul>
      </div>
      {isComments && (
        <div className="mb-3 flex min-h-11 items-center gap-3">
          <input
            id={ids.checkbox}
            type="checkbox"
            checked={includeComments}
            disabled={busy}
            onChange={(event) => setIncludeComments(event.currentTarget.checked)}
            className="h-6 w-6"
          />
          <label htmlFor={ids.checkbox} className="flex min-h-11 items-center font-semibold">
            {copy.exportIncludeComments}
          </label>
        </div>
      )}
      <button
        type="button"
        disabled={disabled}
        aria-describedby={hint === null ? undefined : ids.hint}
        onClick={() => void start()}
        className="min-h-11 min-w-11 rounded-control bg-primary px-6 py-2 font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-400"
      >
        {BUTTON_TEXT[type]}
      </button>
      {hint !== null && (
        <p id={ids.hint} className="mt-2 text-sm">
          {hint}
        </p>
      )}
      {busy && <p className="mt-2 text-sm font-medium">{copy.exportBusy}</p>}
      {outcome !== null && (
        <div
          ref={outcomeRef}
          tabIndex={-1}
          data-export-outcome={outcome.tone}
          className={`mt-3 rounded-card border px-4 py-3 ${
            outcome.tone === 'problem'
              ? 'border-error-text/40 bg-error-bg text-error-text'
              : 'border-primary/40 bg-white text-ink'
          }`}
        >
          {outcome.tone === 'problem' && (
            <h3 className="mb-1 text-lg font-semibold">{copy.exportProblemHeading}</h3>
          )}
          <p className="font-medium">{outcome.text}</p>
        </div>
      )}
    </section>
  );
}
