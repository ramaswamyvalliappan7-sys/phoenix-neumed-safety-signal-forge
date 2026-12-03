import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { CandidateReader } from '../services/candidate-reader.ts';
import { buttonClasses } from './components/Button.tsx';
import { copy } from './copy.ts';

// Page content for the application shell (task 11.1). The Decision history page is a
// placeholder until task 11.6 builds it; the Duplicate candidates page is
// DuplicateCandidatesPage.tsx (task 11.4); the Import page is
// ImportPage.tsx (task 11.2) and the Cases pages are CasesPage.tsx (task 11.3). A placeholder shows no control, so nothing appears to import, review, or save.

const GETTING_STARTED = [
  { path: '/import', title: copy.gettingStartedImportTitle, text: copy.gettingStartedImportText },
  {
    path: '/validation',
    title: copy.gettingStartedValidateTitle,
    text: copy.gettingStartedValidateText,
  },
  {
    path: '/duplicate-candidates',
    title: copy.gettingStartedScreenTitle,
    text: copy.gettingStartedScreenText,
  },
  {
    path: '/decision-history',
    title: copy.gettingStartedReviewTitle,
    text: copy.gettingStartedReviewText,
  },
  {
    path: '/local-data',
    title: copy.gettingStartedExportTitle,
    text: copy.gettingStartedExportText,
  },
] as const;
/** Counts read from the stored data (read only); null while loading or when unavailable. */
interface OverviewCounts {
  cases: number;
  listed: number;
  notReviewed: number;
}

function useOverviewCounts(reader: CandidateReader | null): OverviewCounts | 'failed' | null {
  const [counts, setCounts] = useState<OverviewCounts | 'failed' | null>(null);
  useEffect(() => {
    if (reader === null) return undefined;
    let active = true;
    Promise.resolve()
      .then(() => reader.listCandidates())
      .then(
        (data) => {
          if (!active) return;
          setCounts({
            cases: data.storedCaseCount,
            listed: data.entries.length,
            notReviewed: data.entries.filter((e) => e.currentDisposition === null).length,
          });
        },
        () => {
          // The error is not shown or kept: it could contain stored content.
          if (active) setCounts('failed');
        },
      );
    return () => {
      active = false;
    };
  }, [reader]);
  return counts;
}

function OverviewStatus({ reader }: { reader: CandidateReader }) {
  const counts = useOverviewCounts(reader);
  const tiles =
    counts === null || counts === 'failed'
      ? null
      : [
          { label: copy.overviewCountCases, value: counts.cases, to: '/cases' },
          { label: copy.overviewCountListed, value: counts.listed, to: '/duplicate-candidates' },
          {
            label: copy.overviewCountNotReviewed,
            value: counts.notReviewed,
            to: '/duplicate-candidates',
          },
        ];
  return (
    <section aria-labelledby="overview-status-heading" className="mb-8" data-overview-status>
      <h2 id="overview-status-heading" className="mb-2 text-xl font-semibold">
        {copy.overviewStatusHeading}
      </h2>
      {counts === null && <p aria-busy="true">{copy.overviewStatusLoading}</p>}
      {counts === 'failed' && <p>{copy.overviewStatusFailed}</p>}
      {tiles !== null && (
        <>
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {tiles.map((tile) => (
              <li key={tile.label} className="rounded-card border border-line bg-white px-4 py-3">
                <p className="text-3xl font-semibold text-brand-800 tabular-nums">{tile.value}</p>
                <p className="text-sm">
                  <Link to={tile.to} className="inline-flex min-h-11 items-center text-primary underline">
                    {tile.label}
                  </Link>
                </p>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-ink-muted">{copy.overviewStatusNote}</p>
        </>
      )}
    </section>
  );
}

export function OverviewPage({
  candidateReader = null,
}: {
  candidateReader?: CandidateReader | null;
}) {
  return (
    <>
      <h1 className="mb-4 text-2xl font-semibold">{copy.overviewHeading}</h1>
      {/* First impression (UX refinement F8): what the demonstration does, its limits, and the
          next action, in one card on white (the logo and brand rule sit above it). */}
      <section
        aria-label={copy.overviewIntroLabel}
        className="mb-8 rounded-card border border-line border-t-4 border-t-brand-700 bg-white p-5 sm:p-6"
      >
        <p className="mb-2 text-xs font-semibold tracking-wide text-ink-muted uppercase">
          {copy.overviewEyebrow}
        </p>
        <p className="mb-3 max-w-3xl text-xl font-semibold text-ink">{copy.overviewLead}</p>
        <p className="mb-5 max-w-prose">{copy.overviewScaffoldNotice}</p>
        <div className="flex flex-wrap gap-3">
          <Link to="/import" className={buttonClasses('primary', { link: true })}>
            {copy.overviewStartAction}
          </Link>
          <Link to="/duplicate-candidates" className={buttonClasses('secondary', { link: true })}>
            {copy.overviewReviewAction}
          </Link>
        </div>
      </section>
      {candidateReader !== null && <OverviewStatus reader={candidateReader} />}
      <section aria-labelledby="getting-started-heading">
        <h2 id="getting-started-heading" className="mb-2 text-xl font-semibold">
          {copy.gettingStartedHeading}
        </h2>
        <p className="mb-3 max-w-prose">{copy.gettingStartedIntro}</p>
        <ol className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {GETTING_STARTED.map((step) => (
            <li key={step.path} className="rounded-card border border-slate-200 bg-white px-4 py-3">
              <Link
                to={step.path}
                className="inline-flex min-h-11 items-center font-semibold text-primary underline"
              >
                {step.title}
              </Link>
              <p>{step.text}</p>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
export function PlaceholderPage({ heading }: { heading: string }) {
  return (
    <>
      <h1 className="mb-4 text-2xl font-semibold">{heading}</h1>
      <p className="max-w-prose">{copy.pagePlaceholderNotice}</p>
    </>
  );
}

export function NotFoundPage() {
  return (
    <>
      <h1 className="mb-4 text-2xl font-semibold">{copy.notFoundHeading}</h1>
      <p className="mb-4">{copy.notFoundBody}</p>
      <Link to="/" className="text-primary underline">
        {copy.notFoundLink}
      </Link>
    </>
  );
}
