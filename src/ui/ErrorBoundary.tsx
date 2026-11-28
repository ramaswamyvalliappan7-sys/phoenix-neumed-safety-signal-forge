import { Component, type ReactNode } from 'react';
import { copy } from './copy.ts';

// Error boundary around the page content (design, Error Handling; task 11.1). It sits
// inside the persistent chrome, so the synthetic-data banner, the status bar, and the
// navigation stay visible when a page fails. It shows only the fixed wording from the
// design: never the error message, a stack trace, or any field value. It does not write,
// clear, or change stored data; the offered recovery is a reload of the application.
interface Props {
  children: ReactNode;
}

interface State {
  failed: boolean;
}

export class PageErrorBoundary extends Component<Props, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div
        role="alert"
        className="rounded-card border border-error-text/40 bg-error-bg p-4 text-error-text"
      >
        <h1 className="mb-2 text-2xl font-semibold">{copy.errorBoundaryHeading}</h1>
        <p className="mb-4">{copy.errorBoundaryMessage}</p>
        <button
          type="button"
          className="min-h-11 rounded-control bg-primary px-4 py-2 font-medium text-white"
          onClick={() => window.location.reload()}
        >
          {copy.errorBoundaryReload}
        </button>
      </div>
    );
  }
}
