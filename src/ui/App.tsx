import { Link, NavLink, Route, Routes } from 'react-router';
import { copy } from './copy.ts';

// Minimal accessible application shell (task 1.1). The full shell with status bar,
// complete navigation, and responsive drawer is built in task 11.1.
export function App() {
  return (
    <div className="flex min-h-screen flex-col bg-surface text-ink">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-control focus:bg-white focus:px-4 focus:py-2"
        onClick={(event) => {
          // Hash routing uses the URL hash, so move focus directly instead of changing it.
          event.preventDefault();
          document.getElementById('main-content')?.focus();
        }}
      >
        {copy.skipLink}
      </a>

      <header>
        <section
          aria-label={copy.bannerLabel}
          className="border-b border-warning-text/30 bg-warning-bg px-4 py-3 text-warning-text"
        >
          <p className="mx-auto max-w-5xl text-sm font-medium">{copy.syntheticDataBanner}</p>
        </section>
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-4 py-4">
          <div>
            <p className="text-xl font-semibold">{copy.appName}</p>
            <p className="text-sm text-slate-600">{copy.appTagline}</p>
          </div>
          <nav aria-label={copy.navLabel}>
            <ul className="flex gap-2">
              <li>
                <NavLink
                  to="/"
                  end
                  className={({ isActive }) =>
                    `inline-flex min-h-11 min-w-11 items-center rounded-control px-3 ${
                      isActive ? 'bg-primary text-white' : 'text-primary underline'
                    }`
                  }
                >
                  {copy.navOverview}
                </NavLink>
              </li>
            </ul>
          </nav>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-5xl flex-1 px-4 py-6">
        <Routes>
          <Route path="/" element={<Overview />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </main>

      <footer className="border-t border-slate-200 px-4 py-4 text-sm text-slate-600">
        <p className="mx-auto max-w-5xl">{copy.footerText}</p>
      </footer>
    </div>
  );
}

function Overview() {
  return (
    <>
      <h1 className="mb-4 text-2xl font-semibold">{copy.overviewHeading}</h1>
      <p>{copy.overviewScaffoldNotice}</p>
    </>
  );
}

function NotFound() {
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
