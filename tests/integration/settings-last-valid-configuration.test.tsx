// Integration test (task 13.4; design 6; ADS-6.6, ADS-6.7): an invalid configuration leaves
// the last valid stored Configuration_Version in use. Real SettingsReader, real Settings page,
// and the accepted ScreeningService over fake-indexeddb. Expected versions are computed here
// with Node's SHA-256 over the canonical JSON, not with the code under test. Stored
// configurations are written by the test harness only; the page never writes.
import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import { render, screen, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { createWriterCoordinator } from '../../src/coordination/index.ts';
import screeningJson from '../../src/config/screening-config.json';
import { canonicalJson } from '../../src/core/canonical-json.ts';
import { createSettingsReader } from '../../src/services/settings-reader.ts';
import type { PnssfDatabase } from '../../src/storage/index.ts';
import { App } from '../../src/ui/App.tsx';
import { copy } from '../../src/ui/copy.ts';
import { createRecordingHasher } from '../support/fakes.ts';
import { dumpStores, storeRevision } from '../support/import.ts';
import { createManualLockManager } from '../support/lock-manager.ts';
import { screeningHarness } from '../support/screening.ts';
import { commit, runId, screeningRun, withFreshIndexedDb } from '../support/storage.ts';

const fresh = withFreshIndexedDb();

function versionOf(config: unknown): `cfg_${string}` {
  return `cfg_${createHash('sha256').update(canonicalJson(config), 'utf8').digest('hex').slice(0, 16)}`;
}
function clone(): Record<string, unknown> & { signals: Record<string, Record<string, unknown>> } {
  return structuredClone(screeningJson) as never;
}
const VALID_A: unknown = screeningJson;
const VERSION_A = versionOf(VALID_A);
const VALID_B = Object.assign(clone(), { reportingThreshold: 45 });
const VERSION_B = versionOf(VALID_B);
// Invalid: a negative weight (V2, V3) and a Reporting_Threshold of zero (V7).
const INVALID = (() => {
  const bad = clone();
  bad.signals.sex!.weight = -1;
  bad.reportingThreshold = 0;
  return bad;
})();
const MISSING_VERSION = 'cfg_ffffffffffffffff' as const;
const INVALID_RECORD_VERSION = 'cfg_eeeeeeeeeeeeeeee' as const;
const MISMATCHED_VERSION = 'cfg_dddddddddddddddd' as const;
const T1 = '2026-11-02T10:00:00.000Z';
const T2 = '2026-11-03T10:00:00.000Z';
const T3 = '2026-11-04T10:00:00.000Z';

afterEach(() => {
  window.location.hash = '';
});

async function seedConfig(db: PnssfDatabase, version: `cfg_${string}`, config: unknown) {
  await commit(db, ['screeningConfigs'], async (tx) => {
    await tx
      .objectStore('screeningConfigs')
      .add({ configurationVersion: version, config } as never);
  });
}
async function seedRun(db: PnssfDatabase, n: number, finishedAt: string, version: `cfg_${string}`) {
  await commit(db, ['screeningRuns'], async (tx) => {
    await tx.objectStore('screeningRuns').add({
      ...screeningRun(runId(n), finishedAt, []),
      configurationVersion: version,
    });
  });
}
function reader(config: unknown = INVALID) {
  return createSettingsReader({
    openDatabase: () => fresh.open(),
    hasher: createRecordingHasher(),
    screeningConfig: config,
  });
}
function renderSettings(config: unknown = INVALID) {
  window.location.hash = '#/settings';
  return render(
    <HashRouter>
      <App
        writer={createWriterCoordinator({ locks: createManualLockManager() })}
        settingsReader={reader(config)}
      />
    </HashRouter>,
  );
}
function main(): HTMLElement {
  return screen.getByRole('main');
}
function rows(tableElement: HTMLElement): string[][] {
  return [...tableElement.querySelectorAll('tbody tr')].map((row) =>
    [...row.querySelectorAll('th, td')].map((cell) => cell.textContent ?? ''),
  );
}
async function table(caption: string): Promise<HTMLElement> {
  return within(main()).findByRole('table', { name: caption });
}
function problemTexts(): string[] {
  return within(main())
    .getAllByRole('alert')
    .flatMap((box) => [...box.querySelectorAll('li')].map((li) => li.textContent ?? ''));
}

describe('invalid configuration keeps the last valid stored version (ADS-6.6, ADS-6.7)', () => {
  it('uses the stored version, lists every problem, and leaves the store untouched', async () => {
    const db = await fresh.open();
    await seedConfig(db, VERSION_A, VALID_A);
    await seedRun(db, 1, T1, VERSION_A);
    const before = JSON.stringify(await dumpStores(db));
    const revision = await storeRevision(db);

    renderSettings();
    const identity = rows(await table(copy.settingsIdentityCaption));
    expect(identity).toContainEqual([copy.settingsRowVersionInUse, VERSION_A]);
    expect(identity).toContainEqual([copy.settingsRowLastStored, VERSION_A]);
    expect(identity).toContainEqual([copy.settingsRowBundledStatus, copy.settingsBundledInvalid]);
    expect(identity).toContainEqual([copy.settingsRowBundledVersion, 'None']);
    expect(identity).toContainEqual([copy.settingsRowSource, copy.settingsSourceStored]);
    expect(main().textContent).toContain(
      `Screening continues with the last valid stored configuration, ${VERSION_A}.`,
    );
    expect(main().textContent).not.toContain(copy.settingsStatusUnavailable);

    // Every problem is shown, and it is a text list.
    const problems = problemTexts();
    expect(problems.some((p) => p.startsWith('V2:') && p.includes('signals.sex.weight'))).toBe(
      true,
    );
    expect(problems.some((p) => p.startsWith('V3:'))).toBe(true);
    expect(problems.some((p) => p.startsWith('V7:'))).toBe(true);
    expect(problems).toHaveLength(3);

    // The values shown are those of the stored version, never the invalid values.
    const weights = rows(await table(copy.settingsWeightsCaption));
    expect(weights).toContainEqual(['Patient sex', 'signals.sex.weight', '10', 'points']);
    const thresholds = rows(await table(copy.settingsThresholdsCaption));
    expect(thresholds).toContainEqual(['reportingThreshold', '40', 'points', expect.any(String)]);
    expect(main().textContent).toContain(`last valid stored configuration ${VERSION_A}`);

    // Nothing was written, repaired, or substituted.
    expect(JSON.stringify(await dumpStores(db))).toBe(before);
    expect(await storeRevision(db)).toBe(revision);
    expect((await db.getAllKeys('screeningConfigs')).sort()).toEqual([VERSION_A]);
  });

  it('skips a newer run whose stored configuration is missing, invalid, or does not match its version', async () => {
    const db = await fresh.open();
    await seedConfig(db, VERSION_A, VALID_A);
    await seedRun(db, 1, T1, VERSION_A);
    // Newer runs: one with no stored configuration (two runs share it), one with a stored
    // configuration that fails validateConfig, and one whose content does not match its key.
    await seedRun(db, 2, T2, MISSING_VERSION);
    await seedRun(db, 3, T2, MISSING_VERSION);
    await seedConfig(db, INVALID_RECORD_VERSION, INVALID);
    await seedRun(db, 4, T3, INVALID_RECORD_VERSION);
    await seedConfig(db, MISMATCHED_VERSION, VALID_B);
    await seedRun(db, 5, '2026-11-04T11:00:00.000Z', MISMATCHED_VERSION);
    const before = JSON.stringify(await dumpStores(db));

    renderSettings();
    const identity = rows(await table(copy.settingsIdentityCaption));
    expect(identity).toContainEqual([copy.settingsRowVersionInUse, VERSION_A]);
    expect(main().textContent).toContain('3 distinct Configuration_Version(s)');
    expect(JSON.stringify(await dumpStores(db))).toBe(before);
  });

  it('prefers the most recent valid stored configuration over an earlier one', async () => {
    const db = await fresh.open();
    await seedConfig(db, VERSION_A, VALID_A);
    await seedConfig(db, VERSION_B, VALID_B);
    await seedRun(db, 1, T1, VERSION_A);
    await seedRun(db, 2, T2, VERSION_B);

    renderSettings();
    const identity = rows(await table(copy.settingsIdentityCaption));
    expect(identity).toContainEqual([copy.settingsRowVersionInUse, VERSION_B]);
    const thresholds = rows(await table(copy.settingsThresholdsCaption));
    expect(thresholds).toContainEqual(['reportingThreshold', '45', 'points', expect.any(String)]);
  });

  it('states that screening is unavailable when no stored configuration is valid', async () => {
    const db = await fresh.open();
    await seedConfig(db, INVALID_RECORD_VERSION, INVALID);
    await seedRun(db, 1, T1, INVALID_RECORD_VERSION);

    renderSettings();
    expect(await within(main()).findByText(copy.settingsStatusUnavailable)).toBeInTheDocument();
    const identity = rows(await table(copy.settingsIdentityCaption));
    expect(identity).toContainEqual([copy.settingsRowVersionInUse, 'None']);
    expect(identity).toContainEqual([copy.settingsRowLastStored, 'None stored']);
    expect(within(main()).queryByRole('table', { name: copy.settingsWeightsCaption })).toBeNull();
    // The invalid stored record is neither shown as in use nor repaired.
    expect(await db.get('screeningConfigs', INVALID_RECORD_VERSION)).toBeDefined();
  });

  it('states that the version in use cannot be confirmed when the store cannot be read', async () => {
    window.location.hash = '#/settings';
    render(
      <HashRouter>
        <App
          writer={createWriterCoordinator({ locks: createManualLockManager() })}
          settingsReader={createSettingsReader({
            openDatabase: () => Promise.reject(new Error('unreadable')),
            hasher: createRecordingHasher(),
            screeningConfig: INVALID,
          })}
        />
      </HashRouter>,
    );
    expect(
      await within(main()).findByText(copy.settingsStatusUnavailableUnreadable),
    ).toBeInTheDocument();
  });

  it('shows the new bundled version when a valid bundled file differs from the stored one', async () => {
    const db = await fresh.open();
    await seedConfig(db, VERSION_A, VALID_A);
    await seedRun(db, 1, T1, VERSION_A);

    renderSettings(VALID_B);
    const identity = rows(await table(copy.settingsIdentityCaption));
    expect(identity).toContainEqual([copy.settingsRowVersionInUse, VERSION_B]);
    expect(identity).toContainEqual([copy.settingsRowBundledVersion, VERSION_B]);
    expect(identity).toContainEqual([copy.settingsRowLastStored, VERSION_A]);
    expect(identity).toContainEqual([copy.settingsRowSource, copy.settingsSourceBundled]);
  });

  it('reports the same problems as the accepted ScreeningService, which refuses and stores nothing', async () => {
    const db = await fresh.open();
    await seedConfig(db, VERSION_A, VALID_A);
    await seedRun(db, 1, T1, VERSION_A);
    const before = JSON.stringify(await dumpStores(db));

    const harness = screeningHarness(db, { service: { config: INVALID as never } });
    const outcome = await harness.service.startFullScreeningRun();
    expect(outcome.kind).toBe('refused');
    if (outcome.kind !== 'refused' || outcome.reason !== 'invalid-configuration') {
      throw new Error('expected an invalid-configuration refusal');
    }
    expect(JSON.stringify(await dumpStores(db))).toBe(before);

    renderSettings();
    await table(copy.settingsIdentityCaption);
    expect(problemTexts()).toEqual(outcome.problems);
  });
});
