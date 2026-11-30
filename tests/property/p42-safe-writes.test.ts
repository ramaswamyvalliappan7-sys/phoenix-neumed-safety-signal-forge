// @vitest-environment node
// Task 18.3: property P42 "Writes are atomic, stale writes are refused, and no committed
// item is lost" (design 8.2, 8.3; ADS-15.14, ADS-17.12, ADS-19.15, ADS-20.1, ADS-20.7,
// ADS-20.8, ADS-20.9, ADS-20.11, ADS-20.12, ADS-20.14).
//
// Model-based test with fast-check commands. Two simulated Browser_Tabs (A and B) each have
// their own IndexedDB connection and their own createRunWrite over ONE shared fake-indexeddb
// database. A tab's role is read from one authority variable, so at most one tab reports
// 'writer' at a time. Commands: single writes of every WriteKind (including backup-restore
// written through runWrite directly), writer-role changes, interleavings of two operations
// with controlled ordering (same tab, or handover to the other tab and back), and
// abandoned operations (a tab that disappears during preparation).
//
// Failures injected, all test-side: quota (transaction abort and request refusal, by
// spying on fake-indexeddb), constraint (a real duplicate key of an existing item, or two
// items with one key), cancelled and failed preparation, an unexpected exception in
// preparation, a lost writer role, items for the reserved stores, and a refused marker
// transaction (T3), which leaves a marker 'started'.
//
// The reference model is independent of runWrite. It holds the revision, the exact
// expected key and canonical value of every committed item, the expected state of every
// operation marker, the expected commit notifications, and the authorised writer. After
// every command the model is compared with the actual IndexedDB contents.
//
// Limits: fake-indexeddb is an in-memory implementation. It does not test real device
// quota, durability, tab closing, power loss, or the exclusive Web Lock (task 18.1 tests
// the WriterCoordinator). Quota errors are simulated. The permitted-store mapping is
// reused from production COMMIT_STORE_SCOPES. The future restore service (task 21) is not
// tested; backup-restore here is only the runWrite atomicity contract.
//
// All values are invented synthetic fixtures. Nothing is written to the console.
//
// Replaying a failure: fast-check prints the seed and path of a failing run. Pass them as
// `fc.assert(property, { seed, path })` to reproduce the same command sequence.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import * as fc from 'fast-check';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { BUNDLED_SCREENING_CONFIG, configurationVersion } from '../../src/core/config/index.ts';
import type {
  PreparationFailureCause,
  PreparedWrite,
  ScreeningConfig,
  StoredCase,
  WriteKind,
  WriteResult,
} from '../../src/core/types.ts';
import {
  COMMIT_STORE_SCOPES,
  PreparationCancelled,
  PreparationFailed,
  createRunWrite,
  getMetaRecord,
  openPnssfDatabase,
  verifyScreeningConfigEnvelope,
  type PnssfDatabase,
  type RunWrite,
  type VerifiedScreeningConfig,
  type WriterRole,
} from '../../src/storage/index.ts';
import { copy } from '../../src/ui/copy.ts';
import { recId } from '../support/candidate.ts';
import { decId, decisionEntry } from '../support/decision.ts';
import {
  createFixedStepClock,
  createRecordingHasher,
  createSequentialIdGenerator,
} from '../support/fakes.ts';
import { storedCase } from '../support/stored-case.ts';
import {
  batchId,
  comId,
  finding,
  importBatch,
  importReport,
  reviewerComment,
  runId,
  screeningRun,
  sourceValue,
  storedPair,
  valId,
  validationRun,
} from '../support/storage.ts';

const NUM_RUNS = 100;
const TIMEOUT_MS = 300_000;
const AT = '2026-11-02T14:00:00.000Z';

type Tab = 'A' | 'B';
type Role = 'writer' | 'read-only';
const ALL_KINDS: readonly WriteKind[] = [
  'import',
  'import-report',
  'validation-run',
  'screening-run',
  'review-disposition',
  'reviewer-comment',
  'backup-restore',
];
// Every store that holds data, including the two reserved stores that no kind may write.
const DATA_STORES = [
  'batches',
  'cases',
  'importReports',
  'validationRuns',
  'findings',
  'reviewerComments',
  'screeningConfigs',
  'screeningRuns',
  'candidatePairs',
  'decisionEntries',
  'aiSuggestions',
  'humanDecisions',
] as const;
type DataStoreName = (typeof DATA_STORES)[number];
const CAUSES: readonly PreparationFailureCause[] = [
  'worker-error',
  'stall',
  'count-mismatch',
  'pair-limit',
  'unknown',
];

