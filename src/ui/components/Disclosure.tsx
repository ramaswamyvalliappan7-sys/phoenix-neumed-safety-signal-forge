import type { ReactNode } from 'react';

// Disclosure primitive (PNSSF redesign phase 1): native <details> and <summary>, so the
// browser provides the keyboard behaviour (Enter and Space) and the expanded state for
// assistive technology. It is for secondary detail such as identifiers and version
// metadata. Required comparison evidence must not be placed inside a closed disclosure only
// to make a page look shorter. The chevron turns in 150 ms; the reduced-motion rule in
// styles.css removes that transition.

export function Disclosure({
  summary,
  children,
  defaultOpen = false,
  className,
}: {
  /** The always-visible label of the hidden content. */
  summary: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  className?: string;
}) {
  const classes = 'group rounded-card border border-line bg-white';
  return (
    <details
      open={defaultOpen}
      className={className === undefined ? classes : `${classes} ${className}`}
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-card px-4 py-2 font-semibold text-ink hover:bg-subtle [&::-webkit-details-marker]:hidden">
        <svg
          width={16}
          height={16}
          viewBox="0 0 16 16"
          aria-hidden={true}
          data-icon="chevron"
          className="shrink-0 text-ink-muted transition-transform duration-150 ease-standard group-open:rotate-90"
        >
          <path
            d="M6 3l5 5-5 5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <span className="min-w-0 [overflow-wrap:anywhere]">{summary}</span>
      </summary>
      <div className="border-t border-line px-4 py-3">{children}</div>
    </details>
  );
}
