import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { BACKUP_ITEM_TYPES } from '../core/backup/index.ts';
import type { ItemType } from '../core/types.ts';
import type {
  RestoreOutcome,
  RestorePreviewResult,
  RestoreService,
} from '../services/restore-service.ts';
import { useAnnounce } from './announcer.ts';
import { copy } from './copy.ts';
import {
  isConfirmedWriter,
  readOnlyReasonText,
  useWriterState,
  type WriterStatusSource,
} from './StatusBar.tsx';

// Restore from a local backup (task 22.2; design 9.2, 12.4, 12.6; ADS-19.1 to ADS-19.19, ADS-14.7).
//
// Two explicit steps. "Check backup file" only reads and shows a Restore_Preview or the problems;
// it works in a Read_Only_Tab and offline. "Confirm restore" is the only control that can store
// anything, is enabled only in the confirmed Writer_Tab, and always shows a text reason when it is
// disabled. Nothing starts without a button press, and screening is never started from here: the
// full-screening offer is a link to the Duplicate candidates page.
//
// Every text shown comes from fixed wording, counts, and identifiers that the restore check
// verified; it is rendered as React text, never as markup. The file name is never shown or kept.
// The service result decides every outcome; each one is shown as text and announced.
function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : whole,
  );
}

const ITEM_LABEL: Readonly<Record<ItemType, string>> = Object.freeze({
  batch: copy.restoreItemBatch,
  case: copy.restoreItemCase,
  importReport: copy.restoreItemImportReport,
  validationRun: copy.restoreItemValidationRun,
  finding: copy.restoreItemFinding,
  reviewerComment: copy.restoreItemReviewerComment,
  screeningConfig: copy.restoreItemScreeningConfig,
  screeningRun: copy.restoreItemScreeningRun,
  candidatePair: copy.restoreItemCandidatePair,
  decisionEntry: copy.restoreItemDecisionEntry,
});

type Tone = 'success' | 'problem';

function sum(counts: Record<ItemType, number>): number {
  return BACKUP_ITEM_TYPES.reduce((total, type) => total + counts[type], 0);
}

/** The text shown and announced for one RestoreOutcome. */
export function restoreOutcomeText(outcome: RestoreOutcome): { tone: Tone; text: string } {
  switch (outcome.kind) {
    case 'committed':
      return {
        tone: 'success',
        text: fill(copy.restoreCommitted, {
          added: sum(outcome.added),
          identical: sum(outcome.identical),
        }),
      };
    case 'already-present':
      return { tone: 'success', text: copy.restoreAlreadyPresent };
    case 'stale':
      return { tone: 'problem', text: copy.restoreStale };
    case 'not-confirmed':
      return { tone: 'problem', text: copy.restoreNotConfirmed };
    case 'not-writer':
      return {
        tone: 'problem',
        text: `${copy.restoreWriterUnavailable} ${copy.readOnlyReasonLabel} ${readOnlyReasonText(outcome.reason)}`,
      };
    case 'refused':
      return {
        tone: 'problem',
        text:
          outcome.reason === 'superseded'
            ? copy.restoreSuperseded
            : outcome.reason === 'unknown-preview'
              ? copy.restoreUnknownPreview
              : outcome.reason === 'plan-invalid'
                ? copy.restorePlanInvalid
                : outcome.reason === 'configuration-invalid'
                  ? copy.restoreConfigurationInvalid
                  : copy.restoreInProgress,
      };
    case 'failed':
      return { tone: 'problem', text: outcome.message };
  }
}

interface Shown {
  id: number;
  tone: Tone;
  text: string;
  details?: string[];
  truncated?: boolean;
}

type Ready = Extract<RestorePreviewResult, { kind: 'ready' }>;

