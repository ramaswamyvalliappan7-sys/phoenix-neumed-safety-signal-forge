import type { ReactNode } from 'react';

// Page header primitive (PNSSF redesign phase 1): the one h1 of a page, an optional short
// eyebrow and breadcrumb above it, a one-line purpose sentence, and the page-level actions.
// Actions come after the heading in the document, so the reading and Tab order is heading
// first; on wide screens they sit at the right. A plain div is used, not <header>, so that
// no extra landmark appears inside <main>.

export function PageHeader({
  title,
  eyebrow,
  breadcrumb,
  description,
  actions,
}: {
  title: ReactNode;
  /** A short context word above the title, for example the workflow area. */
  eyebrow?: ReactNode;
  /** A back link or a breadcrumb navigation, given by the page. */
  breadcrumb?: ReactNode;
  /** One sentence about what the page is for. */
  description?: ReactNode;
  /** The page-level actions; at most one primary Button. */
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col gap-4 border-b border-line pb-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {breadcrumb !== undefined && <div className="mb-2 text-sm">{breadcrumb}</div>}
        {eyebrow !== undefined && (
          <p className="mb-1 text-xs font-semibold tracking-wide text-ink-muted uppercase">
            {eyebrow}
          </p>
        )}
        <h1 className="text-2xl font-semibold tracking-tight text-ink [overflow-wrap:anywhere]">
          {title}
        </h1>
        {description !== undefined && (
          <p className="mt-1 max-w-prose text-ink-muted">{description}</p>
        )}
      </div>
      {actions !== undefined && (
        <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
      )}
    </div>
  );
}
