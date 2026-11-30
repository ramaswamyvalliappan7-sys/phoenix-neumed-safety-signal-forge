import { useId, useSyncExternalStore } from 'react';
import type { CapabilityId, CapabilityReport } from '../services/platform/capabilities.ts';
import {
  persistenceWarningNeeded,
  type PersistenceMonitor,
  type PersistenceStatus,
} from '../services/platform/storage-persistence.ts';
import { copy } from './copy.ts';

// Browser capability notice and persistent-storage warning (design 8.4; ADS-15.13, ADS-15.15,
// ADS-15.17; task 18.4). Text only: no case content, reviewer identity, or stored value is
// ever shown here. The persistent-storage text never says that data is guaranteed to survive.

const CAPABILITY_TEXT: Record<CapabilityId, { name: string; effect: string }> = {
  indexeddb: { name: copy.capabilityNameIndexedDb, effect: copy.capabilityEffectIndexedDb },
  'service-worker': {
    name: copy.capabilityNameServiceWorker,
    effect: copy.capabilityEffectServiceWorker,
  },
  'web-locks': { name: copy.capabilityNameWebLocks, effect: copy.capabilityEffectWebLocks },
  'broadcast-channel': {
    name: copy.capabilityNameBroadcastChannel,
    effect: copy.capabilityEffectBroadcastChannel,
  },
  'web-crypto': { name: copy.capabilityNameWebCrypto, effect: copy.capabilityEffectWebCrypto },
  'random-uuid': {
    name: copy.capabilityNameRandomUuid,
    effect: copy.capabilityEffectRandomUuid,
  },
};

const PERSISTENCE_TEXT: Record<PersistenceStatus, string> = {
  'not-checked': copy.persistenceStatusNotChecked,
  persistent: copy.persistenceStatusPersistent,
  'not-persistent': copy.persistenceStatusNotPersistent,
  refused: copy.persistenceStatusRefused,
  unavailable: copy.persistenceStatusUnavailable,
  'check-failed': copy.persistenceStatusCheckFailed,
};

/** Names every missing capability with its functional consequence. Null when none is missing. */
export function CapabilityNotice({ report }: { report: CapabilityReport | null }) {
  const headingId = useId();
  if (report === null || report.missing.length === 0) return null;
  return (
    <section
      aria-labelledby={headingId}
      className="border-b border-warning-text/30 bg-warning-bg px-4 py-3 text-sm text-warning-text"
    >
      <div className="mx-auto max-w-7xl">
        <h2 id={headingId} className="font-semibold">
          {copy.capabilityHeading}
        </h2>
        <p role="alert" className="mt-1">
          {copy.capabilityIntro}
        </p>
        <ul className="mt-2 flex flex-col gap-2">
          {report.missing.map((id) => (
            <li key={id} className="break-words">
              <span className="font-medium">{CAPABILITY_TEXT[id].name}.</span>{' '}
              {copy.capabilityEffectLabel} {CAPABILITY_TEXT[id].effect}
            </li>
          ))}
        </ul>
        {report.secureContextRelevant && (
          <p className="mt-2">
            {report.secureContext === false && `${copy.capabilitySecureContextNotSecure} `}
            {copy.capabilitySecureContextNote}
          </p>
        )}
      </div>
    </section>
  );
}

function useStatus(monitor: PersistenceMonitor): PersistenceStatus {
  return useSyncExternalStore(monitor.subscribe, monitor.status);
}

/**
 * Persistent warning that browser storage may be removed. The wrapper is always rendered, so
 * that a warning that appears after the first save is announced politely.
 */
export function PersistenceWarning({ monitor }: { monitor: PersistenceMonitor | null }) {
  if (monitor === null) return null;
  return <PersistenceWarningInner monitor={monitor} />;
}

function PersistenceWarningInner({ monitor }: { monitor: PersistenceMonitor }) {
  const headingId = useId();
  const status = useStatus(monitor);
  return (
    <div aria-live="polite">
      {persistenceWarningNeeded(status) && (
        <section
          aria-labelledby={headingId}
          className="border-b border-warning-text/30 bg-warning-bg px-4 py-3 text-sm text-warning-text"
        >
          <div className="mx-auto max-w-7xl">
            <h2 id={headingId} className="font-semibold">
              {copy.persistenceWarningHeading}
            </h2>
            <p className="mt-1">
              {PERSISTENCE_TEXT[status]} {copy.persistenceAdvice}
            </p>
          </div>
        </section>
      )}
    </div>
  );
}

/** The observed persistence status, shown on the Settings page (the local-data interface). */
export function PersistenceStatusSection({ monitor }: { monitor: PersistenceMonitor | null }) {
  if (monitor === null) return null;
  return <PersistenceStatusInner monitor={monitor} />;
}

function PersistenceStatusInner({ monitor }: { monitor: PersistenceMonitor }) {
  const headingId = useId();
  const status = useStatus(monitor);
  return (
    <section aria-labelledby={headingId} className="mb-10">
      <h2 id={headingId} className="mb-3 text-xl font-semibold">
        {copy.persistenceHeading}
      </h2>
      <p className="max-w-prose">
        <span className="font-medium">{copy.persistenceStatusLabel}</span>{' '}
        {PERSISTENCE_TEXT[status]}
      </p>
    </section>
  );
}
