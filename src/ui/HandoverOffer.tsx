import { useCallback, useId, useState, useSyncExternalStore } from 'react';
import type { WriterCoordinator } from '../coordination/index.ts';
import { copy } from './copy.ts';
import { hasUnsavedWork } from './unsaved-work.ts';

// The handover offer (design 8.1; ADS-20.6; task 18.1). It appears only while the browser
// has passed the Writer_Lock to this tab and the tab is still read-only. Editing starts only
// after the user presses "Reload data and enable editing" and the stored data was reloaded.
// "Not now" releases the lock for the next waiting tab. The messages are in role="alert"
// regions so that screen readers announce them; focus moves to the main content after the
// decision, never while the offer is only shown.

/** The part of the WriterCoordinator that the offer uses. */
export type HandoverSource = Pick<
  WriterCoordinator,
  'offerAvailable' | 'acceptWriterRole' | 'declineWriterRole' | 'onRoleChange'
>;

function focusMain(): void {
  document.getElementById('main-content')?.focus();
}

export function HandoverOffer({
  handover,
  announce,
}: {
  handover: HandoverSource;
  announce: (text: string) => void;
}) {
  const headingId = useId();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [warnUnsaved, setWarnUnsaved] = useState(false);
  const subscribe = useCallback(
    (onChange: () => void) => handover.onRoleChange(() => onChange()),
    [handover],
  );
  const offered = useSyncExternalStore(subscribe, () => {
    try {
      return handover.offerAvailable();
    } catch {
      return false;
    }
  });
  if (!offered) return null;

  const accept = (): void => {
    // Reloading removes text that is not saved; the user confirms that first (ADS-20.10).
    if (!warnUnsaved && hasUnsavedWork()) {
      setWarnUnsaved(true);
      return;
    }
    setBusy(true);
    setFailed(false);
    handover.acceptWriterRole().then(
      () => {
        setBusy(false);
        setWarnUnsaved(false);
        announce(copy.handoverAccepted);
        focusMain();
      },
      () => {
        setBusy(false);
        setFailed(true);
      },
    );
  };
  const decline = (): void => {
    handover.declineWriterRole();
    announce(copy.handoverDeclined);
    focusMain();
  };
  const buttonClass =
    'min-h-11 min-w-11 rounded-control border border-primary px-4 py-2 font-medium';
  return (
    <section
      aria-labelledby={headingId}
      className="border-b border-primary/30 bg-primary/10 px-4 py-3 text-sm"
    >
      <div className="mx-auto max-w-7xl">
        <h2 id={headingId} className="font-semibold">
          {copy.handoverLabel}
        </h2>
        <p role="alert" className="mt-1">
          {copy.handoverOfferText}
        </p>
        {warnUnsaved && (
          <p role="alert" className="mt-1 font-medium">
            {copy.handoverUnsavedWarning}
          </p>
        )}
        {failed && (
          <p role="alert" className="mt-1 font-medium text-error-text">
            {copy.handoverReloadFailed}
          </p>
        )}
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            className={`${buttonClass} bg-primary text-white`}
            disabled={busy}
            onClick={accept}
          >
            {busy ? copy.handoverReloading : copy.handoverAccept}
          </button>
          <button
            type="button"
            className={`${buttonClass} text-primary`}
            disabled={busy}
            onClick={decline}
          >
            {copy.handoverDecline}
          </button>
        </div>
      </div>
    </section>
  );
}