type Fail =
  | { type: 'none' }
  | { type: 'quota'; how: 'tx' | 'req' }
  | { type: 'constraint-existing'; pick: number }
  | { type: 'constraint-inop' }
  | { type: 'cancel' }
  | { type: 'prep-fail'; cause: PreparationFailureCause }
  | { type: 'prep-throw' }
  | { type: 'role-lost'; to: 'other' | 'nobody' }
  | { type: 'reserved'; store: 'aiSuggestions' | 'humanDecisions' };

interface OpSpec {
  kind: WriteKind;
  sizes: number[];
  fail: Fail;
  t3Fail: boolean;
}

// ---------------------------------------------------------------------------------------
// Test-side fault injection (no production hooks)
// ---------------------------------------------------------------------------------------
interface QuotaFault {
  how: 'tx' | 'req';
  fired: boolean;
}
const faults: { t3Fail: boolean; t3Hits: number; quota: QuotaFault | null } = {
  t3Fail: false,
  t3Hits: 0,
  quota: null,
};

function installFaults(): void {
  const originalTransaction = IDBDatabase.prototype.transaction;
  vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (
    this: IDBDatabase,
    ...args: Parameters<IDBDatabase['transaction']>
  ) {
    if (faults.t3Fail && args[1] === 'readwrite') {
      const [stores] = args;
      const names = typeof stores === 'string' ? [stores] : Array.from(stores);
      if (names.length === 1 && names[0] === 'operations') {
        faults.t3Hits += 1;
        throw new DOMException('Simulated marker failure.', 'QuotaExceededError');
      }
    }
    return originalTransaction.apply(this, args);
  });
  const originalAdd = IDBObjectStore.prototype.add;
  vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
    this: IDBObjectStore,
    ...args: Parameters<IDBObjectStore['add']>
  ) {
    const request = originalAdd.apply(this, args);
    const quota = faults.quota;
    // The first add on a data store happens inside T2 (T1 only adds to 'operations').
    if (quota !== null && !quota.fired && this.name !== 'operations') {
      quota.fired = true;
      if (quota.how === 'tx') {
        // Simulation: the abort a browser performs when storage is full.
        (this.transaction as unknown as { _abort(name: string): void })._abort(
          'QuotaExceededError',
        );
      } else {
        throw new DOMException('Simulated storage refusal.', 'QuotaExceededError');
      }
    }
    return request;
  });
}

