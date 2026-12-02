import type { HTMLAttributes, ReactNode } from 'react';
import { NoticeIcon, type NoticeTone } from './Notice.tsx';

// Full-width notice band of the application shell (PNSSF redesign phase 2). The shell's
// status notices (offline, update, editing handover, interrupted operations, newer version,
// missing browser features, storage persistence, data changed in another tab) share this
// one layout: a tinted band across the page, its content aligned with the page width, and
// the tone's icon shape. Problems that need the user's attention use "warning"; states that
// only inform use "info"; an offered action that is not a problem uses "brand".
//
// The caller keeps its own element, name and roles (section with aria-labelledby, or a div
// with role="status"), so landmarks and live regions are unchanged by the restyling.

const BAND: Readonly<Record<NoticeTone, string>> = {
  neutral: 'border-line bg-white text-ink',
  brand: 'border-brand-100 bg-brand-50 text-ink',
  info: 'border-info-text/25 bg-info-bg text-info-text',
  warning: 'border-warning-text/30 bg-warning-bg text-warning-text',
  error: 'border-error-text/30 bg-error-bg text-error-text',
};

export function NoticeBand({
  as: Element = 'section',
  tone,
  children,
  ...rest
}: Omit<HTMLAttributes<HTMLElement>, 'className'> & {
  as?: 'section' | 'div';
  tone: NoticeTone;
  children: ReactNode;
}) {
  return (
    <Element data-tone={tone} className={`border-b text-sm ${BAND[tone]}`} {...rest}>
      <div className="mx-auto flex max-w-page gap-3 px-4 py-3 sm:px-6 lg:px-8">
        <NoticeIcon tone={tone} size={18} />
        <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">{children}</div>
      </div>
    </Element>
  );
}
