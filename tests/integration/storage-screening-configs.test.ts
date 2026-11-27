// @vitest-environment node
// Task 8.1, decision Q7: stored Screening_Configuration envelopes in the `screeningConfigs`
// store. Uses only the bundled demonstration configuration (unvalidated defaults) and
// label-only variants of it. Hashing uses real SHA-256 through the recording test Hasher.
import { describe, expect, it, vi } from 'vitest';
import {
  BUNDLED_SCREENING_CONFIG,
  configurationVersion,
  validateConfig,
} from '../../src/core/config/index.ts';
import type { ScreeningConfig, StoredScreeningConfig } from '../../src/core/types.ts';
import {
  addScreeningConfig,
  getScreeningConfig,
  listScreeningConfigs,
  verifyScreeningConfigEnvelope,
  type PnssfDatabase,
  type VerifiedScreeningConfig,
} from '../../src/storage/index.ts';
import { createRecordingHasher } from '../support/fakes.ts';
import { deepFreeze } from '../support/stored-case.ts';
import { commit, countAll, openWrite, withFreshIndexedDb } from '../support/storage.ts';

const fresh = withFreshIndexedDb();

function bundled(): ScreeningConfig {
  return structuredClone(BUNDLED_SCREENING_CONFIG) as ScreeningConfig;
}
function variant(label: string): ScreeningConfig {
  return { ...bundled(), label };
}
async function envelopeFor(config: ScreeningConfig): Promise<StoredScreeningConfig> {
  return {
    configurationVersion: await configurationVersion(config, createRecordingHasher()),
    config,
  };
}
async function verifiedFor(config: ScreeningConfig): Promise<VerifiedScreeningConfig> {
  const check = await verifyScreeningConfigEnvelope(
    await envelopeFor(config),
    createRecordingHasher(),
  );
  if (!check.ok) throw new Error(`expected a valid envelope: ${check.problems.join(' ')}`);
  return check.envelope;
}
async function store(db: PnssfDatabase, envelope: VerifiedScreeningConfig): Promise<void> {
  await commit(db, ['screeningConfigs'], (tx) => addScreeningConfig(tx, envelope));
}

describe('verifyScreeningConfigEnvelope (before any write transaction)', () => {
  it('accepts the bundled configuration with its computed Configuration_Version', async () => {
    const input = await envelopeFor(bundled());
    const check = await verifyScreeningConfigEnvelope(input, createRecordingHasher());
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(check.envelope).toEqual(input);
    expect(Object.keys(check.envelope).sort()).toEqual(['config', 'configurationVersion']);
    expect(check.envelope.config).not.toHaveProperty('configurationVersion');
    expect(Object.isFrozen(check.envelope)).toBe(true);
    expect(Object.isFrozen(check.envelope.config)).toBe(true);
  });

  it('never changes its input', async () => {
    const input = deepFreeze(await envelopeFor(bundled()));
    const copy = structuredClone(input);
    await verifyScreeningConfigEnvelope(input, createRecordingHasher());
    expect(input).toEqual(copy);
  });

  it('refuses a Configuration_Version that does not match the configuration', async () => {
    const other = await envelopeFor(variant('Synthetic test variant B (unvalidated)'));
    const mismatched = { configurationVersion: other.configurationVersion, config: bundled() };
    const check = await verifyScreeningConfigEnvelope(mismatched, createRecordingHasher());
    expect(check.ok).toBe(false);
    if (check.ok) return;
    expect(check.problems).toHaveLength(1);
    expect(check.problems[0]).toContain(
      `The Configuration_Version ${other.configurationVersion} does not match`,
    );
    const wellFormed = await verifyScreeningConfigEnvelope(
      { configurationVersion: 'cfg_0000000000000000', config: bundled() },
      createRecordingHasher(),
    );
    expect(wellFormed.ok).toBe(false);
  });

  it('refuses an invalid nested configuration with the strict validator problems', async () => {
    const invalid = bundled();
    invalid.signals.caseReference.weight += 1; // weights no longer add up to 100 (rule V3)
    const expected = validateConfig(invalid);
    expect(expected.ok).toBe(false);
    const check = await verifyScreeningConfigEnvelope(
      { configurationVersion: 'cfg_0123456789abcdef', config: invalid },
      createRecordingHasher(),
    );
    expect(check).toEqual({ ok: false, problems: expected.ok ? [] : expected.problems });
    const unknownKey = { ...bundled(), configurationVersion: 'cfg_0123456789abcdef' };
    const inside = await verifyScreeningConfigEnvelope(
      { configurationVersion: 'cfg_0123456789abcdef', config: unknownKey },
      createRecordingHasher(),
    );
    expect(inside.ok).toBe(false);
  });

  it.each<[string, unknown]>([
    ['not an object', 'cfg_0123456789abcdef'],
    ['null', null],
    ['an array', []],
    ['a missing configuration', { configurationVersion: 'cfg_0123456789abcdef' }],
    ['a missing version', { config: bundled() }],
    [
      'an extra field',
      { configurationVersion: 'cfg_0123456789abcdef', config: bundled(), approved: true },
    ],
    ['a malformed version', { configurationVersion: 'cfg_XYZ', config: bundled() }],
  ])('refuses %s', async (_n, input) => {
    expect((await verifyScreeningConfigEnvelope(input, createRecordingHasher())).ok).toBe(false);
  });
});

