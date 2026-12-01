import { useId, useLayoutEffect, useRef, useState } from 'react';
import { BACKUP_DISCLAIMER, BACKUP_NOTICE } from '../core/backup/index.ts';
import type { BackupOutcome, BackupService } from '../services/backup-service.ts';
import { useAnnounce } from './announcer.ts';
import { copy } from './copy.ts';

// Local backup control (task 21.1; design 9.1, 12.4, 12.6; ADS-18.3, ADS-18.4, ADS-18.5, ADS-18.13,
// ADS-18.14, ADS-14.7).
//
// The panel holds no backup logic. It shows the complete notice and disclaimer before the button,
// and the button starts the BackupService, which reads the stored data (read only), checks it, and
// asks the browser to download the file. The panel needs no writer access, so it is the same in a
// Writer_Tab and a Read_Only_Tab, and it uses no network. Nothing starts without a button press.
//
// Success is worded as "the browser was asked to download": the application cannot observe
// whether the file was saved. Every outcome is announced and shown as text; outcome texts contain
// only schema field names, a Record_ID or Decision_Entry_ID, counts, and fixed wording, never
// stored values.
function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : whole,
  );
}

type Tone = 'success' | 'problem';

/** The text shown and announced for one BackupService outcome. */
export function backupOutcomeText(outcome: BackupOutcome): { tone: Tone; text: string } {
  const item = (id: string | null): string => (id === null ? '' : ` of item ${id}`);
  switch (outcome.kind) {
    case 'download-started':
      return {
        tone: 'success',
        text: fill(copy.backupStarted, { fileName: outcome.fileName, count: outcome.itemCount }),
      };
    case 'refused-privacy':
      return {
        tone: 'problem',
        text: fill(copy.backupRefusedPrivacy, {
          field: outcome.field,
          item: item(outcome.itemId),
          category: outcome.category,
          strength: outcome.strength,
        }),
      };
    case 'refused-identifier': {
      const template =
        outcome.reason === 'format'
          ? copy.backupRefusedFormat
          : outcome.reason === 'missing'
            ? copy.backupRefusedMissing
            : outcome.reason === 'relationship'
              ? copy.backupRefusedRelationship
              : copy.backupRefusedMalformed;
      return {
        tone: 'problem',
        text: fill(template, { field: outcome.field, item: item(outcome.itemId) }),
      };
    }
    case 'refused-size':
      return {
        tone: 'problem',
        text: fill(copy.backupRefusedSize, {
          size: outcome.byteLength,
          limit: outcome.limitBytes,
        }),
      };
    case 'failed': {
      const text =
        outcome.reason === 'invalid-app-version'
          ? copy.backupFailedVersion
          : outcome.reason === 'read-failed'
            ? copy.backupFailedRead
            : outcome.reason === 'invalid-timestamp'
              ? copy.backupFailedTimestamp
              : outcome.reason === 'not-representable'
                ? copy.backupFailedRepresentation
                : outcome.reason === 'checksum-failed'
                  ? copy.backupFailedChecksum
                  : outcome.reason === 'integrity-check-failed'
                    ? copy.backupFailedIntegrity
                    : copy.backupFailedDownload;
      return { tone: 'problem', text };
    }
  }
}

interface Outcome {
  id: number;
  tone: Tone;
  text: string;
}

export function BackupPanel({
  backup,
}: {
  /** The BackupService of this tab; null when the stored data cannot be opened. */
  backup: BackupService | null;
}) {
  const announce = useAnnounce();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const outcomeRef = useRef<HTMLDivElement>(null);
  const nextId = useRef(1);
  const ids = { heading: useId(), statement: useId(), hint: useId() };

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
    if (busyRef.current || backup === null) return;
    busyRef.current = true;
    setBusy(true);
    setOutcome(null);
    announce(copy.backupBusy);
    try {
      const described = backupOutcomeText(await backup.createBackup());
      finish(described.tone, described.text);
    } catch {
      // The exception is not shown or kept: it could contain stored content.
      finish('problem', copy.backupFailedUnexpected);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const disabled = backup === null || busy;
  return (
    <section
      aria-labelledby={ids.heading}
      data-backup-panel
      className="my-6 max-w-prose rounded-card border border-slate-200 bg-white p-4"
    >
      <h2 id={ids.heading} className="mb-2 text-xl font-semibold">
        {copy.backupHeading}
      </h2>
      <p className="mb-3">{copy.backupScope}</p>
      <div
        role="group"
        aria-labelledby={ids.statement}
        className="mb-3 rounded-card border border-warning-text/40 bg-warning-bg px-4 py-3 text-warning-text"
      >
        <h3 id={ids.statement} className="mb-1 font-semibold">
          {copy.backupStatementHeading}
        </h3>
        <ul className="list-disc space-y-1 pl-5">
          <li>{BACKUP_NOTICE}</li>
          <li>{BACKUP_DISCLAIMER}</li>
          <li>{copy.backupStatementScreening}</li>
          <li>{copy.backupStatementChecksum}</li>
          <li>{copy.backupStatementRestore}</li>
          <li>{copy.backupAvailability}</li>
        </ul>
      </div>
      <button
        type="button"
        disabled={disabled}
        aria-describedby={backup === null ? ids.hint : undefined}
        onClick={() => void start()}
        className="min-h-11 min-w-11 rounded-control bg-primary px-6 py-2 font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-400"
      >
        {copy.backupButton}
      </button>
      {backup === null && (
        <p id={ids.hint} className="mt-2 text-sm">
          {copy.backupUnavailable}
        </p>
      )}
      {busy && <p className="mt-2 text-sm font-medium">{copy.backupBusy}</p>}
      {outcome !== null && (
        <div
          ref={outcomeRef}
          tabIndex={-1}
          data-backup-outcome={outcome.tone}
          className={`mt-3 rounded-card border px-4 py-3 ${
            outcome.tone === 'problem'
              ? 'border-error-text/40 bg-error-bg text-error-text'
              : 'border-primary/40 bg-white text-ink'
          }`}
        >
          {outcome.tone === 'problem' && (
            <h3 className="mb-1 text-lg font-semibold">{copy.backupProblemHeading}</h3>
          )}
          <p className="font-medium">{outcome.text}</p>
        </div>
      )}
    </section>
  );
}
