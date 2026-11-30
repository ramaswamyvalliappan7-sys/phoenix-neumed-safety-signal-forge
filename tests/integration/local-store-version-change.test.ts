// @vitest-environment node
// Task 18.2: a newer database version opened in another tab (ADS-15.11). A real IndexedDB
// upgrade in fake-indexeddb closes this tab's connection, revokes write capability through the
// write gate, releases the Writer_Lock, and no later write runs through the closed connection.
import { openDB } from 'idb';
import { describe, expect, it, vi } from 'vitest';
import {
  createWriterCoordinator,
  createWriteGate,
  WRITER_LOCK_NAME,
} from '../../src/coordination/index.ts';
import { createLocalStoreConnection } from '../../src/services/local-store-connection.ts';
import { createRunWrite, PNSSF_DB_NAME, PNSSF_SCHEMA_VERSION } from '../../src/storage/index.ts';
import { createFixedStepClock, createSequentialIdGenerator } from '../support/fakes.ts';
import { createSimulatedLockManager, flush } from '../support/lock-manager.ts';
import { withFreshIndexedDb } from '../support/storage.ts';

withFreshIndexedDb();

/** Opens the database at a newer schema version, as another tab of a newer application would. */
async function openNewerVersion(): Promise<void> {
  const newer = await openDB(PNSSF_DB_NAME, PNSSF_SCHEMA_VERSION + 1);
  newer.close();
}

describe('newer database version (task 18.2)', () => {
  it('closes this connection, reports the version change once, and refuses a later open', async () => {
    const gate = { revokeForNewerVersion: vi.fn() };
    const connection = createLocalStoreConnection({ gate });
    const first = await connection.open();
    await openNewerVersion();
    expect(gate.revokeForNewerVersion).toHaveBeenCalledTimes(1);
    expect(() => first.transaction(['meta'], 'readonly')).toThrow();
    const refused = await connection.open().then(
      () => null,
      (error: unknown) => error,
    );
    expect(refused).toMatchObject({ name: 'VersionError' });
    expect(gate.revokeForNewerVersion).toHaveBeenCalledTimes(2);
  });

  it('after the change the tab is read-only, releases the Writer_Lock, and runWrite stores nothing', async () => {
    const locks = createSimulatedLockManager();
    const coordinator = createWriterCoordinator({ locks });
    const gate = createWriteGate(coordinator);
    await gate.start();
    await flush();
    expect(gate.role()).toBe('writer');

    const connection = createLocalStoreConnection({ gate });
    const first = await connection.open();
    await openNewerVersion();
    await flush();

    expect(gate.role()).toBe('read-only');
    expect(gate.readOnlyReason()).toBe('newer-version-opened');
    expect(gate.offerAvailable()).toBe(false);
    expect(locks.isHeld(WRITER_LOCK_NAME)).toBe(false);
    await expect(gate.acceptWriterRole()).rejects.toThrow();

    const runWrite = createRunWrite({
      db: first,
      writer: gate,
      clock: createFixedStepClock(),
      ids: createSequentialIdGenerator(),
      tabSession: 'tab_after_change',
    });
    const result = await runWrite('import', () => {
      throw new Error('prepare must not run after a version change');
    });
    expect(result).toEqual({ kind: 'not-writer', reason: 'newer-version-opened' });
  });
});
