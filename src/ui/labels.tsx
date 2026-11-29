import type { Severity } from '../core/types.ts';
import { copy } from './copy.ts';

// Severity and provenance labels shared by the Import_Report (task 11.2) and the Case list
// and Case detail views (task 11.3). Design 12.2: each severity is shown with its word and
// its own icon shape (octagon, triangle, circle with "i"), never by colour alone (INT-9.3).

function SeverityIcon({ severity }: { severity: Severity }) {
  const common = { width: 16, height: 16, viewBox: '0 0 16 16', 'aria-hidden': true } as const;
  if (severity === 'Error') {
    return (
      <svg {...common} className="inline shrink-0" data-icon="octagon">
        <polygon points="5,1 11,1 15,5 15,11 11,15 5,15 1,11 1,5" fill="currentColor" />
      </svg>
    );
  }
  if (severity === 'Warning') {
    return (
      <svg {...common} className="inline shrink-0" data-icon="triangle">
        <polygon points="8,1 15,15 1,15" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg {...common} className="inline shrink-0" data-icon="circle-i">
      <circle cx="8" cy="8" r="7" fill="currentColor" />
      <rect x="7" y="7" width="2" height="5" fill="white" />
      <rect x="7" y="4" width="2" height="2" fill="white" />
    </svg>
  );
}

const SEVERITY_STYLE: Record<Severity, string> = {
  Error: 'bg-error-bg text-error-text',
  Warning: 'bg-warning-bg text-warning-text',
  Information: 'bg-info-bg text-info-text',
};

export function SeverityLabel({ severity }: { severity: Severity }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-control px-2 py-0.5 text-sm font-semibold ${SEVERITY_STYLE[severity]}`}
    >
      <SeverityIcon severity={severity} />
      {severity}
    </span>
  );
}

export function RuleOutputLabel() {
  return (
    <span className="inline-flex items-center rounded-control bg-provenance-rule px-2 py-0.5 text-sm font-semibold text-white">
      {copy.labelRuleOutput}
    </span>
  );
}

export function SourceDataLabel() {
  return (
    <span className="inline-flex items-center rounded-control border border-slate-400 bg-slate-100 px-2 py-0.5 text-sm font-semibold text-ink">
      {copy.labelSourceData}
    </span>
  );
}

/** "Human comment" provenance badge (design 12.2: amber-brown badge with a "person" icon). */
export function HumanCommentLabel() {
  return (
    <span className="inline-flex items-center gap-1 rounded-control bg-provenance-human px-2 py-0.5 text-sm font-semibold text-white">
      <svg
        width={16}
        height={16}
        viewBox="0 0 16 16"
        aria-hidden={true}
        className="inline shrink-0"
        data-icon="person"
      >
        <circle cx="8" cy="5" r="3" fill="currentColor" />
        <path d="M2 15c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5z" fill="currentColor" />
      </svg>
      {copy.labelHumanComment}
    </span>
  );
}
