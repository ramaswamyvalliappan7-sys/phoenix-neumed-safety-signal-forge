// Task 21.1: the Backup_File privacy and identifier gate (design 2 and 9.1; ADS-18.6, ADS-18.7).
// Pure tests over small valid sections. Every planted value is invented. No test prints a value.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  BACKUP_COLLECTIONS,
  BACKUP_IDENTIFIER_VALIDATORS,
  TRUSTED_FIELD_NAMES,
  screenBackupSections,
  type BackupGateFailure,
  type BackupSections,
} from '../../../src/core/backup/index.ts';
import { screenValue } from '../../../src/core/privacy/screen.ts';
import type { ItemType } from '../../../src/core/types.ts';
import {
  BAT1,
  CFG1,
  COM1,
  DEC1,
  FND1,
  PAIR1,
  REC1,
  REC2,
  REP1,
  RUN1,
  SEV1,
  VAL1,
  mutableSections,
  validSections,
} from '../../support/backup-sections.ts';

const STRONG = 'someone@example.org';
const WEAK = 'Seen by Reviewer Alpha';
const ID_LIKE_WITH_DIGITS = 'rec_00000000-0000-4000-8000-000000000001';

type Sections = ReturnType<typeof mutableSections>;
type Item = Record<string, unknown>;

function itemOf(s: Sections, collectionPath: string): Item {
  const [section, list] = collectionPath.split('.') as [string, string];
  const item = s[section]?.[list]?.[0];
  if (item === undefined) throw new Error(`no item in ${collectionPath}`);
  return item;
}

function setPath(target: Item, keys: readonly (string | number)[], value: unknown): void {
  let current = target as Record<string | number, unknown>;
  for (const key of keys.slice(0, -1)) current = current[key] as Record<string | number, unknown>;
  current[keys[keys.length - 1] as string | number] = value;
}

/** Sets or deletes the value at an identifier rule path such as "rowFindings[].findingId". */
function applyRule(item: Item, rulePath: string, op: 'set' | 'delete', value?: unknown): void {
  const segments = rulePath.split('.');
  let current: Item = item;
  segments.forEach((segment, index) => {
    const isArray = segment.endsWith('[]');
    const key = isArray ? segment.slice(0, -2) : segment;
    const last = index === segments.length - 1;
    if (!isArray) {
      if (!last) current = current[key] as Item;
      else if (op === 'set') current[key] = value;
      else delete current[key];
      return;
    }
    const array = current[key] as unknown[];
    if (!last) current = array[0] as Item;
    else if (op === 'set') array[0] = value;
    else delete current[key];
  });
}

function gate(s: Sections): BackupGateFailure | null {
  return screenBackupSections(s as unknown as BackupSections);
}

function must(failure: BackupGateFailure | null): BackupGateFailure {
  if (failure === null) throw new Error('expected a refusal');
  return failure;
}

/** A free-text field of each collection: where to plant, and what the refusal must show. */
const PLANTS: Readonly<
  Record<ItemType, { keys: (string | number)[]; field: string; itemId: string | null }>
> = {
  batch: { keys: ['fileName'], field: 'sourceData.batches[].fileName', itemId: null },
  case: {
    keys: ['source', 'narrative', 'text'],
    field: 'sourceData.cases[].source.narrative.text',
    itemId: REC1,
  },
  importReport: { keys: ['notice'], field: 'ruleOutput.importReports[].notice', itemId: null },
  validationRun: {
    keys: ['referenceDate'],
    field: 'ruleOutput.validationRuns[].referenceDate',
    itemId: null,
  },
  finding: { keys: ['message'], field: 'ruleOutput.findings[].message', itemId: REC1 },
  screeningConfig: {
    keys: ['config', 'label'],
    field: 'ruleOutput.screeningConfigs[].config.label',
    itemId: null,
  },
  screeningRun: {
    keys: ['screenerVersion'],
    field: 'ruleOutput.screeningRuns[].screenerVersion',
    itemId: null,
  },
  candidatePair: {
    keys: ['explanation', 'notes', 0],
    field: 'ruleOutput.candidatePairs[].explanation.notes[]',
    itemId: REC1,
  },
  reviewerComment: {
    keys: ['text'],
    field: 'humanComments.reviewerComments[].text',
    itemId: REC1,
  },
  decisionEntry: {
    keys: ['rationale'],
    field: 'reviewDispositions.decisionEntries[].rationale',
    itemId: DEC1,
  },
};

