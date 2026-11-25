// Synthetic privacy test corpus tests (task 2.2; design 2.1; INT-2.8, INT-10.4, INT-10.6).
//
// Every corpus item is invented. These tests check corpus integrity, assert the
// expected screener result for every item (including known false positives and
// expected misses, so that any change in behaviour is noticed), and check that the
// evaluation and summary are repeatable. Results describe this invented corpus only;
// they are not evidence of real-world privacy performance.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  PRIVACY_CATEGORIES,
  PRIVACY_CATEGORY_STRENGTH,
} from '../../../src/core/privacy/patterns.ts';
import { REDACTED_PLACEHOLDER, screenRow, screenValue } from '../../../src/core/privacy/screen.ts';
import { scanText } from '../../support/forbidden-wording.ts';
import {
  CORPUS_MEASUREMENT_STATEMENT,
  CORPUS_RELATIVE_DIR,
  REQUIRED_CORPUS_GROUPS,
  checkCorpusIntegrity,
  checkRequiredGroups,
  evaluateCorpus,
  formatCorpusSummary,
  loadCorpus,
  observeItem,
  type CorpusGroup,
  type CorpusItem,
} from '../../support/privacy-corpus.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const corpus = loadCorpus(root);
const allItems: Array<{ group: CorpusGroup; item: CorpusItem }> = corpus.groups.flatMap((group) =>
  group.items.map((item) => ({ group, item })),
);
const STRONG_CATEGORIES = PRIVACY_CATEGORIES.filter(
  (c) => PRIVACY_CATEGORY_STRENGTH[c] === 'strong',
);
const FREE_TEXT_FIELDS = [
  'narrative',
  'suspect_1_name',
  'event_1_term',
  'reporter_qualification',
  'decision_rationale',
  'reviewer_identity',
  'case_file_name',
];

function groupNamed(name: string): CorpusGroup {
  const group = corpus.groups.find((g) => g.group === name);
  if (group === undefined) throw new Error(`missing group ${name}`);
  return group;
}

function cloneGroups(): CorpusGroup[] {
  return structuredClone(corpus.groups);
}