describe('screeningConfigs repository', () => {
  it('stores a verified envelope and reads back the identical nested settings by version', async () => {
    const db = await fresh.open();
    const input = bundled();
    const envelope = await verifiedFor(input);
    await store(db, envelope);
    const read = await getScreeningConfig(db, envelope.configurationVersion);
    expect(read).toEqual({ configurationVersion: envelope.configurationVersion, config: input });
    expect(read?.config).toEqual(BUNDLED_SCREENING_CONFIG);
    expect(read?.config.reportingThreshold).toBe(input.reportingThreshold);
    expect(read?.config.signals).toEqual(input.signals);
    expect(read?.config.bands).toEqual(input.bands);
  });

  it('the stored configuration is still strictly valid and hashes to its stored version', async () => {
    const db = await fresh.open();
    const envelope = await verifiedFor(bundled());
    await store(db, envelope);
    const read = await getScreeningConfig(db, envelope.configurationVersion);
    if (read === undefined) throw new Error('configuration missing');
    const check = validateConfig(read.config);
    expect(check.ok).toBe(true);
    expect(await configurationVersion(read.config, createRecordingHasher())).toBe(
      read.configurationVersion,
    );
  });

  it('lists several versions, each preserved independently', async () => {
    const db = await fresh.open();
    const a = await verifiedFor(bundled());
    const b = await verifiedFor(variant('Synthetic test variant B (unvalidated)'));
    expect(b.configurationVersion).not.toBe(a.configurationVersion);
    await store(db, a);
    await store(db, b);
    const listed = await listScreeningConfigs(db);
    const expected = [a, b]
      .map((e) => ({ configurationVersion: e.configurationVersion, config: e.config }))
      .sort((x, y) => (x.configurationVersion < y.configurationVersion ? -1 : 1));
    expect(listed).toEqual(expected);
    expect((await getScreeningConfig(db, a.configurationVersion))?.config.label).toBe(
      bundled().label,
    );
    expect((await getScreeningConfig(db, b.configurationVersion))?.config.label).toBe(
      'Synthetic test variant B (unvalidated)',
    );
  });

  it('refuses a duplicate Configuration_Version without replacing the stored record', async () => {
    const db = await fresh.open();
    const first = await verifiedFor(bundled());
    await store(db, first);
    const before = await getScreeningConfig(db, first.configurationVersion);
    const again = await verifiedFor(bundled());
    const { tx, outcome } = openWrite(db, ['screeningConfigs']);
    await expect(addScreeningConfig(tx, again)).rejects.toMatchObject({ name: 'ConstraintError' });
    expect(await outcome).toBe('aborted');
    expect(await getScreeningConfig(db, first.configurationVersion)).toEqual(before);
    expect((await countAll(db)).screeningConfigs).toBe(1);
  });

  it('refuses an envelope that was not verified, even if its fields are correct', async () => {
    const db = await fresh.open();
    const plain = (await envelopeFor(bundled())) as VerifiedScreeningConfig;
    const { tx, outcome } = openWrite(db, ['screeningConfigs']);
    await expect(addScreeningConfig(tx, plain)).rejects.toThrow(
      'Only a configuration checked by verifyScreeningConfigEnvelope can be stored. Nothing was stored.',
    );
    await outcome;
    expect((await countAll(db)).screeningConfigs).toBe(0);
  });

  it('a verified envelope cannot be changed between verification and storage', async () => {
    const envelope = await verifiedFor(bundled());
    expect(() => {
      (envelope as unknown as { configurationVersion: string }).configurationVersion =
        'cfg_0000000000000000';
    }).toThrow(TypeError);
    expect(() => {
      (envelope.config as { reportingThreshold: number }).reportingThreshold = 1;
    }).toThrow(TypeError);
  });

  it('does not change the original configuration and does no hashing while adding', async () => {
    const db = await fresh.open();
    const input = deepFreeze(bundled());
    const snapshot = structuredClone(input);
    const hasher = createRecordingHasher();
    const check = await verifyScreeningConfigEnvelope(
      {
        configurationVersion: await configurationVersion(input, createRecordingHasher()),
        config: input,
      },
      hasher,
    );
    if (!check.ok) throw new Error('expected a valid envelope');
    const hashesBefore = hasher.inputs.length;
    await store(db, check.envelope);
    expect(hasher.inputs.length).toBe(hashesBefore);
    expect(input).toEqual(snapshot);
  });

  it.each<
    [
      string,
      (db: PnssfDatabase, v: StoredScreeningConfig['configurationVersion']) => Promise<unknown>,
    ]
  >([
    ['getScreeningConfig', (db, v) => getScreeningConfig(db, v)],
    ['listScreeningConfigs', (db) => listScreeningConfigs(db)],
  ])('%s opens one read-only transaction on screeningConfigs only', async (_n, read) => {
    const db = await fresh.open();
    const envelope = await verifiedFor(bundled());
    await store(db, envelope);
    const spy = vi.spyOn(IDBDatabase.prototype, 'transaction');
    await read(db, envelope.configurationVersion);
    expect(spy.mock.calls.map((call) => [call[0]].flat().map(String))).toEqual([
      ['screeningConfigs'],
    ]);
    expect(spy.mock.calls.map((call) => call[1] ?? 'readonly')).toEqual(['readonly']);
  });

  it('storing a configuration changes no other store', async () => {
    const db = await fresh.open();
    const before = await countAll(db);
    await store(db, await verifiedFor(bundled()));
    const after = await countAll(db);
    expect(after).toEqual({ ...before, screeningConfigs: 1 });
  });
});