const collectionOf = (type: ItemType) => {
  const found = BACKUP_COLLECTIONS.find((c) => c.type === type);
  if (found === undefined) throw new Error(`no collection ${type}`);
  return found;
};

const TEN: ItemType[] = [
  'batch',
  'case',
  'importReport',
  'validationRun',
  'finding',
  'screeningConfig',
  'screeningRun',
  'candidatePair',
  'reviewerComment',
  'decisionEntry',
];

/** The approved identifier paths of each collection, written out independently of the code. */
const APPROVED_PATHS: Readonly<Record<ItemType, string[]>> = {
  batch: ['batchId', 'importReportId'],
  case: ['batchId', 'recordId'],
  importReport: [
    'batchId',
    'reportId',
    'rowFindings[].findingId',
    'rowFindings[].recordId',
    'rowFindings[].validationRunId',
    'severityConfigurationId',
  ],
  validationRun: ['recordIds[]', 'severityConfigurationId', 'validationRunId'],
  finding: ['findingId', 'recordId', 'validationRunId'],
  screeningConfig: ['configurationVersion'],
  screeningRun: [
    'batchId',
    'configurationVersion',
    'newRecordIds[]',
    'recordIdsScreened[]',
    'screeningRunId',
  ],
  candidatePair: ['configurationVersion', 'higherId', 'lowerId', 'pairKey', 'runId'],
  reviewerComment: ['commentId', 'recordId'],
  decisionEntry: [
    'configurationVersion',
    'decisionEntryId',
    'pairKey',
    'recordIds[]',
    'screeningRunId',
  ],
};
const NULLABLE = new Set([
  'importReport:batchId',
  'importReport:rowFindings[].validationRunId',
  'importReport:rowFindings[].recordId',
  'finding:validationRunId',
  'finding:recordId',
]);
const OPTIONAL = new Set(['case:batchId', 'screeningRun:batchId', 'screeningRun:newRecordIds[]']);

describe('the test values', () => {
  it('are what the tests assume', () => {
    expect(screenValue('x', STRONG).matches.some((m) => m.strength === 'strong')).toBe(true);
    expect(screenValue('x', WEAK).matches.map((m) => m.strength)).toEqual(['weak']);
    expect(screenValue('x', ID_LIKE_WITH_DIGITS).matches.length).toBeGreaterThan(0);
    expect(gate(mutableSections())).toBeNull();
    expect(screenBackupSections(validSections())).toBeNull();
  });
});

describe('the ten collections', () => {
  it('cover exactly the ten item types, with the approved identifier paths only', () => {
    expect(BACKUP_COLLECTIONS.map((c) => c.type)).toEqual(TEN);
    for (const type of TEN) {
      expect(Object.keys(collectionOf(type).ids).sort()).toEqual(APPROVED_PATHS[type]);
    }
  });

  it('pin which identifier fields are optional and which are nullable', () => {
    for (const type of TEN) {
      for (const [path, rule] of Object.entries(collectionOf(type).ids)) {
        const name = `${type}:${path}`;
        expect(rule.nullable === true, name).toBe(NULLABLE.has(name));
        expect(rule.optional === true, name).toBe(OPTIONAL.has(name));
      }
    }
  });

  it.each(TEN)('%s: a strong match in free text refuses the backup', (type) => {
    const s = mutableSections();
    const plant = PLANTS[type];
    setPath(itemOf(s, collectionOf(type).path), plant.keys, STRONG);
    const failure = must(gate(s));
    expect(failure).toMatchObject({
      kind: 'privacy',
      field: plant.field,
      itemId: plant.itemId,
      itemType: type,
      position: 0,
      category: 'email-like',
      strength: 'strong',
    });
  });

  it.each(TEN)('%s: a weak match in free text refuses the backup', (type) => {
    const s = mutableSections();
    const plant = PLANTS[type];
    setPath(itemOf(s, collectionOf(type).path), plant.keys, WEAK);
    expect(must(gate(s))).toMatchObject({
      kind: 'privacy',
      field: plant.field,
      itemType: type,
      category: 'personal-name-like',
      strength: 'weak',
    });
  });

  it('never redacts, changes, or removes anything while checking', () => {
    const s = mutableSections();
    setPath(itemOf(s, 'sourceData.cases'), ['source', 'narrative', 'text'], STRONG);
    const before = structuredClone(s);
    gate(s);
    expect(s).toEqual(before);
    const ok = mutableSections();
    const okBefore = structuredClone(ok);
    expect(gate(ok)).toBeNull();
    expect(ok).toEqual(okBefore);
  });
});

