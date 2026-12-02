import type { ReactNode } from 'react';

// Badge primitive (PNSSF redesign phase 1): a short status or category word, for example a
// band, a relationship, or "Not reviewed". The word is always visible text; colour and the
// optional icon only repeat it (WCAG 1.4.1). Tones avoid traffic-light meanings: a band or a
// disposition uses "neutral" or "brand", never green for "good" or red for "bad". Severity
// tones are for Findings and problems only. Provenance badges stay in ../labels.tsx.
//
// Measured text contrast (WCAG 2.x): neutral ink on subtle 12.87:1; brand-800 on brand-50
// 7.52:1; info 6.16:1; warning 6.38:1; error 6.05:1.

export type BadgeTone = 'neutral' | 'brand' | 'info' | 'warning' | 'error';

const TONE: Readonly<Record<BadgeTone, string>> = {
  neutral: 'border-line bg-subtle text-ink',
  brand: 'border-brand-100 bg-brand-50 text-brand-800',
  info: 'border-info-text/30 bg-info-bg text-info-text',
  warning: 'border-warning-text/30 bg-warning-bg text-warning-text',
  error: 'border-error-text/30 bg-error-bg text-error-text',
};

export function Badge({
  tone = 'neutral',
  icon,
  children,
}: {
  tone?: BadgeTone;
  /** A decorative icon; it must be aria-hidden because the text already says the same. */
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <span
      data-tone={tone}
      className={`inline-flex max-w-full items-center gap-1 rounded-control border px-2 py-0.5 text-sm font-semibold [overflow-wrap:anywhere] ${TONE[tone]}`}
    >
      {icon}
      <span className="min-w-0">{children}</span>
    </span>
  );
}