describe('privacy corpus integrity', () => {
  it('loads all ten mandatory groups with no integrity problems', () => {
    expect(corpus.problems).toEqual([]);
    expect(corpus.groups.map((g) => g.group)).toEqual(Object.keys(REQUIRED_CORPUS_GROUPS));
    expect(corpus.groups).toHaveLength(10);
    for (const group of corpus.groups) {
      expect(group.purpose).toBe(REQUIRED_CORPUS_GROUPS[group.group]);
      expect(group.items.length).toBeGreaterThan(0);
    }
  });

  it('reports a missing mandatory group and an unexpected extra group', () => {
    const names = Object.keys(REQUIRED_CORPUS_GROUPS).filter((n) => n !== 'known-false-negatives');
    expect(checkRequiredGroups(names)).toEqual([
      'known-false-negatives.json: mandatory group is missing',
    ]);
    expect(checkRequiredGroups([...Object.keys(REQUIRED_CORPUS_GROUPS), 'extra-group'])).toEqual([
      'extra-group.json: not one of the mandatory groups',
    ]);
    expect(checkRequiredGroups([])).toHaveLength(10);
  });

  it('reports an empty group and a group with the wrong purpose', () => {
    const groups = cloneGroups();
    const first = groups[0];
    const second = groups[1];
    if (first === undefined || second === undefined) throw new Error('corpus too small');
    first.items = [];
    second.purpose = 'true-positive';
    const problems = checkCorpusIntegrity(groups);
    expect(problems).toContain(`${first.fileName}: group has no items`);
    expect(problems).toContain(`${second.fileName}: purpose must be false-positive-check`);
  });

  it('gives every item a unique identifier and a unique field and text', () => {
    const ids = allItems.map(({ item }) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    const groups = cloneGroups();
    const target = groups[1]?.items[0];
    const source = groups[0]?.items[0];
    if (target === undefined || source === undefined) throw new Error('corpus too small');
    target.id = source.id;
    expect(checkCorpusIntegrity(groups)).toContain(
      `${groups[1]?.fileName} ${source.id}: duplicate id`,
    );
  });

  it('uses only known categories, in screener order, consistent with the expected outcome and group purpose', () => {
    for (const { group, item } of allItems) {
      for (const category of item.expectedCategories)
        expect(PRIVACY_CATEGORIES).toContain(category);
      const flagged = item.expectedOutcome !== 'no-match';
      expect(flagged).toBe(item.expectedCategories.length > 0);
      if (item.expectedOutcome === 'strong') {
        expect(item.expectedCategories.some((c) => PRIVACY_CATEGORY_STRENGTH[c] === 'strong')).toBe(
          true,
        );
      }
      if (item.expectedOutcome === 'weak') {
        expect(item.expectedCategories.every((c) => PRIVACY_CATEGORY_STRENGTH[c] === 'weak')).toBe(
          true,
        );
      }
      const shouldFlag =
        group.purpose === 'known-false-positive' || group.purpose === 'true-positive';
      expect(flagged, item.id).toBe(shouldFlag);
    }
  });

  it('detects inconsistent expectations', () => {
    const groups = cloneGroups();
    const strong = groups.find((g) => g.group === 'planted-strong-patterns')?.items[0];
    const benign = groups.find((g) => g.group === 'benign-narratives')?.items[0];
    if (strong === undefined || benign === undefined) throw new Error('corpus too small');
    strong.expectedOutcome = 'weak';
    benign.expectedOutcome = 'weak';
    benign.expectedCategories = ['personal-name-like'];
    const problems = checkCorpusIntegrity(groups);
    expect(problems).toContain(
      `planted-strong-patterns.json ${strong.id}: expectedOutcome does not agree with expectedCategories`,
    );
    expect(problems).toContain(
      `benign-narratives.json ${benign.id}: expectedOutcome does not agree with the group purpose`,
    );
  });

  it('covers every strong category, the weak category, and every free-text field type', () => {
    const strong = groupNamed('planted-strong-patterns').items;
    const weak = groupNamed('planted-weak-patterns').items;
    const strongCategories = new Set(strong.flatMap((i) => i.expectedCategories));
    for (const category of STRONG_CATEGORIES) expect(strongCategories).toContain(category);
    expect(weak.every((i) => i.expectedOutcome === 'weak')).toBe(true);
    for (const field of FREE_TEXT_FIELDS) {
      expect(
        strong.map((i) => i.field),
        field,
      ).toContain(field);
      expect(
        weak.map((i) => i.field),
        field,
      ).toContain(field);
    }
  });

  it('contains the examples named in design 2.1 with their documented outcomes', () => {
    const examples: Array<[string, string]> = [
      ['SYN-0123', 'no-match'],
      ['SYN-0124-B', 'no-match'],
      ['DEMO-2026-0007', 'no-match'],
      ['Zentravir', 'no-match'],
      ['zentravire', 'no-match'],
      ['Nolaxitan 20 mg', 'no-match'],
      ['Corvamib', 'no-match'],
      ['Rash generalised', 'no-match'],
      ['Hepatic enzyme increased', 'no-match'],
      ['Stevens-Johnson syndrome', 'no-match'],
      [
        'Patient developed a generalised rash 2 days after starting Zentravir. Recovered after withdrawal.',
        'no-match',
      ],
      ['Reviewer Alpha', 'no-match'],
      ['Reviewer A (demo), drug safety physician', 'no-match'],
      ['Reviewer Alpha, Drug safety physician (demo)', 'no-match'],
      ['2026-03-01', 'no-match'],
      ['20 mg twice daily', 'no-match'],
      ['2026-03', 'no-match'],
      ['Treated with Zentravir Retard after the rash', 'weak'],
      ['Seen at the clinic by Reviewer Alpha', 'weak'],
      ['Readings 120 118 122 over three visits', 'strong'],
      ['Received 2 doses at the Main Street clinic', 'strong'],
      ['LOT 2026110345', 'strong'],
      ['SYN-202611020001', 'strong'],
      ['contact demo.person@example.invalid', 'strong'],
      ['+00 000 000 0000', 'strong'],
      ['DOB: 1900-01-01', 'strong'],
      ['Mrs Example', 'weak'],
      ['demo dot person at example dot invalid', 'no-match'],
      ['zero zero zero one two three', 'no-match'],
      ['Maria Example reported the event', 'no-match'],
    ];
    for (const [text, outcome] of examples) {
      const found = allItems.find(({ item }) => item.text === text);
      expect(found, text).toBeDefined();
      expect(found?.item.expectedOutcome, text).toBe(outcome);
    }
  });

  it('has a README stating that every item is invented and that results apply to this corpus only', () => {
    const readme = readFileSync(path.join(root, CORPUS_RELATIVE_DIR, 'README.md'), 'utf8');
    expect(readme).toContain('Every item in this folder is invented.');
    expect(readme).toContain('All ten groups below are mandatory');
    expect(readme).toContain('All measurements apply only to this invented test corpus.');
    expect(readme).toContain('not evidence of real-world performance');
    for (const name of Object.keys(REQUIRED_CORPUS_GROUPS))
      expect(readme).toContain(`${name}.json`);
    expect(scanText('privacy-corpus README', readme)).toEqual([]);
  });
});

describe('privacy corpus expected results', () => {
  it.each(allItems.map(({ group, item }) => [`${group.group} ${item.id}`, item] as const))(
    '%s gives the expected result',
    (_label, item) => {
      const observation = observeItem(item);
      expect(observation.observedOutcome).toBe(item.expectedOutcome);
      expect(observation.observedCategories).toEqual(item.expectedCategories);
      expect(observation.asExpected).toBe(true);

      const screened = screenValue(item.field, item.text);
      const row = screenRow({ [item.field]: item.text });
      if (item.expectedOutcome === 'strong') {
        expect(row.status).toBe('rejected');
        expect(screened.redacted).toBe(true);
      } else if (item.expectedOutcome === 'weak') {
        expect(row.status).toBe('accepted');
        expect(screened.redacted).toBe(true);
        expect(screened.value).toBe(REDACTED_PLACEHOLDER);
        expect(row.values[item.field]?.value).toBe(REDACTED_PLACEHOLDER);
      } else {
        expect(row.status).toBe('accepted');
        expect(screened.redacted).toBe(false);
        expect(screened.value).toBe(item.text);
        expect(row.values[item.field]?.value).toBe(item.text);
        expect(row.matches).toEqual([]);
      }
    },
  );

  it('rejects a row when one strong item sits beside benign values', () => {
    const benign = groupNamed('benign-narratives').items[0];
    const strong = groupNamed('planted-strong-patterns').items[0];
    if (benign === undefined || strong === undefined) throw new Error('corpus too small');
    const row = screenRow({
      case_reference: 'SYN-0123',
      narrative: benign.text,
      reviewer_comment: strong.text,
    });
    expect(row.status).toBe('rejected');
  });

  it('redacts only the weak value and keeps the other values unchanged', () => {
    const weak = groupNamed('planted-weak-patterns').items[0];
    const benign = groupNamed('benign-narratives').items[0];
    if (weak === undefined || benign === undefined) throw new Error('corpus too small');
    const row = screenRow({
      case_reference: 'SYN-0123',
      narrative: benign.text,
      reviewer_comment: weak.text,
    });
    expect(row.status).toBe('accepted');
    expect(row.values.reviewer_comment?.value).toBe(REDACTED_PLACEHOLDER);
    expect(row.values.narrative?.value).toBe(benign.text);
    expect(row.values.case_reference?.value).toBe('SYN-0123');
  });
});

describe('privacy corpus summary and repeatability', () => {
  it('reports per group the items, expected outcomes, and no unexpected results', () => {
    const results = evaluateCorpus(corpus.groups);
    expect(results.map((r) => r.group)).toEqual(Object.keys(REQUIRED_CORPUS_GROUPS));
    for (const result of results) {
      const group = groupNamed(result.group);
      expect(result.items).toBe(group.items.length);
      expect(result.asExpected).toBe(group.items.length);
      expect(result.unexpected).toEqual([]);
      const counted =
        result.expectedOutcomes['no-match'] +
        result.expectedOutcomes.weak +
        result.expectedOutcomes.strong;
      expect(counted).toBe(result.items);
    }
  });

  it('produces identical results and summary on repeated runs', () => {
    const again = loadCorpus(root);
    expect(again).toEqual(corpus);
    const first = evaluateCorpus(corpus.groups);
    const second = evaluateCorpus(again.groups);
    expect(second).toEqual(first);
    expect(formatCorpusSummary(second, again.problems)).toBe(
      formatCorpusSummary(first, corpus.problems),
    );
  });

  it('states the measurement limitation and never prints item text', () => {
    const summary = formatCorpusSummary(evaluateCorpus(corpus.groups), corpus.problems);
    expect(summary).toContain(CORPUS_MEASUREMENT_STATEMENT);
    expect(summary).toContain('These numbers are measurements on this invented test corpus only.');
    expect(summary).toContain('Unexpected results: none.');
    expect(summary).toContain('Corpus integrity problems: none.');
    for (const name of Object.keys(REQUIRED_CORPUS_GROUPS)) expect(summary).toContain(name);
    for (const { item } of allItems) expect(summary, item.id).not.toContain(item.text);
    expect(scanText('privacy-corpus summary', summary)).toEqual([]);
  });

  it('counts and lists an unexpected result by identifier and categories only', () => {
    const groups = cloneGroups();
    const target = groups.find((g) => g.group === 'known-false-negatives')?.items[0];
    if (target === undefined) throw new Error('corpus too small');
    target.text = 'contact demo.changed@example.invalid';
    const results = evaluateCorpus(groups);
    const result = results.find((r) => r.group === 'known-false-negatives');
    expect(result?.unexpected.map((o) => o.id)).toEqual([target.id]);
    expect(result?.asExpected).toBe((result?.items ?? 0) - 1);
    const summary = formatCorpusSummary(results, []);
    expect(summary).toContain(
      `${target.id} (${target.field}): expected no-match [none], observed strong [email-like]`,
    );
    expect(summary).not.toContain(target.text);
  });

  it('wires npm run test:privacy-corpus to the summary script, which exits 0', () => {
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts['test:privacy-corpus']).toBe('node scripts/privacy-corpus-summary.mjs');
    const script = path.join(root, 'scripts', 'privacy-corpus-summary.mjs');
    expect(existsSync(script)).toBe(true);
    const run = spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8' });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain(CORPUS_MEASUREMENT_STATEMENT);
    expect(run.stdout).toContain('Unexpected results: none.');
    expect(run.stdout).not.toContain('NOT IMPLEMENTED');
  });
});
