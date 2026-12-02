import { useSyncExternalStore } from 'react';
import type { UpdatePrompt } from '../services/platform/pwa-update.ts';
import { Button } from './components/Button.tsx';
import { NoticeBand } from './components/NoticeBand.tsx';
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
    <NoticeBand as="div" tone="info" role="status" aria-label={copy.offlineLabel}>
      <p className="font-medium">{copy.offlineStatus}</p>
    </NoticeBand>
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
    <NoticeBand tone="info" aria-label={copy.updateLabel}>
      <div className="flex flex-wrap items-center gap-3">
        <p role="status" className="font-medium">
          {copy.updateAvailable}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => update.activate()}>{copy.updateLoadNow}</Button>
          <Button variant="secondary" onClick={() => update.dismiss()}>
            {copy.updateNotNow}
          </Button>
        </div>
      </div>
    </NoticeBand>
  );
}
