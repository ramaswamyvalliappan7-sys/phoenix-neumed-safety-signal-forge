import { useId, useSyncExternalStore } from 'react';
import type { ExportType } from '../core/exports/index.ts';
import type { BackupService } from '../services/backup-service.ts';
import type { ExportService } from '../services/export-service.ts';
import type {
  PersistenceMonitor,
  PersistenceStatus,
} from '../services/platform/storage-persistence.ts';
import type { RestoreService } from '../services/restore-service.ts';
import { BackupPanel } from './BackupPanel.tsx';
import { PersistenceStatusSection } from './CapabilityNotice.tsx';
import { copy } from './copy.ts';
import { ExportPanel } from './ExportPanel.tsx';
import { RestorePanel } from './RestorePanel.tsx';
import type { WriterStatusSource } from './StatusBar.tsx';
// Local data page (task 23.1; ADS-15.16, ADS-15.18 to ADS-15.23).
//
// Fixed explanatory text, the observed persistent-storage status (from the existing
// PersistenceMonitor, not a second request), and the existing backup, restore, and CSV export
// panels. The page holds no storage, backup, restore, or export logic and has no "delete all"
// control. It names no browser menu steps, because none has been confirmed by manual test yet
// (task 27.1). All text is fixed copy; no stored value is shown.
const EXPORT_TYPES: readonly ExportType[] = [
  'validation-report',
  'candidate-list',
  'decision-history',
  'reviewer-comments',
];
const NO_SUBSCRIPTION = (): (() => void) => () => undefined;
const NO_STATUS = (): null => null;
function classify(status: PersistenceStatus | null): string {
  switch (status) {
    case null:
      return copy.localDataPersistenceUnknown;
    case 'persistent':
      return copy.localDataPersistenceGranted;
    case 'not-persistent':
    case 'refused':
      return copy.localDataPersistenceNotGranted;
    case 'unavailable':
    case 'check-failed':
      return copy.localDataPersistenceUnsupported;
    case 'not-checked':
      return copy.localDataPersistenceNotChecked;
  }
}
function PersistenceResult({ monitor }: { monitor: PersistenceMonitor | null }) {
  const headingId = useId();
  const status = useSyncExternalStore(
    monitor?.subscribe ?? NO_SUBSCRIPTION,
    monitor?.status ?? NO_STATUS,
  );
  return (
    <section aria-labelledby={headingId} className="mb-10" data-local-data-persistence>
      <h2 id={headingId} className="mb-3 text-xl font-semibold">
        {copy.localDataPersistenceHeading}
      </h2>
      <div aria-live="polite">
        <p className="mb-2 max-w-prose font-medium">{classify(status)}</p>
      </div>
      <PersistenceStatusSection monitor={monitor} />
      <p className="max-w-prose">{copy.localDataPersistenceNote}</p>
    </section>
  );
}
function Statements({
  heading,
  items,
  strong = false,
}: {
  heading: string;
  items: readonly string[];
  strong?: boolean;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="mb-10">
      <h2 id={headingId} className="mb-3 text-xl font-semibold">
        {heading}
      </h2>
      <ul className="flex max-w-prose list-disc flex-col gap-2 pl-5 [overflow-wrap:anywhere]">
        {items.map((text) => (
          <li key={text} className={strong ? 'font-medium' : undefined}>
            {text}
          </li>
        ))}
      </ul>
    </section>
  );
}
export function LocalDataPage({
  persistence = null,
  backup,
  restore,
  exporter,
  writer,
}: {
  persistence?: PersistenceMonitor | null;
  /** The BackupService of this tab; undefined shows no backup panel, null shows it unavailable. */
  backup?: BackupService | null | undefined;
  /** The RestoreService of this tab; undefined shows no restore panel, null shows it unavailable. */
  restore?: RestoreService | null | undefined;
  /** The ExportService of this tab; undefined shows no export panels, null shows them unavailable. */
  exporter?: ExportService | null | undefined;
  /** The writer status of this tab; the restore panel needs it to enable Confirm restore. */
  writer?: WriterStatusSource | undefined;
}) {
  const controlsId = useId();
  return (
    <>
      <h1 className="mb-4 text-2xl font-semibold">{copy.navLocalData}</h1>
      <p className="mb-8 max-w-prose">{copy.localDataIntro}</p>
      <Statements
        heading={copy.localDataLocationHeading}
        items={[
          copy.localDataLocationStored,
          copy.localDataLocationNoSync,
          copy.localDataLocationNoUpload,
          copy.localDataLocationOffline,
        ]}
      />
      <Statements
        heading={copy.localDataLossHeading}
        items={[copy.localDataLossCleared, copy.localDataLossCauses, copy.localDataLossBackup]}
      />
      <PersistenceResult monitor={persistence} />
      <Statements
        heading={copy.localDataRegulatoryHeading}
        items={[
          copy.localDataRegulatoryRecords,
          copy.localDataRegulatoryAudit,
          copy.localDataRegulatoryDemo,
        ]}
      />
      <section aria-labelledby={controlsId} className="mb-10">
        <h2 id={controlsId} className="mb-3 text-xl font-semibold">
          {copy.localDataControlsHeading}
        </h2>
        <p className="mb-4 max-w-prose">{copy.localDataControlsIntro}</p>
        {backup !== undefined && <BackupPanel backup={backup} />}
        {restore !== undefined && writer !== undefined && (
          <RestorePanel restore={restore} writer={writer} />
        )}
        {exporter !== undefined &&
          EXPORT_TYPES.map((type) => <ExportPanel key={type} exporter={exporter} type={type} />)}
      </section>
      <Statements
        heading={copy.localDataRemovalHeading}
        items={[
          copy.localDataRemovalGuidance,
          copy.localDataRemovalPermanent,
          copy.localDataRemovalUndone,
          copy.localDataRemovalBackupFirst,
        ]}
        strong
      />
    </>
  );
}