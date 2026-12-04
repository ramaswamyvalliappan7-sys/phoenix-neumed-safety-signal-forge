import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router';
import {
  type BatchListEntry,
  type BatchListing,
  type BatchReader,
} from '../services/batch-reader.ts';
import { FileName, Timestamp } from './BatchesPage.tsx';
import { copy } from './copy.ts';
// "Previously Imported Files" on the Import page.
//
// A read-only view of the stored Import_Batches, read through the same BatchReader as the
// Batches page, so there is no second source of truth. It never writes, keeps no copy of a
// CSV file, and offers no control that changes data. It is read again when the Import page
// reports a confirmed commit (`version` changes) and whenever the page is shown again.
// While it re-reads, the previous list stays visible, so a later read never flashes empty.
// Every stored value is rendered as a React text node.

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : whole,
  );
}

/** Newest first: import time descending (missing last), then Batch_ID descending. */
export function newestFirst(entries: readonly BatchListEntry[]): BatchListEntry[] {
  return [...entries].sort((a, b) => {
    if (a.importedAt !== b.importedAt) {
      if (a.importedAt === null) return 1;
      if (b.importedAt === null) return -1;
      return a.importedAt < b.importedAt ? 1 : -1;
    }
    if (a.batchId === b.batchId) return 0;
    return a.batchId < b.batchId ? 1 : -1;
  });
}

type Loaded =
  { status: 'loading' } | { status: 'loaded'; value: BatchListing } | { status: 'failed' };

const CELL = 'px-3 py-2 text-left align-top';

export function ImportHistory({
  reader,
  version,
}: {
  reader: BatchReader | null;
  /** Changes after each confirmed commit of the Import page, so the list is read again. */
  version: number;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} data-import-history className="mb-8 max-w-full space-y-3">
      <h2 id={headingId} className="text-xl font-semibold">
        {copy.importHistoryHeading}
      </h2>
      <p className="max-w-prose">{copy.importHistoryIntro}</p>
      <p className="max-w-prose text-sm text-ink-muted">{copy.importHistoryFilesNote}</p>
      {reader === null ? (
        <p className="max-w-prose rounded-card border border-error-text/40 bg-error-bg px-4 py-3 font-medium text-error-text">
          {copy.importHistoryUnavailable}
        </p>
      ) : (
        <HistoryLoader reader={reader} version={version} />
      )}
    </section>
  );
}

function HistoryLoader({ reader, version }: { reader: BatchReader; version: number }) {
  const [state, setState] = useState<Loaded>({ status: 'loading' });
  // A new read starts on mount and after each confirmed commit. The cleanup of the previous
  // read clears its `active` flag, so an older, slower read never replaces a newer result.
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
  }, [reader, version]);

  if (state.status === 'loading') {
    return (
      <p aria-busy="true" className="text-ink-muted">
        {copy.importHistoryLoading}
      </p>
    );
  }
  if (state.status === 'failed') {
    return (
      <p
        role="alert"
        className="max-w-prose rounded-card border border-error-text/40 bg-error-bg px-4 py-3 font-medium text-error-text"
      >
        {copy.importHistoryReadFailed}
      </p>
    );
  }
  const batches = newestFirst(state.value.batches);
  if (batches.length === 0) {
    return (
      <p className="max-w-prose rounded-card border border-slate-200 bg-white px-4 py-3">
        {copy.importHistoryEmpty}
      </p>
    );
  }
  const cases = batches.reduce((sum, entry) => sum + entry.storedCaseCount, 0);
  return (
    <>
      <p className="font-medium" data-import-history-totals>
        {fill(copy.importHistoryTotals, { batches: batches.length, cases })}
      </p>
      <div
        role="region"
        aria-label={copy.importHistoryTableCaption}
        tabIndex={0}
        className="max-w-full overflow-x-auto rounded-card border border-slate-200 bg-white"
      >
        <table className="min-w-full border-collapse text-sm">
          <caption className="px-3 py-2 text-left font-semibold">
            {copy.importHistoryTableCaption}
          </caption>
          <thead className="bg-slate-100">
            <tr>
              <th scope="col" className={`${CELL} min-w-48`}>
                {copy.importHistoryColumnFile}
              </th>
              <th scope="col" className={CELL}>
                {copy.importHistoryColumnImportedAt}
              </th>
              <th scope="col" className={CELL}>
                {copy.importHistoryColumnBatch}
              </th>
              <th scope="col" className={`${CELL} text-right`}>
                {copy.importHistoryColumnCases}
              </th>
            </tr>
          </thead>
          <tbody>
            {batches.map((entry, index) => (
              <tr key={entry.batchId} className="border-t border-slate-200">
                <th scope="row" className={`${CELL} font-normal`}>
                  <FileName value={entry.fileName} />
                  {index === 0 && (
                    <span className="mt-1 block w-fit rounded-control border border-primary/40 px-1.5 text-xs font-semibold text-primary">
                      {copy.importHistoryLatest}
                    </span>
                  )}
                </th>
                <td className={CELL}>
                  <Timestamp value={entry.importedAt} />
                </td>
                <td className={`${CELL} text-xs [overflow-wrap:anywhere]`}>{entry.batchId}</td>
                <td className={`${CELL} text-right tabular-nums`}>{entry.storedCaseCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Link
        to="/batches"
        className="inline-flex min-h-11 items-center font-medium text-primary underline"
      >
        {copy.importHistoryBatchesLink}
      </Link>
    </>
  );
}
