import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { REDACTED_PLACEHOLDER } from '../core/privacy/screen.ts';
import type { IsoUtc } from '../core/types.ts';
import type { BackupService } from '../services/backup-service.ts';
import type { RestoreService } from '../services/restore-service.ts';
import type { BatchListEntry, BatchListing, BatchReader } from '../services/batch-reader.ts';
import { BackupPanel } from './BackupPanel.tsx';
import { copy } from './copy.ts';
import { RestorePanel } from './RestorePanel.tsx';
import type { WriterStatusSource } from './StatusBar.tsx';

// Batches page (task 13.2; design 3 "Batch provenance", 12.4; ADS-1.5, ADS-1.6, INT-1.6,
// INT-9.4, INT-9.5).
//
// The page only reads. It uses the BatchReader, which never writes, so it works in a
// Writer_Tab and in a Read_Only_Tab and shows no control that changes data. Every stored
// value is rendered as a React text node, never as markup. The file name is shown exactly
// as stored after privacy screening; nothing is reconstructed.

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : whole,
  );
}

type Loaded<T> = { status: 'loading' } | { status: 'loaded'; value: T } | { status: 'failed' };

const CELL = 'px-3 py-2 text-left align-top';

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

export function BatchesPage({
  reader,
  backup,
  restore,
  writer,
}: {
  reader: BatchReader | null;
  /** The BackupService of this tab; undefined shows no backup panel, null shows it unavailable. */
  backup?: BackupService | null | undefined;
  /** The RestoreService of this tab (task 22.2); undefined shows no restore panel, null shows it unavailable. */
  restore?: RestoreService | null | undefined;
  /** The writer status of this tab; the restore panel needs it to enable Confirm restore. */
  writer?: WriterStatusSource | undefined;
}) {
  // Reloads the list after a restore stored items (the loader is keyed by this counter).
  const [loadedVersion, setLoadedVersion] = useState(0);
  return (
    <>
      <h1 className="mb-4 text-2xl font-semibold">{copy.navBatches}</h1>
      <p className="mb-2 max-w-prose">{copy.batchesIntro}</p>
      <p className="mb-2 max-w-prose">{copy.batchesFileNameNote}</p>
      <p className="mb-4 max-w-prose">{copy.batchesCountNote}</p>
      {reader === null ? (
        <ProblemMessage text={copy.batchesUnavailable} />
      ) : (
        <BatchesLoader key={loadedVersion} reader={reader} />
      )}
      {backup !== undefined && <BackupPanel backup={backup} />}
      {restore !== undefined && writer !== undefined && (
        <RestorePanel
          restore={restore}
          writer={writer}
          onRestored={() => setLoadedVersion((v) => v + 1)}
        />
      )}
    </>
  );
}

function BatchesLoader({ reader }: { reader: BatchReader }) {
  const [state, setState] = useState<Loaded<BatchListing>>({ status: 'loading' });
  useEffect(() => {
    let active = true;
    Promise.resolve()
      .then(() => reader.listBatches())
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

  if (state.status === 'loading') return <p aria-busy="true">{copy.batchesLoading}</p>;
  if (state.status === 'failed') return <ProblemMessage text={copy.batchesReadFailed} />;
  const listing = state.value;
  return (
    <>
      {listing.batches.length === 0 ? (
        <div className="mb-4 max-w-prose rounded-card border border-slate-200 bg-white px-4 py-3">
          <p className="mb-2">{copy.batchesEmpty}</p>
          <Link to="/import" className="inline-flex min-h-11 items-center text-primary underline">
            {copy.casesEmptyLink}
          </Link>
        </div>
      ) : (
        <BatchTable listing={listing} />
      )}
      {listing.casesWithoutBatch > 0 && (
        <p className="mb-2 max-w-prose">
          {fill(copy.batchesCasesWithoutBatch, { count: listing.casesWithoutBatch })}
        </p>
      )}
      {listing.casesWithUnlistedBatch > 0 && (
        <p className="mb-2 max-w-prose">
          {fill(copy.batchesCasesWithUnlistedBatch, { count: listing.casesWithUnlistedBatch })}
        </p>
      )}
    </>
  );
}

function Timestamp({ value }: { value: IsoUtc | null }) {
  if (value === null) return <span className="italic">{copy.batchesImportTimeNotRecorded}</span>;
  return (
    <time dateTime={value} className="tabular-nums [overflow-wrap:anywhere]">
      {value}
    </time>
  );
}

function FileName({ value }: { value: string | null }) {
  if (value === null) return <span className="italic">{copy.batchesFileNameNotRecorded}</span>;
  return (
    <>
      <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{value}</span>
      {value === REDACTED_PLACEHOLDER && (
        <span className="ml-2 inline-block rounded-control border border-slate-400 px-1.5 text-sm font-medium text-ink-muted">
          {copy.caseValueRedacted}
        </span>
      )}
    </>
  );
}

function CaseCount({ entry }: { entry: BatchListEntry }) {
  let note: string | null = null;
  if (entry.recordedCaseCount === null) note = copy.batchesRecordedCountMissing;
  else if (entry.recordedCaseCount !== entry.storedCaseCount) {
    note = fill(copy.batchesRecordedCountDiffers, { count: entry.recordedCaseCount });
  }
  return (
    <>
      <span className="tabular-nums">{entry.storedCaseCount}</span>
      {note !== null && <span className="block text-sm text-ink-muted">{note}</span>}
    </>
  );
}

function BatchTable({ listing }: { listing: BatchListing }) {
  return (
    <>
      <p className="mb-2">
        {fill(copy.batchesTotals, {
          batches: listing.batches.length,
          cases: listing.totalCases,
        })}
      </p>
      <div
        role="region"
        aria-label={copy.batchesTableCaption}
        tabIndex={0}
        className="mb-4 max-w-full overflow-x-auto rounded-card border border-slate-200 bg-white"
      >
        <table className="min-w-full border-collapse text-sm">
          <caption className="px-3 py-2 text-left font-semibold">
            {copy.batchesTableCaption}
          </caption>
          <thead className="bg-slate-100">
            <tr>
              <th scope="col" className={CELL}>
                {copy.batchesColumnBatchId}
              </th>
              <th scope="col" className={CELL}>
                {copy.batchesColumnImportedAt}
              </th>
              <th scope="col" className={CELL}>
                {copy.batchesColumnFileName}
              </th>
              <th scope="col" className={CELL}>
                {copy.batchesColumnStoredCases}
              </th>
            </tr>
          </thead>
          <tbody>
            {listing.batches.map((entry) => (
              <tr key={entry.batchId} className="border-t border-slate-200">
                <th scope="row" className={`${CELL} font-normal [overflow-wrap:anywhere]`}>
                  {entry.batchId}
                </th>
                <td className={CELL}>
                  <Timestamp value={entry.importedAt} />
                </td>
                <td className={CELL}>
                  <FileName value={entry.fileName} />
                </td>
                <td className={CELL}>
                  <CaseCount entry={entry} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
