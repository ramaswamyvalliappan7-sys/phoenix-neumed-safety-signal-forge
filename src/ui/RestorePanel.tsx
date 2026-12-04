import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { BACKUP_ITEM_TYPES } from '../core/backup/index.ts';
import type { ItemType } from '../core/types.ts';
import {
  REPLACE_CONFIRMATION_WORD,
  type ReplacementPreviewResult,
  type RestoreOutcome,
  type RestorePreviewResult,
  type RestoreService,
} from '../services/restore-service.ts';
import { useAnnounce } from './announcer.ts';
import { copy } from './copy.ts';
import {
  isConfirmedWriter,
  readOnlyReasonText,
  useWriterState,
  type WriterStatusSource,
} from './StatusBar.tsx';

// Restore from a local backup (task 22.2; design 9.2, 12.4, 12.6; ADS-19.1 to ADS-19.19, ADS-14.7),
// with two restore modes (owner-authorised recovery workflow; docs/restore-replace.md).
//
// The user must choose a mode first; none is preselected, and replacement is never chosen
// automatically. Both options show their consequences side by side before any file is checked.
// - "Add missing records from backup": the original additive restore. "Check backup file" only
//   reads and shows a Restore_Preview with the counts stored now and the counts that would be
//   added; "Confirm restore" is the only control that stores anything.
// - "Replace local demonstration dataset from backup": "Check backup file" only reads and shows the
//   counts stored now and the counts in the file. The replacement button stays disabled until the
//   user types REPLACE, and the service checks the typed word again. Cancel reads and writes
//   nothing.
// Confirm controls are enabled only in the confirmed Writer_Tab and always show a text reason when
// disabled. Nothing starts without a button press, and screening is never started from here.
//
// Every text shown comes from fixed wording, counts, and identifiers that the restore check
// verified; it is rendered as React text, never as markup. The file name is never shown or kept.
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
type Mode = 'add' | 'replace';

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
    case 'replaced':
      return {
        tone: 'success',
        text: fill(copy.replaceCommitted, {
          removedCases: outcome.removed.case,
          removedBatches: outcome.removed.batch,
          cases: outcome.stored.case,
          batches: outcome.stored.batch,
          items: sum(outcome.stored),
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
                  : outcome.reason === 'wrong-mode'
                    ? copy.restoreWrongMode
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
type ReplaceReady = Extract<ReplacementPreviewResult, { kind: 'ready' }>;

const BUTTON_PRIMARY =
  'min-h-11 min-w-11 rounded-control bg-primary px-6 py-2 font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-400';
const BUTTON_DANGER =
  'min-h-11 min-w-11 rounded-control bg-error-text px-6 py-2 font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-400';
const BUTTON_SECONDARY =
  'min-h-11 min-w-11 rounded-control border border-primary bg-white px-6 py-2 font-semibold text-primary disabled:cursor-not-allowed disabled:border-slate-400 disabled:text-slate-500';

function ModeOption({
  mode,
  selected,
  disabled,
  name,
  label,
  points,
  onSelect,
}: {
  mode: Mode;
  selected: boolean;
  disabled: boolean;
  name: string;
  label: string;
  points: readonly string[];
  onSelect: (mode: Mode) => void;
}) {
  const id = useId();
  return (
    <div
      data-restore-mode-option={mode}
      className={`flex-1 rounded-card border p-4 ${
        selected
          ? mode === 'replace'
            ? 'border-error-text bg-error-bg'
            : 'border-primary bg-white'
          : 'border-slate-400 bg-white'
      }`}
    >
      <div className="mb-2 flex items-start gap-3">
        <input
          id={`${id}-radio`}
          type="radio"
          name={name}
          value={mode}
          checked={selected}
          disabled={disabled}
          aria-describedby={`${id}-points`}
          onChange={() => onSelect(mode)}
          className="mt-1 h-5 w-5 shrink-0"
        />
        <label htmlFor={`${id}-radio`} className="min-h-11 font-semibold">
          {label}
        </label>
      </div>
      <ul id={`${id}-points`} className="list-disc space-y-1 pl-5 text-sm">
        {points.map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ul>
    </div>
  );
}

export function RestorePanel({
  restore,
  writer,
  onRestored,
}: {
  /** The RestoreService of this tab; null when the stored data cannot be opened. */
  restore: RestoreService | null;
  writer: WriterStatusSource;
  /** Called after a restore or replacement stored items, so the page can reload its lists. */
  onRestored?: () => void;
}) {
  const announce = useAnnounce();
  const writerState = useWriterState(writer);
  const confirmedWriter = isConfirmedWriter(writerState);
  const [mode, setMode] = useState<Mode | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<'checking' | 'restoring' | 'replacing' | null>(null);
  const busyRef = useRef(false);
  const [ready, setReady] = useState<Ready | null>(null);
  const [replaceReady, setReplaceReady] = useState<ReplaceReady | null>(null);
  const [typed, setTyped] = useState('');
  const [shown, setShown] = useState<Shown | null>(null);
  const [offer, setOffer] = useState(false);
  const shownRef = useRef<HTMLDivElement>(null);
  const nextId = useRef(1);
  const ids = {
    heading: useId(),
    statement: useId(),
    preview: useId(),
    reason: useId(),
    mode: useId(),
    modeHint: useId(),
    replacePreview: useId(),
    replaceWarning: useId(),
    typed: useId(),
    typedHint: useId(),
  };

  useLayoutEffect(() => {
    if (shown !== null) shownRef.current?.focus();
  }, [shown]);

  function show(next: Omit<Shown, 'id'>) {
    const id = nextId.current;
    nextId.current += 1;
    setShown({ ...next, id });
    announce(next.text);
  }

  /** Ends any pending preview of either mode without reading or writing anything. */
  function dropPreviews() {
    const pendingId = ready?.previewId ?? replaceReady?.previewId ?? null;
    if (pendingId !== null) restore?.discard?.(pendingId);
    setReady(null);
    setReplaceReady(null);
    setTyped('');
  }

  function chooseMode(next: Mode) {
    if (busyRef.current || next === mode) return;
    dropPreviews();
    setShown(null);
    setOffer(false);
    setMode(next);
  }

  async function check() {
    // Synchronous guard: a second activation before the re-render is ignored.
    if (busyRef.current || restore === null) return;
    if (mode === null) {
      show({ tone: 'problem', text: copy.restoreModeNone });
      return;
    }
    if (file === null) {
      show({ tone: 'problem', text: copy.restoreNoFile });
      return;
    }
    busyRef.current = true;
    setBusy('checking');
    setReady(null);
    setReplaceReady(null);
    setTyped('');
    setShown(null);
    setOffer(false);
    announce(copy.restoreChecking);
    try {
      if (mode === 'add') {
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
      } else {
        const result = await restore.previewReplacement(file);
        if (result.kind === 'ready') {
          setReplaceReady(result);
          announce(
            `${copy.replacePreviewLead} ${fill(copy.replaceSummaryCurrent, {
              cases: result.preview.current.case,
              batches: result.preview.current.batch,
            })} ${fill(copy.replaceSummaryProposed, {
              cases: result.preview.proposed.case,
              batches: result.preview.proposed.batch,
            })}`,
          );
        } else if (result.kind === 'refused') {
          show({
            tone: 'problem',
            text: copy.restoreRefusedHeading,
            details: result.refusal.problems,
            truncated: result.refusal.truncated,
          });
        }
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

  const typedOk = typed === REPLACE_CONFIRMATION_WORD;

  async function confirmReplace() {
    if (
      busyRef.current ||
      restore === null ||
      replaceReady === null ||
      !confirmedWriter ||
      !typedOk
    ) {
      return;
    }
    busyRef.current = true;
    setBusy('replacing');
    announce(copy.replaceBusy);
    try {
      const outcome = await restore.confirmReplacement({
        previewId: replaceReady.previewId,
        typed,
      });
      show(restoreOutcomeText(outcome));
      if (outcome.kind === 'replaced') {
        setReplaceReady(null);
        setTyped('');
        onRestored?.();
      } else if (
        outcome.kind === 'stale' ||
        outcome.kind === 'refused' ||
        (outcome.kind === 'failed' && outcome.uncertain)
      ) {
        setReplaceReady(null);
        setTyped('');
      }
    } catch {
      show({ tone: 'problem', text: copy.restoreFailedUnexpected });
      setReplaceReady(null);
      setTyped('');
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  function cancel() {
    if (busyRef.current) return;
    dropPreviews();
    show({ tone: 'success', text: copy.restoreCancelled });
  }

  let unavailable: string | null = null;
  if (writerState.phase === 'not-started' || writerState.phase === 'requesting')
    unavailable = copy.restoreWriterPending;
  else if (!confirmedWriter)
    unavailable = `${copy.restoreWriterUnavailable} ${copy.readOnlyReasonLabel} ${readOnlyReasonText(writerState.reason)}`;

  const preview = ready?.preview ?? null;
  const replacement = replaceReady?.preview ?? null;
  return (
    <section
      aria-labelledby={ids.heading}
      data-restore-panel
      className="my-6 max-w-4xl rounded-card border border-slate-200 bg-white p-4"
    >
      <h2 id={ids.heading} className="mb-2 text-xl font-semibold">
        {copy.restoreHeading}
      </h2>
      <p className="mb-3 max-w-prose">{copy.restoreScope}</p>
      <div
        role="group"
        aria-labelledby={ids.statement}
        className="mb-4 max-w-prose rounded-card border border-warning-text/40 bg-warning-bg px-4 py-3 text-warning-text"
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
      <fieldset className="mb-4" aria-describedby={ids.modeHint} data-restore-modes>
        <legend id={ids.mode} className="mb-1 text-lg font-semibold">
          {copy.restoreModeLegend}
        </legend>
        <p id={ids.modeHint} className="mb-2 text-sm">
          {copy.restoreModeHint}
        </p>
        <div className="flex flex-col gap-3 md:flex-row">
          <ModeOption
            mode="add"
            name={`${ids.mode}-mode`}
            selected={mode === 'add'}
            disabled={restore === null || busy !== null}
            label={copy.restoreModeAddLabel}
            points={[copy.restoreModeAddKeeps, copy.restoreModeAddAdds, copy.restoreModeAddLimit]}
            onSelect={chooseMode}
          />
          <ModeOption
            mode="replace"
            name={`${ids.mode}-mode`}
            selected={mode === 'replace'}
            disabled={restore === null || busy !== null}
            label={copy.restoreModeReplaceLabel}
            points={[
              copy.restoreModeReplaceRemoves,
              copy.restoreModeReplaceStores,
              copy.restoreModeReplaceAtomic,
              copy.restoreModeReplaceConfirm,
            ]}
            onSelect={chooseMode}
          />
        </div>
      </fieldset>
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
          dropPreviews();
        }}
        className="mb-3 block min-h-11 w-full max-w-full text-sm file:mr-3 file:min-h-11 file:rounded-control file:border file:border-primary file:bg-white file:px-4 file:py-2 file:font-medium file:text-primary"
      />
      <button
        type="button"
        disabled={restore === null || busy !== null}
        onClick={() => void check()}
        className={BUTTON_PRIMARY}
      >
        {copy.restoreCheckButton}
      </button>
      {restore === null && <p className="mt-2 text-sm">{copy.restoreUnavailable}</p>}
      {busy !== null && (
        <p className="mt-2 text-sm font-medium">
          {busy === 'checking'
            ? copy.restoreChecking
            : busy === 'replacing'
              ? copy.replaceBusy
              : copy.restoreBusy}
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
          <p className="mb-2 font-medium" data-restore-add-summary>
            {fill(copy.restoreAddSummary, {
              storedCases: preview.storedItems.case,
              storedBatches: preview.storedItems.batch,
              newCases: preview.newItems.case,
              newBatches: preview.newItems.batch,
              afterCases: preview.storedItems.case + preview.newItems.case,
              afterBatches: preview.storedItems.batch + preview.newItems.batch,
            })}
          </p>
          <p className="mb-2 rounded-card border border-warning-text/40 bg-warning-bg px-3 py-2 text-warning-text">
            {copy.restoreAddCannotRemove}
          </p>
          <div className="overflow-x-auto">
            <table className="mb-2 w-full text-left text-sm">
              <caption className="mb-1 text-left font-medium">{copy.restoreTableCaption}</caption>
              <thead>
                <tr>
                  <th scope="col" className="py-1 pr-3">
                    {copy.restoreColumnType}
                  </th>
                  <th scope="col" className="py-1 pr-3">
                    {copy.restoreColumnStored}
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
                    <td className="py-1 pr-3">{preview.storedItems[type]}</td>
                    <td className="py-1 pr-3">{preview.newItems[type]}</td>
                    <td className="py-1">{preview.identicalItems[type]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              disabled={!confirmedWriter || busy !== null}
              aria-describedby={ids.reason}
              onClick={() => void confirm()}
              className={BUTTON_PRIMARY}
            >
              {copy.restoreConfirmButton}
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={cancel}
              className={BUTTON_SECONDARY}
            >
              {copy.restoreCancelButton}
            </button>
          </div>
          <p id={ids.reason} className="mt-2 text-sm">
            {unavailable ?? copy.restoreConfirmHint}
          </p>
        </div>
      )}
      {replacement !== null && replaceReady !== null && (
        <div
          aria-labelledby={ids.replacePreview}
          role="group"
          className="mt-4"
          data-replace-preview
        >
          <h3 id={ids.replacePreview} className="mb-1 text-lg font-semibold">
            {copy.replacePreviewHeading}
          </h3>
          <p className="mb-2">{copy.replacePreviewLead}</p>
          <ul className="mb-3 list-none space-y-1 font-medium" data-replace-summary>
            <li>
              {fill(copy.replaceSummaryCurrent, {
                cases: replacement.current.case,
                batches: replacement.current.batch,
              })}
            </li>
            <li>
              {fill(copy.replaceSummaryProposed, {
                cases: replacement.proposed.case,
                batches: replacement.proposed.batch,
              })}
            </li>
          </ul>
          <div className="overflow-x-auto">
            <table className="mb-3 w-full text-left text-sm">
              <caption className="mb-1 text-left font-medium">{copy.replaceTableCaption}</caption>
              <thead>
                <tr>
                  <th scope="col" className="py-1 pr-3">
                    {copy.restoreColumnType}
                  </th>
                  <th scope="col" className="py-1 pr-3">
                    {copy.replaceColumnCurrent}
                  </th>
                  <th scope="col" className="py-1">
                    {copy.replaceColumnProposed}
                  </th>
                </tr>
              </thead>
              <tbody>
                {BACKUP_ITEM_TYPES.map((type) => (
                  <tr key={type}>
                    <th scope="row" className="py-1 pr-3 font-normal">
                      {ITEM_LABEL[type]}
                    </th>
                    <td className="py-1 pr-3">{replacement.current[type]}</td>
                    <td className="py-1">{replacement.proposed[type]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {replacement.restoredConfigsForReferenceOnly.length > 0 && (
            <p className="mb-2">
              {fill(copy.restoreConfigurationsReference, {
                versions: replacement.restoredConfigsForReferenceOnly.join(', '),
              })}
            </p>
          )}
          <div
            role="group"
            aria-labelledby={ids.replaceWarning}
            className="mb-3 rounded-card border border-error-text/40 bg-error-bg px-4 py-3 text-error-text"
          >
            <h4 id={ids.replaceWarning} className="mb-1 font-semibold">
              {copy.replaceWarningHeading}
            </h4>
            <ul className="list-disc space-y-1 pl-5">
              <li>{copy.replaceWarningAll}</li>
              <li>{copy.replaceWarningHistory}</li>
              <li>{copy.replaceWarningUndo}</li>
              <li>{copy.replaceWarningSource}</li>
              <li>{copy.replaceWarningScope}</li>
              <li>{copy.replaceWarningAudit}</li>
            </ul>
          </div>
          <label htmlFor={ids.typed} className="mb-1 block font-medium">
            {copy.replaceTypeLabel}
          </label>
          <input
            id={ids.typed}
            type="text"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            value={typed}
            disabled={busy !== null}
            aria-describedby={ids.typedHint}
            onChange={(event) => setTyped(event.target.value)}
            className="mb-1 block min-h-11 w-full max-w-xs rounded-control border border-slate-500 px-3 py-2"
          />
          <p id={ids.typedHint} className="mb-3 text-sm">
            {copy.replaceTypeHint}
          </p>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              disabled={!confirmedWriter || busy !== null || !typedOk}
              aria-describedby={`${ids.reason}-replace`}
              onClick={() => void confirmReplace()}
              className={BUTTON_DANGER}
            >
              {copy.replaceConfirmButton}
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={cancel}
              className={BUTTON_SECONDARY}
            >
              {copy.restoreCancelButton}
            </button>
          </div>
          <p id={`${ids.reason}-replace`} className="mt-2 text-sm">
            {unavailable ?? copy.replaceConfirmHint}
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
