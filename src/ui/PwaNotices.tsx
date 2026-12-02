import { useSyncExternalStore } from 'react';
import type { UpdatePrompt } from '../services/platform/pwa-update.ts';
import { copy } from './copy.ts';
// Offline status and update notice (task 25.2; ADS-15.8 to ADS-15.11). Text only: no case
// content is shown here, and nothing is sent anywhere.

function subscribeOnline(onChange: () => void): () => void {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}
function readOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}
const NO_SUBSCRIPTION = (): (() => void) => () => undefined;
const NO_UPDATE = (): boolean => false;

/** Shown while the browser reports no connection; removed when the connection returns. */
export function OfflineNotice() {
  const online = useSyncExternalStore(subscribeOnline, readOnline);
  if (online) return null;
  return (
    <div
      role="status"
      aria-label={copy.offlineLabel}
      className="border-b border-info-text/30 bg-info-bg px-4 py-2 text-sm text-info-text"
    >
      <p className="mx-auto max-w-7xl font-medium">{copy.offlineStatus}</p>
    </div>
  );
}

/** Asks before a waiting new version is activated; it is never activated without a click. */
export function UpdateNotice({ update }: { update: UpdatePrompt | null }) {
  const available = useSyncExternalStore(
    update?.subscribe ?? NO_SUBSCRIPTION,
    update?.available ?? NO_UPDATE,
  );
  if (update === null || !available) return null;
  return (
    <section
      aria-label={copy.updateLabel}
      className="border-b border-info-text/30 bg-info-bg px-4 py-3 text-sm text-info-text"
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3">
        <p role="status" className="font-medium">
          {copy.updateAvailable}
        </p>
        <button
          type="button"
          className="min-h-11 min-w-11 rounded-control bg-primary px-4 py-2 font-medium text-white"
          onClick={() => update.activate()}
        >
          {copy.updateLoadNow}
        </button>
        <button
          type="button"
          className="min-h-11 min-w-11 rounded-control border border-primary px-4 py-2 font-medium text-primary"
          onClick={() => update.dismiss()}
        >
          {copy.updateNotNow}
        </button>
      </div>
    </section>
  );
}
