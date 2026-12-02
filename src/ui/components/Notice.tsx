import type { HTMLAttributes, ReactNode } from 'react';

// Notice primitive (PNSSF redesign phase 1, brand tone added in phase 2): a block message
// with a tone, its own icon shape, and a visible title word, so that meaning never depends on
// colour alone (design 12.2, INT-9.3). The shapes match the severity icons in ../labels.tsx:
// octagon for error, triangle for warning, circle with "i" for information. "brand" (circle
// with a tick) is for an offered action that is not a problem, for example the editing
// handover. "neutral" is for quiet, permanent statements. The caller passes role="alert" or
// role="status" when the notice must be announced, and the title text from copy.ts.
// Measured text contrast: error 6.05:1, warning 6.38:1, info 6.16:1, brand (ink on
// brand-50) 13.29:1, neutral ink on white 14.63:1.

export type NoticeTone = 'neutral' | 'brand' | 'info' | 'warning' | 'error';

const TONE: Readonly<Record<NoticeTone, string>> = {
  neutral: 'border-line bg-white text-ink',
  brand: 'border-brand-100 bg-brand-50 text-ink',
  info: 'border-info-text/40 bg-info-bg text-info-text',
  warning: 'border-warning-text/40 bg-warning-bg text-warning-text',
  error: 'border-error-text/40 bg-error-bg text-error-text',
};

/** The decorative icon shape of a tone (aria-hidden; the text carries the meaning). */
export function NoticeIcon({ tone, size = 20 }: { tone: NoticeTone; size?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 16 16',
    'aria-hidden': true,
    className: 'mt-0.5 shrink-0',
  } as const;
  if (tone === 'error') {
    return (
      <svg {...common} data-icon="octagon">
        <polygon points="5,1 11,1 15,5 15,11 11,15 5,15 1,11 1,5" fill="currentColor" />
      </svg>
    );
  }
  if (tone === 'warning') {
    return (
      <svg {...common} data-icon="triangle">
        <polygon points="8,1 15,15 1,15" fill="currentColor" />
      </svg>
    );
  }
  if (tone === 'info') {
    return (
      <svg {...common} data-icon="circle-i">
        <circle cx="8" cy="8" r="7" fill="currentColor" />
        <rect x="7" y="7" width="2" height="5" fill="white" />
        <rect x="7" y="4" width="2" height="2" fill="white" />
      </svg>
    );
  }
  if (tone === 'brand') {
    return (
      <svg {...common} data-icon="circle-check" className="mt-0.5 shrink-0 text-brand-700">
        <circle cx="8" cy="8" r="7" fill="currentColor" />
        <path
          d="M4.5 8.2l2.3 2.3 4.7-4.8"
          fill="none"
          stroke="white"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg {...common} data-icon="square-line">
      <rect x="1.5" y="1.5" width="13" height="13" rx="2" fill="none" stroke="currentColor" />
      <rect x="4" y="7" width="8" height="2" fill="currentColor" />
    </svg>
  );
}

export function Notice({
  tone = 'neutral',
  title,
  children,
  className,
  ...rest
}: HTMLAttributes<HTMLDivElement> & {
  tone?: NoticeTone;
  /** A short visible title, for example "Warning" or "Before you export". */
  title?: ReactNode;
  children?: ReactNode;
}) {
  const classes = `flex gap-3 rounded-card border px-4 py-3 ${TONE[tone]}`;
  return (
    <div
      data-tone={tone}
      className={className === undefined ? classes : `${classes} ${className}`}
      {...rest}
    >
      <NoticeIcon tone={tone} />
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        {title !== undefined && <p className="font-semibold">{title}</p>}
        {children}
      </div>
    </div>
  );
}
