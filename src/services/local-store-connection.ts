// The Local_Store connection of one tab (design 8.2; ADS-15.11; task 18.2).
//
// The connection is opened on first use and reused. Two signals mean that a newer database
// version exists: the versionchange event on the open connection (the storage layer closes
// the connection itself, task 8.1) and a VersionError when this tab tries to open the older
// version. Either one revokes this tab's write capability through the write gate. The
// cached connection is dropped, so a later read opens the database again and fails with
// VersionError instead of using a closed connection.
import { openPnssfDatabase, type OpenPnssfOptions, type PnssfDatabase } from '../storage/index.ts';

/** The part of the write gate that the connection uses. */
export interface NewerVersionSink {
  revokeForNewerVersion(): void;
}

export interface LocalStoreConnection {
  /** The shared connection; a failed open is not kept, so a later call can try again. */
  open(): Promise<PnssfDatabase>;
}

export interface LocalStoreConnectionDependencies {
  gate: NewerVersionSink;
  /** Defaults to openPnssfDatabase; replaceable in tests. */
  openDatabase?: (options: OpenPnssfOptions) => Promise<PnssfDatabase>;
}

/** True for the browser's VersionError (the database is newer than this application). */
export function isVersionError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('name' in error)) return false;
  return error.name === 'VersionError';
}

export function createLocalStoreConnection(
  deps: LocalStoreConnectionDependencies,
): LocalStoreConnection {
  const openDatabase = deps.openDatabase ?? ((options) => openPnssfDatabase(options));
  let current: Promise<PnssfDatabase> | null = null;
  const onVersionChange = (): void => {
    current = null;
    deps.gate.revokeForNewerVersion();
  };
  return {
    open: () => {
      if (current === null) {
        const opening = openDatabase({ onVersionChange });
        current = opening;
        opening.catch((error: unknown) => {
          if (current === opening) current = null;
          if (isVersionError(error)) deps.gate.revokeForNewerVersion();
        });
      }
      return current;
    },
  };
}