describe('the public refusal identifier', () => {
  const WELL_FORMED_OTHER_IDS = [BAT1, REP1, FND1, VAL1, RUN1, COM1, CFG1, SEV1, PAIR1];

  it.each(TEN)('%s: shows only a Record_ID or Decision_Entry_ID, or null', (type) => {
    const s = mutableSections();
    setPath(itemOf(s, collectionOf(type).path), PLANTS[type].keys, STRONG);
    const failure = must(gate(s));
    expect(failure.itemId).toBe(PLANTS[type].itemId);
    expect(failure.itemId === null || /^(rec|dec)_/.test(failure.itemId)).toBe(true);
    const shown = JSON.stringify(failure);
    for (const id of WELL_FORMED_OTHER_IDS) expect(shown.includes(id)).toBe(false);
    expect(shown.includes(STRONG)).toBe(false);
  });

  it('is null for a batch, report, validation run, configuration, and screening run', () => {
    for (const type of [
      'batch',
      'importReport',
      'validationRun',
      'screeningConfig',
      'screeningRun',
    ] as const) {
      expect(collectionOf(type).publicId, type).toBeNull();
    }
  });

  it('is null when the Record_ID or Decision_Entry_ID of the item is malformed', () => {
    const s = mutableSections();
    itemOf(s, 'reviewDispositions.decisionEntries')['decisionEntryId'] = 'dec_bad';
    expect(must(gate(s))).toMatchObject({ kind: 'identifier', reason: 'format', itemId: null });
    const t = mutableSections();
    itemOf(t, 'humanComments.reviewerComments')['recordId'] = 'rec_bad';
    expect(must(gate(t))).toMatchObject({ kind: 'identifier', reason: 'format', itemId: null });
  });

  it('is applied to identifier failures too', () => {
    const batch = mutableSections();
    itemOf(batch, 'sourceData.batches')['importReportId'] = 'rep_bad';
    expect(must(gate(batch))).toMatchObject({ kind: 'identifier', itemId: null });
    const caseItem = mutableSections();
    itemOf(caseItem, 'sourceData.cases')['batchId'] = 'bat_bad';
    expect(must(gate(caseItem))).toMatchObject({ kind: 'identifier', itemId: REC1 });
    const run = mutableSections();
    itemOf(run, 'ruleOutput.screeningRuns')['screeningRunId'] = 'run_bad';
    expect(must(gate(run))).toMatchObject({ kind: 'identifier', itemId: null });
    const pair = mutableSections();
    itemOf(pair, 'ruleOutput.candidatePairs')['higherId'] = 'rec_bad';
    expect(must(gate(pair))).toMatchObject({
      kind: 'identifier',
      field: 'ruleOutput.candidatePairs[].higherId',
      itemId: REC1,
    });
  });

  it('property: any privacy refusal of any collection shows only null, a rec_ or a dec_ id', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...TEN),
        fc.constantFrom(STRONG, WEAK, '555 123 4567 890'),
        (type, value) => {
          const s = mutableSections();
          setPath(itemOf(s, collectionOf(type).path), PLANTS[type].keys, value);
          const failure = must(gate(s));
          expect(failure.itemId === null || /^(rec|dec)_/.test(failure.itemId)).toBe(true);
          expect(JSON.stringify(failure).includes(value)).toBe(false);
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe('identifier exceptions apply only at their exact field paths', () => {
  const cases = TEN.flatMap((type) => APPROVED_PATHS[type].map((path) => [type, path] as const));

  it.each(cases)('%s: a malformed value at %s is refused at exactly that path', (type, path) => {
    const s = mutableSections();
    applyRule(itemOf(s, collectionOf(type).path), path, 'set', 'not-an-identifier');
    expect(must(gate(s))).toMatchObject({
      kind: 'identifier',
      field: `${collectionOf(type).path}[].${path}`,
      reason: 'format',
    });
  });

  it('refuses a well-formed identifier of the wrong kind', () => {
    const s = mutableSections();
    itemOf(s, 'sourceData.cases')['batchId'] = REC1;
    expect(must(gate(s))).toMatchObject({ kind: 'identifier', reason: 'format' });
    const t = mutableSections();
    itemOf(t, 'ruleOutput.findings')['findingId'] = REP1;
    expect(must(gate(t))).toMatchObject({ kind: 'identifier', reason: 'format' });
  });

  it('accepts the import report and finding formats only as rep_ and fnd_ UUID version 4', () => {
    const v = BACKUP_IDENTIFIER_VALIDATORS;
    expect(v['import-report-id'](REP1)).toBe(true);
    expect(v['finding-id'](FND1)).toBe(true);
    for (const bad of [
      FND1,
      'rep_demo_1',
      `${REP1} `,
      REP1.toUpperCase(),
      'rep_00000000-0000-1000-8000-000000000001',
    ]) {
      expect(v['import-report-id'](bad)).toBe(false);
    }
    for (const bad of [REP1, 'fnd_demo_1', ` ${FND1}`, `${FND1}x`]) {
      expect(v['finding-id'](bad)).toBe(false);
    }
  });

  it('still screens an identifier-shaped string in an unrelated free-text field', () => {
    const s = mutableSections();
    itemOf(s, 'sourceData.cases')['recordId'] = ID_LIKE_WITH_DIGITS;
    expect(gate(s)).toBeNull();
    const t = mutableSections();
    setPath(itemOf(t, 'sourceData.cases'), ['source', 'narrative', 'text'], ID_LIKE_WITH_DIGITS);
    expect(must(gate(t))).toMatchObject({
      kind: 'privacy',
      field: 'sourceData.cases[].source.narrative.text',
      strength: 'strong',
    });
    const u = mutableSections();
    setPath(itemOf(u, 'ruleOutput.screeningConfigs'), ['config', 'label'], ID_LIKE_WITH_DIGITS);
    expect(must(gate(u))).toMatchObject({ kind: 'privacy', itemType: 'screeningConfig' });
  });
});

describe('identifier presence and nullability', () => {
  const required = TEN.flatMap((type) =>
    APPROVED_PATHS[type]
      .filter((path) => !OPTIONAL.has(`${type}:${path}`))
      .map((path) => [type, path] as const),
  );

  it.each(required)('%s: a missing %s is refused as missing', (type, path) => {
    const s = mutableSections();
    applyRule(itemOf(s, collectionOf(type).path), path, 'delete');
    expect(must(gate(s))).toMatchObject({
      kind: 'identifier',
      field: `${collectionOf(type).path}[].${path}`,
      reason: 'missing',
    });
  });

  it('accepts null only at the nullable paths', () => {
    for (const type of TEN) {
      for (const path of APPROVED_PATHS[type]) {
        const s = mutableSections();
        applyRule(itemOf(s, collectionOf(type).path), path, 'set', null);
        const failure = gate(s);
        const name = `${type}:${path}`;
        // A null report batchId is a valid value on its own; the batch that names that report is
        // then refused by the relationship check, which is a different reason.
        if (name === 'importReport:batchId') {
          expect(failure, name).toMatchObject({ kind: 'identifier', reason: 'relationship' });
        } else if (NULLABLE.has(name)) expect(failure, name).toBeNull();
        else {
          // A null sort key is refused as a malformed sort key before its format is checked.
          const reason = name === 'candidatePair:runId' ? 'malformed' : 'format';
          expect(failure, name).toMatchObject({ kind: 'identifier', reason });
        }
      }
    }
  });

  it('accepts an absent optional identifier and never substitutes null for a missing key', () => {
    const s = mutableSections();
    delete itemOf(s, 'sourceData.cases')['batchId'];
    delete itemOf(s, 'ruleOutput.screeningRuns')['batchId'];
    delete itemOf(s, 'ruleOutput.screeningRuns')['newRecordIds'];
    expect(gate(s)).toBeNull();
    expect('batchId' in itemOf(s, 'sourceData.cases')).toBe(false);
    const t = mutableSections();
    delete itemOf(t, 'ruleOutput.findings')['recordId'];
    expect(must(gate(t))).toMatchObject({ reason: 'missing' });
  });

  it('refuses a malformed item and a malformed sort key', () => {
    const s = mutableSections();
    (s['sourceData'] as unknown as Record<string, unknown[]>)['cases'] = [null];
    expect(must(gate(s))).toMatchObject({
      kind: 'identifier',
      field: 'sourceData.cases[]',
      reason: 'malformed',
      itemId: null,
    });
    for (const bad of [5, '', null]) {
      const t = mutableSections();
      itemOf(t, 'reviewDispositions.decisionEntries')['recordedAt'] = bad;
      expect(must(gate(t))).toMatchObject({
        kind: 'identifier',
        field: 'reviewDispositions.decisionEntries[].recordedAt',
        reason: 'malformed',
        itemId: DEC1,
      });
    }
    const u = mutableSections();
    itemOf(u, 'ruleOutput.candidatePairs')['runId'] = 7;
    expect(must(gate(u))).toMatchObject({
      field: 'ruleOutput.candidatePairs[].runId',
      reason: 'malformed',
      itemId: REC1,
    });
  });
});

describe('field paths and object keys', () => {
  it('shows trusted schema names, including Signal_IDs, and "[]" for arrays', () => {
    const s = mutableSections();
    setPath(
      itemOf(s, 'reviewDispositions.decisionEntries'),
      ['signalOutcomes', 'caseReference'],
      STRONG,
    );
    expect(must(gate(s)).field).toBe(
      'reviewDispositions.decisionEntries[].signalOutcomes.caseReference',
    );
    const t = mutableSections();
    setPath(itemOf(t, 'ruleOutput.importReports'), ['rowFindings', 0, 'message'], STRONG);
    expect(must(gate(t)).field).toBe('ruleOutput.importReports[].rowFindings[].message');
  });

  it.each([
    ['an unknown harmless key', 'zzcustomkey'],
    ['a key that only looks like a schema name', 'secretName'],
    ['a rule-identifier key', 'BLANK-DOSE'],
  ])('shows %s as {key} and never shows it', (_label, key) => {
    expect(TRUSTED_FIELD_NAMES.has(key)).toBe(false);
    expect(screenValue('x', key).matches).toEqual([]);
    const s = mutableSections();
    (itemOf(s, 'sourceData.cases')['source'] as Item)[key] = STRONG;
    const failure = must(gate(s));
    expect(failure).toMatchObject({ kind: 'privacy', field: 'sourceData.cases[].source.{key}' });
    expect(JSON.stringify(failure).includes(key)).toBe(false);
  });

  it('shows a rule-identifier key under severityConfiguration as {key}', () => {
    const s = mutableSections();
    (itemOf(s, 'ruleOutput.importReports')['severityConfiguration'] as Item)['BLANK-DOSE'] = STRONG;
    expect(must(gate(s)).field).toBe('ruleOutput.importReports[].severityConfiguration.{key}');
  });

  it.each([
    ['a strong match', STRONG, 'strong'],
    ['a weak match', WEAK, 'weak'],
  ])('screens every key: %s in a key refuses and the key is not shown', (_label, key, strength) => {
    const s = mutableSections();
    (itemOf(s, 'sourceData.cases')['source'] as Item)[key] = 'harmless text';
    const failure = must(gate(s));
    expect(failure).toMatchObject({
      kind: 'privacy',
      field: 'sourceData.cases[].source.{key}',
      strength,
    });
    expect(JSON.stringify(failure).includes(key)).toBe(false);
  });

  it('property: an arbitrary key that triggers no pattern is never shown', () => {
    const keyArb = fc
      .stringMatching(/^[a-z]{6,14}$/)
      .filter((key) => !TRUSTED_FIELD_NAMES.has(key) && screenValue('x', key).matches.length === 0);
    fc.assert(
      fc.property(keyArb, (key) => {
        const s = mutableSections();
        (itemOf(s, 'sourceData.cases')['source'] as Item)[key] = STRONG;
        const failure = must(gate(s));
        expect(failure.field.split('.')).not.toContain(key);
        expect(failure.field.endsWith('.{key}')).toBe(true);
        expect(Object.values(failure)).not.toContain(key);
      }),
      { numRuns: 100 },
    );
  });
});

describe('relationships', () => {
  it('requires each Import_Batch to name an Import_Report of the backup with the same Batch_ID', () => {
    const missing = mutableSections();
    itemOf(missing, 'sourceData.batches')['importReportId'] =
      `rep_${'00000000-0000-4000-8000-0000000000aa'}`;
    expect(must(gate(missing))).toMatchObject({
      kind: 'identifier',
      reason: 'relationship',
      field: 'sourceData.batches[].importReportId',
      itemId: null,
    });
    for (const batchId of [`bat_${'00000000-0000-4000-8000-0000000000bb'}`, null]) {
      const s = mutableSections();
      itemOf(s, 'ruleOutput.importReports')['batchId'] = batchId;
      expect(must(gate(s))).toMatchObject({ reason: 'relationship' });
    }
  });

  it('checks Candidate_Pair identifier formats only and claims no pair consistency', () => {
    const malformed = mutableSections();
    itemOf(malformed, 'ruleOutput.candidatePairs')['pairKey'] = 'rec_x|rec_y';
    expect(must(gate(malformed))).toMatchObject({
      kind: 'identifier',
      field: 'ruleOutput.candidatePairs[].pairKey',
      reason: 'format',
    });
    // Well-formed identifiers that do not belong together are not judged here; restore does that.
    const unrelated = mutableSections();
    const pair = itemOf(unrelated, 'ruleOutput.candidatePairs');
    pair['lowerId'] = REC2;
    pair['higherId'] = REC1;
    expect(gate(unrelated)).toBeNull();
  });
});

describe('structure at identifier paths and nested keys (hardened)', () => {
  const EXCEPTION_CASES = TEN.flatMap((type) =>
    APPROVED_PATHS[type].map((path) => [type, path] as const),
  );

  it.each(EXCEPTION_CASES)(
    '%s: an object at %s is refused as a format failure, not screened',
    (type, path) => {
      const s = mutableSections();
      applyRule(itemOf(s, collectionOf(type).path), path, 'set', { text: 'harmless text' });
      expect(must(gate(s))).toMatchObject({
        kind: 'identifier',
        field: `${collectionOf(type).path}[].${path}`,
        reason: path === 'runId' ? 'malformed' : 'format',
      });
    },
  );

  it.each(EXCEPTION_CASES)('%s: a number at %s is refused as a format failure', (type, path) => {
    const s = mutableSections();
    applyRule(itemOf(s, collectionOf(type).path), path, 'set', 42);
    expect(must(gate(s))).toMatchObject({
      kind: 'identifier',
      reason: path === 'runId' ? 'malformed' : 'format',
    });
  });

  it.each(['batchId', 'recordId', 'recordIds', 'validationRunId', 'findingId'])(
    'a nested key named %s never activates an identifier exception',
    (name) => {
      const s = mutableSections();
      (itemOf(s, 'sourceData.cases')['source'] as Item)[name] = ID_LIKE_WITH_DIGITS;
      expect(must(gate(s))).toMatchObject({
        kind: 'privacy',
        itemType: 'case',
        strength: 'strong',
      });
    },
  );

  it('exception inventory: 11 identifier kinds, 10 collections, 34 exception paths', () => {
    const kinds = new Set<string>();
    let paths = 0;
    let optional = 0;
    let nullable = 0;
    for (const collection of BACKUP_COLLECTIONS) {
      for (const rule of Object.values(collection.ids)) {
        kinds.add(rule.kind);
        paths += 1;
        if (rule.optional === true) optional += 1;
        if (rule.nullable === true) nullable += 1;
      }
    }
    expect(Object.keys(BACKUP_IDENTIFIER_VALIDATORS)).toHaveLength(11);
    expect([...kinds].sort()).toEqual(Object.keys(BACKUP_IDENTIFIER_VALIDATORS).sort());
    expect(BACKUP_COLLECTIONS).toHaveLength(10);
    expect(paths).toBe(34);
    expect(optional).toBe(3);
    expect(nullable).toBe(5);
  });
});
