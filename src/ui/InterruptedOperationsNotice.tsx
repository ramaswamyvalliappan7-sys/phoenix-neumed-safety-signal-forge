import { useId, useSyncExternalStore } from 'react';
import { Button } from './components/Button.tsx';
import { NoticeBand } from './components/NoticeBand.tsx';
import { copy } from './copy.ts';
import {
  interruptedOperationText,
  type InterruptedOperationsStore,
} from './interrupted-operations.ts';

// Notices of the interrupted-operation list (design 8.3; ADS-20.12, ADS-20.13; task 18.2).
// Each notice has a native button that acknowledges it with the keyboard or a pointer. The
// messages are text only: no case content, reviewer identity, or stored value is shown.

export function InterruptedOperationsNotice({ store }: { store: InterruptedOperationsStore }) {
  const headingId = useId();
  const snap = useSyncExternalStore(store.subscribe, store.snapshot);
  if (snap.items.length === 0 && snap.message === null) return null;
  return (
    <NoticeBand tone="warning" aria-labelledby={headingId}>
      <div>
        <h2 id={headingId} className="font-semibold">
          {copy.interruptedHeading}
        </h2>
        <ul className="mt-2 flex flex-col gap-2">
          {snap.items.map((item) => (
            <li key={item.operationId} className="flex flex-wrap items-center gap-2">
              <p className="min-w-0 flex-1 break-words">{interruptedOperationText(item)}</p>
              <Button
                variant="secondary"
                onClick={() => {
                  void store.acknowledge(item.operationId);
                }}
              >
                {copy.interruptedAcknowledge}
              </Button>
            </li>
          ))}
        </ul>
        {snap.message === 'read-failed' && (
          <p role="alert" className="mt-2">
            {copy.interruptedReadFailed}
          </p>
        )}
        {snap.message === 'acknowledge-failed' && (
          <p role="alert" className="mt-2">
            {copy.interruptedAcknowledgeFailed}
          </p>
        )}
        {snap.message === 'acknowledged' && (
          <p role="status" className="mt-2">
            {copy.interruptedAcknowledged}
          </p>
        )}
      </div>
    </NoticeBand>
  );
}

/** Shown after a newer database version was opened in another tab (ADS-15.11). */
export function NewerVersionNotice({
  writer,
}: {
  writer: { readOnlyReason(): string | null; onRoleChange(listener: () => void): () => void };
}) {
  const labelId = useId();
  const shown = useSyncExternalStore(
    (onChange: () => void) => writer.onRoleChange(() => onChange()),
    () => {
      try {
        return writer.readOnlyReason() === 'newer-version-opened';
      } catch {
        return false;
      }
    },
  );
  if (!shown) return null;
  return (
    <NoticeBand tone="warning" aria-labelledby={labelId}>
      <h2 id={labelId} className="font-semibold">
        {copy.versionChangeLabel}
      </h2>
      <p role="alert" className="mt-1">
        {copy.versionChangeNotice}
      </p>
    </NoticeBand>
  );
}
