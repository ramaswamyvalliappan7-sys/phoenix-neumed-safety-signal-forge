import { Link } from 'react-router';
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
export function OverviewPage() {
  return (
    <>
      <h1 className="mb-4 text-2xl font-semibold">{copy.overviewHeading}</h1>
      <p className="mb-8 max-w-prose">{copy.overviewScaffoldNotice}</p>
      <section aria-labelledby="getting-started-heading" className="max-w-prose">
        <h2 id="getting-started-heading" className="mb-2 text-xl font-semibold">
          {copy.gettingStartedHeading}
        </h2>
        <p className="mb-3">{copy.gettingStartedIntro}</p>
        <ol className="space-y-3">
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