export function RestorePanel({
  restore,
  writer,
  onRestored,
}: {
  /** The RestoreService of this tab; null when the stored data cannot be opened. */
  restore: RestoreService | null;
  writer: WriterStatusSource;
  /** Called after a restore stored items, so the page can reload its lists. */
  onRestored?: () => void;
}) {
  const announce = useAnnounce();
  const writerState = useWriterState(writer);
  const confirmedWriter = isConfirmedWriter(writerState);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<'checking' | 'restoring' | null>(null);
  const busyRef = useRef(false);
  const [ready, setReady] = useState<Ready | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [offer, setOffer] = useState(false);
  const shownRef = useRef<HTMLDivElement>(null);
  const nextId = useRef(1);
  const ids = { heading: useId(), statement: useId(), preview: useId(), reason: useId() };

  useLayoutEffect(() => {
    if (shown !== null) shownRef.current?.focus();
  }, [shown]);

  function show(next: Omit<Shown, 'id'>) {
    const id = nextId.current;
    nextId.current += 1;
    setShown({ ...next, id });
    announce(next.text);
  }

  async function check() {
    // Synchronous guard: a second activation before the re-render is ignored.
    if (busyRef.current || restore === null) return;
    if (file === null) {
      show({ tone: 'problem', text: copy.restoreNoFile });
      return;
    }
    busyRef.current = true;
    setBusy('checking');
    setReady(null);
    setShown(null);
    setOffer(false);
    announce(copy.restoreChecking);
    try {
      const result = await restore.preview(file);
      if (result.kind === 'ready') {
        setReady(result);
        announce(result.nothingToAdd ? copy.restorePreviewNothingNew : copy.restorePreviewLead);
      } else if (result.kind === 'refused') {
        show({
          tone: 'problem',
          text: copy.restoreRefusedHeading,
          details: result.refusal.problems,
          truncated: result.refusal.truncated,
        });
      }
    } catch {
      // The exception is not shown or kept: it could contain file content.
      show({ tone: 'problem', text: copy.restoreFailedUnexpected });
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  async function confirm() {
    if (busyRef.current || restore === null || ready === null || !confirmedWriter) return;
    busyRef.current = true;
    setBusy('restoring');
    announce(copy.restoreBusy);
    try {
      const outcome = await restore.confirm({ previewId: ready.previewId, confirmed: true });
      const described = restoreOutcomeText(outcome);
      show(described);
      if (outcome.kind === 'committed') {
        setOffer(outcome.offerFullScreening);
        setReady(null);
        onRestored?.();
      } else if (
        outcome.kind === 'already-present' ||
        outcome.kind === 'stale' ||
        outcome.kind === 'refused' ||
        (outcome.kind === 'failed' && outcome.uncertain)
      ) {
        // These end the preview; a new check is needed.
        setReady(null);
      }
    } catch {
      show({ tone: 'problem', text: copy.restoreFailedUnexpected });
      setReady(null);
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  let unavailable: string | null = null;
  if (writerState.phase === 'not-started' || writerState.phase === 'requesting')
    unavailable = copy.restoreWriterPending;
  else if (!confirmedWriter)
    unavailable = `${copy.restoreWriterUnavailable} ${copy.readOnlyReasonLabel} ${readOnlyReasonText(writerState.reason)}`;

  const preview = ready?.preview ?? null;
  return (
    <section
      aria-labelledby={ids.heading}
      data-restore-panel
      className="my-6 max-w-prose rounded-card border border-slate-200 bg-white p-4"
    >
      <h2 id={ids.heading} className="mb-2 text-xl font-semibold">
        {copy.restoreHeading}
      </h2>
      <p className="mb-3">{copy.restoreScope}</p>
      <div
        role="group"
        aria-labelledby={ids.statement}
        className="mb-3 rounded-card border border-warning-text/40 bg-warning-bg px-4 py-3 text-warning-text"
      >
        <h3 id={ids.statement} className="mb-1 font-semibold">
          {copy.restoreStatementHeading}
        </h3>
        <ul className="list-disc space-y-1 pl-5">
          <li>{copy.restoreStatementAddOnly}</li>
          <li>{copy.restoreStatementRefusal}</li>
          <li>{copy.restoreStatementScreening}</li>
          <li>{copy.restoreStatementConfiguration}</li>
          <li>{copy.restoreStatementOffline}</li>
        </ul>
      </div>
      <label className="mb-1 block font-medium" htmlFor={`${ids.heading}-file`}>
        {copy.restoreFileLabel}
      </label>
      <input
        id={`${ids.heading}-file`}
        type="file"
        accept=".json,application/json"
        disabled={restore === null || busy !== null}
        onChange={(event) => {
          setFile(event.target.files?.[0] ?? null);
          setReady(null);
        }}
        className="mb-3 block min-h-11 w-full max-w-full text-sm file:mr-3 file:min-h-11 file:rounded-control file:border file:border-primary file:bg-white file:px-4 file:py-2 file:font-medium file:text-primary"
      />
      <button
        type="button"
        disabled={restore === null || busy !== null}
        onClick={() => void check()}
        className="min-h-11 min-w-11 rounded-control bg-primary px-6 py-2 font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-400"
      >
        {copy.restoreCheckButton}
      </button>
      {restore === null && <p className="mt-2 text-sm">{copy.restoreUnavailable}</p>}
      {busy !== null && (
        <p className="mt-2 text-sm font-medium">
          {busy === 'checking' ? copy.restoreChecking : copy.restoreBusy}
        </p>
      )}
      {preview !== null && ready !== null && (
        <div aria-labelledby={ids.preview} role="group" className="mt-4" data-restore-preview>
          <h3 id={ids.preview} className="mb-1 text-lg font-semibold">
            {copy.restorePreviewHeading}
          </h3>
          <p className="mb-2">
            {ready.nothingToAdd ? copy.restorePreviewNothingNew : copy.restorePreviewLead}
          </p>
          <table className="mb-2 w-full text-left text-sm">
            <caption className="mb-1 text-left font-medium">{copy.restoreTableCaption}</caption>
            <thead>
              <tr>
                <th scope="col" className="py-1 pr-3">
                  {copy.restoreColumnType}
                </th>
                <th scope="col" className="py-1 pr-3">
                  {copy.restoreColumnNew}
                </th>
                <th scope="col" className="py-1">
                  {copy.restoreColumnIdentical}
                </th>
              </tr>
            </thead>
            <tbody>
              {BACKUP_ITEM_TYPES.map((type) => (
                <tr key={type}>
                  <th scope="row" className="py-1 pr-3 font-normal">
                    {ITEM_LABEL[type]}
                  </th>
                  <td className="py-1 pr-3">{preview.newItems[type]}</td>
                  <td className="py-1">{preview.identicalItems[type]}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mb-2">
            {fill(copy.restorePreviewConflicts, { count: preview.conflicts.length })}
          </p>
          {preview.restoredConfigsForReferenceOnly.length > 0 && (
            <p className="mb-2">
              {fill(copy.restoreConfigurationsReference, {
                versions: preview.restoredConfigsForReferenceOnly.join(', '),
              })}
            </p>
          )}
          {preview.willOfferFullScreening && (
            <p className="mb-2 font-medium">{copy.restoreNotCompared}</p>
          )}
          <button
            type="button"
            disabled={!confirmedWriter || busy !== null}
            aria-describedby={ids.reason}
            onClick={() => void confirm()}
            className="min-h-11 min-w-11 rounded-control bg-primary px-6 py-2 font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-400"
          >
            {copy.restoreConfirmButton}
          </button>
          <p id={ids.reason} className="mt-2 text-sm">
            {unavailable ?? copy.restoreConfirmHint}
          </p>
        </div>
      )}
      {shown !== null && (
        <div
          ref={shownRef}
          tabIndex={-1}
          data-restore-outcome={shown.tone}
          className={`mt-3 rounded-card border px-4 py-3 ${
            shown.tone === 'problem'
              ? 'border-error-text/40 bg-error-bg text-error-text'
              : 'border-primary/40 bg-white text-ink'
          }`}
        >
          {shown.tone === 'problem' && (
            <h3 className="mb-1 text-lg font-semibold">{copy.restoreProblemHeading}</h3>
          )}
          <p className="font-medium">{shown.text}</p>
          {shown.details !== undefined && (
            <ul className="mt-2 list-disc pl-5">
              {shown.details.map((line, index) => (
                <li key={index}>{line}</li>
              ))}
            </ul>
          )}
          {shown.truncated === true && <p className="mt-2">{copy.restoreRefusedMore}</p>}
        </div>
      )}
      {offer && (
        <div className="mt-3 rounded-card border border-warning-text/40 bg-warning-bg px-4 py-3 text-warning-text">
          <p className="mb-1 font-medium">{copy.restoreNotCompared}</p>
          <p className="mb-2">{copy.restoreOffer}</p>
          <Link className="font-semibold underline" to="/duplicate-candidates">
            {copy.restoreOfferLink}
          </Link>
        </div>
      )}
    </section>
  );
}
