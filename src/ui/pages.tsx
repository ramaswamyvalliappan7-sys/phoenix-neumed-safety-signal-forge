import { Link } from 'react-router';
import { copy } from './copy.ts';

// Page content for the application shell (task 11.1). The Decision history page is a
// placeholder until task 11.6 builds it; the Duplicate candidates page is
// DuplicateCandidatesPage.tsx (task 11.4); the Import page is
// ImportPage.tsx (task 11.2) and the Cases pages are CasesPage.tsx (task 11.3). A placeholder shows no control, so nothing appears to import, review, or save.

export function OverviewPage() {
  return (
    <>
      <h1 className="mb-4 text-2xl font-semibold">{copy.overviewHeading}</h1>
      <p className="max-w-prose">{copy.overviewScaffoldNotice}</p>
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