// ---------------------------------------------------------------------------------------
// Synthetic fixtures
// ---------------------------------------------------------------------------------------
let baseCase: StoredCase | undefined;
function caseItem(n: number): StoredCase {
  baseCase ??= storedCase();
  return {
    ...baseCase,
    recordId: recId(n),
    caseReference: sourceValue(`DEMO-${n.toString().padStart(4, '0')}`),
  };
}
let verifiedConfig: VerifiedScreeningConfig | undefined;
async function buildVerifiedConfig(): Promise<VerifiedScreeningConfig> {
  const config = structuredClone(BUNDLED_SCREENING_CONFIG) as ScreeningConfig;
  const hasher = createRecordingHasher();
  const check = await verifyScreeningConfigEnvelope(
    { configurationVersion: await configurationVersion(config, hasher), config },
    hasher,
  );
  if (!check.ok) throw new Error('expected the bundled configuration to verify');
  return check.envelope;
}
function makeItem(store: DataStoreName, n: number): unknown {
  switch (store) {
    case 'batches':
      return importBatch(batchId(n), AT, { storedCaseCount: 1 });
    case 'cases':
      return caseItem(n);
    case 'importReports':
      return importReport(`rep_demo_${n}`, AT);
    case 'validationRuns':
      return validationRun(valId(n), AT, [recId(n)]);
    case 'findings':
      return finding(`fnd_demo_${n}`, recId(n), valId(n), 'BLANK-DOSE');
    case 'reviewerComments':
      return reviewerComment(comId(n), recId(n));
    case 'screeningRuns':
      return screeningRun(runId(n), AT, [recId(n), recId(n + 1)]);
    case 'candidatePairs':
      return storedPair(runId(n), n, n + 1);
    case 'decisionEntries':
      return decisionEntry({ decisionEntryId: decId(n) });
    default:
      throw new Error(`no item builder for ${store}`);
  }
}
function keyOf(store: DataStoreName, item: unknown): string {
  const o = item as Record<string, unknown>;
  const pick = (name: string): string => String(o[name]);
  switch (store) {
    case 'batches':
      return pick('batchId');
    case 'cases':
      return pick('recordId');
    case 'importReports':
      return pick('reportId');
    case 'validationRuns':
      return pick('validationRunId');
    case 'findings':
      return pick('findingId');
    case 'reviewerComments':
      return pick('commentId');
    case 'screeningConfigs':
      return pick('configurationVersion');
    case 'screeningRuns':
      return pick('screeningRunId');
    case 'candidatePairs':
      return `${pick('runId')}|${pick('pairKey')}`;
    case 'decisionEntries':
      return pick('decisionEntryId');
    default:
      return pick('id');
  }
}
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = sortKeys(v);
    }
    return out;
  }
  return value;
}
function canon(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

// ---------------------------------------------------------------------------------------
// Reference model and real harness
// ---------------------------------------------------------------------------------------
interface ExpectedMarker {
  kind: WriteKind;
  tab: Tab;
  status: 'started' | 'committed' | 'failed' | 'cancelled';
  cause?: string;
}
interface ExpectedItem {
  store: DataStoreName;
  key: string;
  canon: string;
  item: unknown;
}
class Model {
  revision = 0;
  writer: Tab | null = 'A';
  n = 1;
  configStored = false;
  stores = new Map<DataStoreName, Map<string, ExpectedItem>>(
    DATA_STORES.map((s) => [s, new Map<string, ExpectedItem>()]),
  );
  markers = new Map<string, ExpectedMarker>();
  commits: [number, WriteKind][] = [];
}
interface Real {
  dbs: Record<Tab, PnssfDatabase>;
  runWrite: Record<Tab, RunWrite>;
  roles: Record<Tab, Role>;
  notified: [number, WriteKind][];
}
const other = (tab: Tab): Tab => (tab === 'A' ? 'B' : 'A');

/** The single authority: sets which tab (if any) holds the writer role, in the real tabs and the model. */
function setWriter(m: Model, r: Real, writer: Tab | null): void {
  m.writer = writer;
  r.roles.A = writer === 'A' ? 'writer' : 'read-only';
  r.roles.B = writer === 'B' ? 'writer' : 'read-only';
}
function roleOf(r: Real, tab: Tab): WriterRole {
  return {
    role: () => r.roles[tab],
    readOnlyReason: () => (r.roles[tab] === 'writer' ? null : 'lock-held-elsewhere'),
  };
}
async function createReal(): Promise<Real> {
  const clock = createFixedStepClock('2026-11-02T14:05:09.123Z', 1000);
  const ids = createSequentialIdGenerator();
  const dbs = { A: await openPnssfDatabase(), B: await openPnssfDatabase() };
  const real: Real = {
    dbs,
    runWrite: {} as Record<Tab, RunWrite>,
    roles: { A: 'writer', B: 'read-only' },
    notified: [],
  };
  for (const tab of ['A', 'B'] as const) {
    real.runWrite[tab] = createRunWrite({
      db: dbs[tab],
      writer: roleOf(real, tab),
      clock,
      ids,
      tabSession: `tab_${tab}`,
      onCommitted: (revision, kind) => {
        real.notified.push([revision, kind]);
      },
    });
  }
  return real;
}
function closeReal(real: Real): void {
  real.dbs.A.close();
  real.dbs.B.close();
}

// ---------------------------------------------------------------------------------------
// Coverage counters (asserted after the property)
// ---------------------------------------------------------------------------------------
const coverage = new Map<string, number>();
function cover(label: string): void {
  coverage.set(label, (coverage.get(label) ?? 0) + 1);
}

// ---------------------------------------------------------------------------------------
// Plan building and operation execution
// ---------------------------------------------------------------------------------------
interface Built {
  plan: PreparedWrite<string>;
  expected: ExpectedItem[];
  effective: 'constraint-existing' | 'constraint-inop' | null;
}
function buildPlan(m: Model, kind: WriteKind, spec: OpSpec): Built {
  const scope = COMMIT_STORE_SCOPES[kind];
  const counts: number[] = scope.map((_, j) => spec.sizes[j % spec.sizes.length] ?? 0);
  scope.forEach((store, j) => {
    if (store === 'screeningConfigs') counts[j] = m.configStored ? 0 : Math.min(counts[j] ?? 0, 1);
  });
  if (counts.reduce((sum, c) => sum + c, 0) === 0) {
    const j = scope.findIndex((s) => s !== 'screeningConfigs');
    counts[j] = 1;
  }
  const adds: { store: DataStoreName; items: unknown[] }[] = [];
  const expected: ExpectedItem[] = [];
  scope.forEach((store, j) => {
    const items: unknown[] = [];
    for (let i = 0; i < (counts[j] ?? 0); i += 1) {
      const item: unknown = store === 'screeningConfigs' ? verifiedConfig : makeItem(store, m.n++);
      items.push(item);
      expected.push({ store, key: keyOf(store, item), canon: canon(item), item });
    }
    if (items.length > 0) adds.push({ store, items });
  });
  let effective: Built['effective'] = null;
  const fail = spec.fail;
  if (fail.type === 'constraint-existing') {
    const candidates = scope.filter((s) => (m.stores.get(s)?.size ?? 0) > 0);
    if (candidates.length > 0) {
      const store = candidates[fail.pick % candidates.length] as DataStoreName;
      const existing = [...(m.stores.get(store)?.values() ?? [])];
      const original = existing[fail.pick % existing.length] as ExpectedItem;
      // Same key, different value: the stored original must survive unchanged.
      // A configuration is keyed by its own content hash and only an object returned by
      // verifyScreeningConfigEnvelope is accepted, so its duplicate is the verified object itself.
      let duplicate: unknown = original.item;
      if (store !== 'screeningConfigs') {
        const tampered = structuredClone(original.item) as Record<string, unknown>;
        tampered.p42Tamper = 'overwrite attempt';
        duplicate = tampered;
      }
      adds.push({ store, items: [duplicate] });
      effective = 'constraint-existing';
    }
  }
  if (fail.type === 'constraint-inop' || (fail.type === 'constraint-existing' && !effective)) {
    const first = adds[0];
    if (first !== undefined) first.items.push(first.items[0]);
    effective = 'constraint-inop';
  }
  if (fail.type === 'reserved') {
    adds.push({ store: fail.store, items: [{ id: 'p42-x', subject: 'p42' }] });
  }
  return {
    plan: { kind, adds, result: 'saved' },
    expected: fail.type === 'reserved' ? [] : expected,
    effective,
  };
}

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
}
function deferred(): Deferred {
  let resolve = (): void => undefined;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

interface OpRun {
  spec: OpSpec;
  kind: WriteKind;
  tab: Tab;
  asWriter: boolean;
  expectedStart: number;
  opId?: string;
  startRevision?: number;
  built?: Built;
  entered: Promise<void>;
  pending: Promise<WriteResult<string>>;
}
function launch(m: Model, r: Real, tab: Tab, spec: OpSpec, gate?: Promise<void>): OpRun {
  const kind: WriteKind = spec.fail.type === 'reserved' ? 'backup-restore' : spec.kind;
  const enteredGate = deferred();
  const run: OpRun = {
    spec,
    kind,
    tab,
    asWriter: r.roles[tab] === 'writer',
    expectedStart: m.revision,
    entered: enteredGate.promise,
    pending: Promise.resolve({ kind: 'not-writer', reason: 'no-web-locks' } as const),
  };
  run.pending = r.runWrite[tab](kind, async (ctx) => {
    run.opId = ctx.operationId;
    run.startRevision = ctx.startRevision;
    enteredGate.resolve();
    if (gate !== undefined) await gate;
    const built = buildPlan(m, kind, spec);
    run.built = built;
    const fail = spec.fail;
    if (fail.type === 'cancel') throw new PreparationCancelled();
    if (fail.type === 'prep-fail') throw new PreparationFailed(fail.cause);
    if (fail.type === 'prep-throw') throw new Error('p42 simulated preparation fault');
    if (fail.type === 'role-lost') setWriter(m, r, fail.to === 'nobody' ? null : other(tab));
    return built.plan;
  });
  return run;
}

function arm(spec: OpSpec): void {
  faults.t3Fail = spec.t3Fail;
  faults.t3Hits = 0;
  faults.quota = spec.fail.type === 'quota' ? { how: spec.fail.how, fired: false } : null;
}
function disarm(): void {
  faults.t3Fail = false;
  faults.quota = null;
}

/** Records the marker that exists once the operation is in preparation (T1 has committed). */
function recordStarted(m: Model, run: OpRun): void {
  if (run.opId === undefined) throw new Error('operation id missing');
  m.markers.set(run.opId, { kind: run.kind, tab: run.tab, status: 'started' });
}

interface Expectation {
  result: Record<string, unknown>;
  status: 'committed' | 'failed' | 'cancelled';
  cause?: string;
  quota?: 'tx' | 'req';
  constraint?: string;
  stale?: boolean;
  lostRole?: boolean;
  prep?: string;
}
function expectationFor(m: Model, run: OpRun): Expectation {
  const fail = run.spec.fail;
  if (fail.type === 'cancel') {
    return { result: { kind: 'cancelled' }, status: 'cancelled', cause: 'cancelled' };
  }
  if (fail.type === 'prep-fail') {
    return {
      result: { kind: 'preparation-failed', failureCause: fail.cause },
      status: 'failed',
      cause: fail.cause,
      prep: `preparation-failed:${fail.cause}`,
    };
  }
  if (fail.type === 'prep-throw' || fail.type === 'reserved') {
    return {
      result: { kind: 'preparation-failed', failureCause: 'unknown' },
      status: 'failed',
      cause: 'unknown',
      prep: fail.type === 'reserved' ? 'reserved-refused' : 'prep-throw',
    };
  }
  if (m.writer !== run.tab) {
    return {
      result: { kind: 'not-writer', reason: 'lock-held-elsewhere' },
      status: 'failed',
      cause: 'unknown',
      lostRole: true,
    };
  }
  if (m.revision !== run.expectedStart) {
    return {
      result: {
        kind: 'stale',
        expectedRevision: run.expectedStart,
        foundRevision: m.revision,
        message: copy.writeStaleNotice,
      },
      status: 'failed',
      cause: 'stale',
      stale: true,
    };
  }
  if (fail.type === 'quota') {
    return {
      result: { kind: 'aborted', cause: 'quota', message: copy.writeQuotaNotice },
      status: 'failed',
      cause: 'quota',
      quota: fail.how,
    };
  }
  if (run.built?.effective != null) {
    return {
      result: { kind: 'aborted', cause: 'constraint', message: copy.writeConstraintNotice },
      status: 'failed',
      cause: 'constraint',
      constraint: run.built.effective,
    };
  }
  return { result: { kind: 'committed' }, status: 'committed' };
}

/** Compares the actual result with the model's expectation, then updates the model. */
function settle(m: Model, run: OpRun, result: WriteResult<string>, via: string): void {
  if (!run.asWriter) {
    expect(result).toEqual({ kind: 'not-writer', reason: 'lock-held-elsewhere' });
    cover('not-writer:before-T1');
    return;
  }
  expect(run.opId).toMatch(/^op_/);
  expect(run.startRevision).toBe(run.expectedStart);
  const fail = run.spec.fail;
  if (fail.type === 'role-lost') m.writer = fail.to === 'nobody' ? null : other(run.tab);
  const exp = expectationFor(m, run);
  const committed = exp.status === 'committed';
  const unrecorded = !committed && run.spec.t3Fail;
  expect(result).toMatchObject(exp.result);
  if (!committed) {
    expect((result as { failureRecorded?: boolean }).failureRecorded).toBe(!unrecorded);
  }
  const opId = run.opId as string;
  if (committed) {
    const revision = m.revision + 1;
    expect(result).toMatchObject({ revision, result: 'saved', notified: true });
    m.revision = revision;
    for (const item of run.built?.expected ?? []) {
      m.stores.get(item.store)?.set(item.key, item);
      if (item.store === 'screeningConfigs') m.configStored = true;
    }
    m.commits.push([revision, run.kind]);
    m.markers.set(opId, { kind: run.kind, tab: run.tab, status: 'committed' });
    cover(`committed:${run.kind}`);
    return;
  }
  if (unrecorded) {
    // The marker transaction was refused: the marker stays 'started' and nothing was stored.
    expect(faults.t3Hits).toBeGreaterThan(0);
    m.markers.set(opId, { kind: run.kind, tab: run.tab, status: 'started' });
    cover('started-marker:t3-refused');
  } else {
    m.markers.set(opId, {
      kind: run.kind,
      tab: run.tab,
      status: exp.status,
      ...(exp.cause === undefined ? {} : { cause: exp.cause }),
    });
  }
  if (exp.quota !== undefined) {
    expect(faults.quota?.fired).toBe(true);
    cover(`aborted:quota-${exp.quota}`);
  }
  if (exp.constraint !== undefined) cover(`aborted:${exp.constraint}`);
  if (exp.stale === true) cover(`stale:${via}`);
  if (exp.lostRole === true) cover('not-writer:after-preparation');
  if (exp.prep !== undefined) cover(exp.prep);
  if (fail.type === 'cancel') cover('cancelled');
  if (fail.type === 'role-lost') cover(`role-lost:${fail.to}`);
}

// ---------------------------------------------------------------------------------------
// Comparison of the model with the actual IndexedDB contents
// ---------------------------------------------------------------------------------------
interface RawDb {
  getAll(store: string): Promise<unknown[]>;
}
async function verify(m: Model, r: Real): Promise<void> {
  const db = r.dbs.A;
  // D: the revision equals the number of committed Write_Operations.
  expect((await getMetaRecord(db, 'storeRevision'))?.value).toBe(m.revision);
  expect(m.revision).toBe(m.commits.length);
  // B, C, E, F, I: stored data equals the model exactly (keys and immutable values).
  for (const store of DATA_STORES) {
    const rows = await (db as unknown as RawDb).getAll(store);
    const actual = rows.map((row) => `${keyOf(store, row)}\u0000${canon(row)}`).sort();
    const expected = [...(m.stores.get(store)?.values() ?? [])]
      .map((e) => `${e.key}\u0000${e.canon}`)
      .sort();
    expect(actual, `store ${store}`).toEqual(expected);
  }
  expect(m.stores.get('aiSuggestions')?.size).toBe(0);
  expect(m.stores.get('humanDecisions')?.size).toBe(0);
  // H: markers reflect the actual outcome of each operation.
  const markers = (await (db as unknown as RawDb).getAll('operations')) as {
    operationId: string;
    kind: string;
    status: string;
    tabSession: string;
    failureCause?: string;
    endedAt?: string;
  }[];
  const actualMarkers = markers
    .map((x) => [x.operationId, x.kind, x.status, x.tabSession, x.failureCause ?? null] as const)
    .sort((a, b) => a[0].localeCompare(b[0]));
  const expectedMarkers = [...m.markers.entries()]
    .map(([id, x]) => [id, x.kind, x.status, `tab_${x.tab}`, x.cause ?? null] as const)
    .sort((a, b) => a[0].localeCompare(b[0]));
  expect(actualMarkers).toEqual(expectedMarkers);
  for (const x of markers) expect(x.endedAt === undefined).toBe(x.status === 'started');
  // A: at most one tab holds the writer role, and it is the authorised writer.
  const writers = (['A', 'B'] as const).filter((t) => r.roles[t] === 'writer');
  expect(writers.length).toBeLessThanOrEqual(1);
  expect(writers[0] ?? null).toBe(m.writer);
  // Notifications were sent once per commit, after the commit.
  expect(r.notified).toEqual(m.commits);
}

// ---------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------
type Cmd = fc.AsyncCommand<Model, Real, false>;

function describeSpec(s: OpSpec): string {
  return `${s.kind}[${s.sizes.join('')}]/${s.fail.type}${s.t3Fail ? '+t3' : ''}`;
}

class WriteCmd implements Cmd {
  constructor(
    readonly tab: Tab,
    readonly spec: OpSpec,
  ) {}
  check(): boolean {
    return true;
  }
  async run(m: Model, r: Real): Promise<void> {
    arm(this.spec);
    try {
      const run = launch(m, r, this.tab, this.spec);
      const result = await run.pending;
      settle(m, run, result, 'single');
    } finally {
      disarm();
    }
    await verify(m, r);
  }
  toString(): string {
    return `write(${this.tab}, ${describeSpec(this.spec)})`;
  }
}

class RoleChangeCmd implements Cmd {
  constructor(readonly to: Tab | null) {}
  check(): boolean {
    return true;
  }
  async run(m: Model, r: Real): Promise<void> {
    setWriter(m, r, this.to);
    cover('role-change');
    await verify(m, r);
  }
  toString(): string {
    return `roleChange(${this.to ?? 'nobody'})`;
  }
}

class AbandonCmd implements Cmd {
  constructor(readonly spec: OpSpec) {}
  check(): boolean {
    return true;
  }
  async run(m: Model, r: Real): Promise<void> {
    const tab = m.writer ?? 'A';
    // The preparation never finishes: the tab went away while the operation was started.
    const run = launch(m, r, tab, this.spec, new Promise<void>(() => undefined));
    if (run.asWriter) {
      await run.entered;
      recordStarted(m, run);
      cover('started-marker:abandoned');
    } else {
      settle(m, run, await run.pending, 'single');
    }
    await verify(m, r);
  }
  toString(): string {
    return `abandon(${describeSpec(this.spec)})`;
  }
}

type Mid = 'same-tab' | 'handover-back' | 'handover-keep';
class InterleaveCmd implements Cmd {
  constructor(
    readonly first: OpSpec,
    readonly mid: Mid,
    readonly second: OpSpec,
  ) {}
  check(m: Readonly<Model>): boolean {
    return m.writer !== null;
  }
  async run(m: Model, r: Real): Promise<void> {
    const x = m.writer as Tab;
    const gate = deferred();
    // Operation X starts (T1 committed, marker 'started') and waits in preparation.
    const runX = launch(m, r, x, this.first, gate.promise);
    expect(runX.asWriter).toBe(true);
    await runX.entered;
    recordStarted(m, runX);
    await verify(m, r);
    // A competing operation Y runs to completion while X waits.
    const y = this.mid === 'same-tab' ? x : other(x);
    if (this.mid !== 'same-tab') setWriter(m, r, y);
    cover(`interleave:${this.mid}`);
    arm(this.second);
    try {
      const runY = launch(m, r, y, this.second);
      settle(m, runY, await runY.pending, this.mid === 'same-tab' ? 'same-tab' : 'cross-tab');
    } finally {
      disarm();
    }
    if (this.mid === 'handover-back') setWriter(m, r, x);
    await verify(m, r);
    // X resumes. Its outcome is decided by what happened in between.
    arm(this.first);
    try {
      gate.resolve();
      settle(m, runX, await runX.pending, this.mid === 'same-tab' ? 'same-tab' : 'cross-tab');
    } finally {
      disarm();
    }
    await verify(m, r);
  }
  toString(): string {
    return `interleave(${describeSpec(this.first)} | ${this.mid} | ${describeSpec(this.second)})`;
  }
}

// ---------------------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------------------
const failArb: fc.Arbitrary<Fail> = fc.oneof(
  { weight: 20, arbitrary: fc.constant<Fail>({ type: 'none' }) },
  { weight: 4, arbitrary: fc.constant<Fail>({ type: 'quota', how: 'tx' }) },
  { weight: 4, arbitrary: fc.constant<Fail>({ type: 'quota', how: 'req' }) },
  {
    weight: 6,
    arbitrary: fc.nat(1000).map((pick): Fail => ({ type: 'constraint-existing', pick })),
  },
  { weight: 3, arbitrary: fc.constant<Fail>({ type: 'constraint-inop' }) },
  { weight: 3, arbitrary: fc.constant<Fail>({ type: 'cancel' }) },
  {
    weight: 3,
    arbitrary: fc.constantFrom(...CAUSES).map((cause): Fail => ({ type: 'prep-fail', cause })),
  },
  { weight: 2, arbitrary: fc.constant<Fail>({ type: 'prep-throw' }) },
  {
    weight: 3,
    arbitrary: fc
      .constantFrom<'other' | 'nobody'>('other', 'nobody')
      .map((to): Fail => ({ type: 'role-lost', to })),
  },
  {
    weight: 2,
    arbitrary: fc
      .constantFrom<'aiSuggestions' | 'humanDecisions'>('aiSuggestions', 'humanDecisions')
      .map((store): Fail => ({ type: 'reserved', store })),
  },
);
const specArb: fc.Arbitrary<OpSpec> = fc.record({
  kind: fc.constantFrom(...ALL_KINDS),
  sizes: fc.array(fc.integer({ min: 0, max: 2 }), { minLength: 10, maxLength: 10 }),
  fail: failArb,
  t3Fail: fc.oneof(
    { weight: 6, arbitrary: fc.constant(false) },
    { weight: 1, arbitrary: fc.constant(true) },
  ),
});
const tabArb = fc.constantFrom<Tab>('A', 'B');
const commandArb: fc.Arbitrary<Cmd> = fc.oneof(
  {
    weight: 8,
    arbitrary: fc.tuple(tabArb, specArb).map(([tab, spec]): Cmd => new WriteCmd(tab, spec)),
  },
  {
    weight: 5,
    arbitrary: fc
      .tuple(specArb, fc.constantFrom<Mid>('same-tab', 'handover-back', 'handover-keep'), specArb)
      .map(([first, mid, second]): Cmd => new InterleaveCmd(first, mid, second)),
  },
  {
    weight: 2,
    arbitrary: fc
      .constantFrom<Tab | null>('A', 'B', null)
      .map((to): Cmd => new RoleChangeCmd(to)),
  },
  { weight: 1, arbitrary: specArb.map((spec): Cmd => new AbandonCmd(spec)) },
);
const commandsArb = fc.commands([commandArb], { maxCommands: 20 });

// ---------------------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------------------
async function withReal(body: (m: Model, r: Real) => Promise<void>): Promise<void> {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const real = await createReal();
  try {
    await body(new Model(), real);
  } finally {
    closeReal(real);
    vi.unstubAllGlobals();
  }
}

describe('P42: writes are atomic, stale writes are refused, and no committed item is lost', () => {
  beforeAll(async () => {
    verifiedConfig = await buildVerifiedConfig();
  });
  afterEach(() => {
    disarm();
    vi.restoreAllMocks();
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it(
    `holds over ${NUM_RUNS} model runs with two tabs, interleavings, and injected failures`,
    async () => {
      installFaults();
      const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) =>
        vi.spyOn(console, name),
      );
      let runs = 0;
      await fc.assert(
        fc.asyncProperty(commandsArb, async (cmds) => {
          runs += 1;
          await withReal((m, r) => fc.asyncModelRun(() => ({ model: m, real: r }), cmds));
        }),
        { numRuns: NUM_RUNS },
      );
      expect(runs).toBeGreaterThanOrEqual(NUM_RUNS);
      // J: nothing was written to the console.
      for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
      // Every failure class was really exercised, not just generated.
      const required = [
        ...ALL_KINDS.map((k) => `committed:${k}`),
        'stale:same-tab',
        'stale:cross-tab',
        'aborted:quota-tx',
        'aborted:quota-req',
        'aborted:constraint-existing',
        'aborted:constraint-inop',
        'cancelled',
        ...CAUSES.map((c) => `preparation-failed:${c}`),
        'prep-throw',
        'reserved-refused',
        'not-writer:before-T1',
        'not-writer:after-preparation',
        'started-marker:t3-refused',
        'started-marker:abandoned',
        'role-change',
        'role-lost:other',
        'role-lost:nobody',
        'interleave:same-tab',
        'interleave:handover-back',
        'interleave:handover-keep',
      ];
      const missing = required.filter((label) => (coverage.get(label) ?? 0) === 0);
      expect(missing).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it('generates the same command sequence again from the same seed', () => {
    const show = (seed: number): string[] =>
      fc.sample(commandsArb, { seed, numRuns: 5 }).map((c) => Array.from(c, String).join(';'));
    expect(show(4242)).toEqual(show(4242));
    expect(show(4242)).not.toEqual(show(4243));
  });

  describe('the comparison detects tampering with the stored data', () => {
    const committing: OpSpec = {
      kind: 'review-disposition',
      sizes: [2, 2, 2, 2, 2, 2, 2, 2, 2, 2],
      fail: { type: 'none' },
      t3Fail: false,
    };
    async function committedState(m: Model, r: Real): Promise<void> {
      const run = launch(m, r, 'A', committing);
      settle(m, run, await run.pending, 'single');
      await verify(m, r);
    }
    it.each([
      ['a committed item is deleted', (r: Real) => r.dbs.A.delete('decisionEntries', decId(1))],
      [
        'a committed item is changed',
        async (r: Real) => {
          const original = await r.dbs.A.get('decisionEntries', decId(1));
          await r.dbs.A.put('decisionEntries', { ...original!, rationale: 'changed' });
        },
      ],
      [
        'the revision is changed',
        (r: Real) => r.dbs.A.put('meta', { key: 'storeRevision', value: 7 }),
      ],
      [
        'a marker is removed',
        async (r: Real) => {
          const [first] = await r.dbs.A.getAllKeys('operations');
          await r.dbs.A.delete('operations', first!);
        },
      ],
      [
        'a reserved store receives an item',
        (r: Real) => r.dbs.A.put('aiSuggestions', { id: 'x', subject: 'y' }),
      ],
    ] as [string, (r: Real) => Promise<unknown>][])('%s', async (_name, tamper) => {
      await withReal(async (m, r) => {
        await committedState(m, r);
        await tamper(r);
        await expect(verify(m, r)).rejects.toThrow();
      });
    });
  });
});