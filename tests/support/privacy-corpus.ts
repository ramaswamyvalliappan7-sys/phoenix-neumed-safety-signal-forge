// Synthetic privacy test corpus: loading, integrity checks, evaluation, and summary
// (task 2.2; design 2.1; INT-2.8, INT-10.4, INT-10.6).
//
// Every corpus item is invented. The numbers produced here are measurements on
// this invented test corpus only. They are not a detection rate, say nothing about
// performance on real text, and do not show privacy effectiveness, anonymity, or
// clinical validation.
//
// Used by tests/unit/privacy/corpus.test.ts (npm test) and by
// scripts/privacy-corpus-summary.mjs (npm run test:privacy-corpus). Node runs this
// file directly with its built-in type stripping, so it uses only erasable
// TypeScript syntax (no enums, namespaces, or parameter properties).
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PRIVACY_CATEGORIES, PRIVACY_CATEGORY_STRENGTH } from '../../src/core/privacy/patterns.ts';
import {
  REDACTED_PLACEHOLDER,
  type PrivacyCategory,
  screenRow,
  screenValue,
} from '../../src/core/privacy/screen.ts';

export const CORPUS_RELATIVE_DIR = 'tests/fixtures/privacy-corpus';

export type CorpusOutcome = 'no-match' | 'weak' | 'strong';

export type CorpusPurpose =
  'false-positive-check' | 'known-false-positive' | 'true-positive' | 'known-false-negative';

export const CORPUS_OUTCOMES: readonly CorpusOutcome[] = ['no-match', 'weak', 'strong'];

export const CORPUS_PURPOSES: readonly CorpusPurpose[] = [
  'false-positive-check',
  'known-false-positive',
  'true-positive',
  'known-false-negative',
];

/** The ten mandatory groups (design 2.1), in file-name order, with their purposes. */
export const REQUIRED_CORPUS_GROUPS: Readonly<Record<string, CorpusPurpose>> = {
  'benign-case-references': 'false-positive-check',
  'benign-dates-and-doses': 'false-positive-check',
  'benign-event-terms': 'false-positive-check',
  'benign-narratives': 'false-positive-check',
  'benign-product-names': 'false-positive-check',
  'benign-reviewer-identities': 'false-positive-check',
  'known-false-negatives': 'known-false-negative',
  'known-false-positives': 'known-false-positive',
  'planted-strong-patterns': 'true-positive',
  'planted-weak-patterns': 'true-positive',
};

/** Purposes whose items must not be flagged, and purposes whose items must be flagged. */
const PURPOSE_EXPECTS_FLAG: Readonly<Record<CorpusPurpose, boolean>> = {
  'false-positive-check': false,
  'known-false-positive': true,
  'true-positive': true,
  'known-false-negative': false,
};

export interface CorpusItem {
  id: string;
  field: string;
  text: string;
  expectedOutcome: CorpusOutcome;
  expectedCategories: PrivacyCategory[];
  reason: string;
}

export interface CorpusGroup {
  fileName: string;
  group: string;
  purpose: CorpusPurpose;
  description: string;
  items: CorpusItem[];
}

export interface LoadedCorpus {
  groups: CorpusGroup[];
  /** Integrity problems. Each names a file or item identifier, never item text. */
  problems: string[];
}

const GROUP_KEYS = ['group', 'purpose', 'description', 'items'] as const;
const ITEM_KEYS = [
  'id',
  'field',
  'text',
  'expectedOutcome',
  'expectedCategories',
  'reason',
] as const;
const ITEM_ID = /^PC-[A-Z]{3}-\d{3}$/u;
const FIELD_NAME = /^[a-z][a-z0-9_]*$/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, i) => key === expected[i]);
}

function isCategory(value: unknown): value is PrivacyCategory {
  return typeof value === 'string' && (PRIVACY_CATEGORIES as readonly string[]).includes(value);
}

function parseItem(label: string, data: unknown, problems: string[]): CorpusItem | null {
  if (!isRecord(data) || !hasExactKeys(data, ITEM_KEYS)) {
    problems.push(`${label}: an item must have exactly the keys ${ITEM_KEYS.join(', ')}`);
    return null;
  }
  const { id, field, text, expectedOutcome, expectedCategories, reason } = data;
  const itemLabel = isNonEmptyString(id) ? `${label} ${id}` : label;
  const before = problems.length;
  if (!isNonEmptyString(id) || !ITEM_ID.test(id)) {
    problems.push(`${itemLabel}: id must look like PC-ABC-001`);
  }
  if (!isNonEmptyString(field) || !FIELD_NAME.test(field)) {
    problems.push(`${itemLabel}: field must be a snake_case field name`);
  }
  if (!isNonEmptyString(text)) problems.push(`${itemLabel}: text must be non-empty`);
  if (!isNonEmptyString(reason)) problems.push(`${itemLabel}: reason must be non-empty`);
  if (
    typeof expectedOutcome !== 'string' ||
    !(CORPUS_OUTCOMES as readonly string[]).includes(expectedOutcome)
  ) {
    problems.push(`${itemLabel}: expectedOutcome must be one of ${CORPUS_OUTCOMES.join(', ')}`);
  }
  if (!Array.isArray(expectedCategories) || !expectedCategories.every(isCategory)) {
    problems.push(`${itemLabel}: expectedCategories must list known privacy categories`);
  }
  if (problems.length > before) return null;
  return {
    id: id as string,
    field: field as string,
    text: text as string,
    expectedOutcome: expectedOutcome as CorpusOutcome,
    expectedCategories: [...(expectedCategories as PrivacyCategory[])],
    reason: reason as string,
  };
}

function parseGroup(fileName: string, data: unknown, problems: string[]): CorpusGroup | null {
  if (!isRecord(data) || !hasExactKeys(data, GROUP_KEYS)) {
    problems.push(`${fileName}: a group file must have exactly the keys ${GROUP_KEYS.join(', ')}`);
    return null;
  }
  const { group, purpose, description, items } = data;
  const before = problems.length;
  if (group !== fileName.replace(/\.json$/u, '')) {
    problems.push(`${fileName}: "group" must equal the file name without ".json"`);
  }
  if (typeof purpose !== 'string' || !(CORPUS_PURPOSES as readonly string[]).includes(purpose)) {
    problems.push(`${fileName}: purpose must be one of ${CORPUS_PURPOSES.join(', ')}`);
  }
  if (!isNonEmptyString(description)) problems.push(`${fileName}: description must be non-empty`);
  if (!Array.isArray(items) || items.length === 0) {
    problems.push(`${fileName}: items must be a non-empty list`);
  }
  if (problems.length > before) return null;
  const parsed = (items as unknown[]).map((item, index) =>
    parseItem(`${fileName} item ${index + 1}`, item, problems),
  );
  if (parsed.some((item) => item === null)) return null;
  return {
    fileName,
    group: group as string,
    purpose: purpose as CorpusPurpose,
    description: description as string,
    items: parsed as CorpusItem[],
  };
}

/** Every mandatory group must be present once; no other group is allowed. */
export function checkRequiredGroups(groupNames: readonly string[]): string[] {
  const problems: string[] = [];
  for (const required of Object.keys(REQUIRED_CORPUS_GROUPS)) {
    if (!groupNames.includes(required))
      problems.push(`${required}.json: mandatory group is missing`);
  }
  for (const name of groupNames) {
    if (!Object.hasOwn(REQUIRED_CORPUS_GROUPS, name)) {
      problems.push(`${name}.json: not one of the mandatory groups`);
    }
  }
  return problems;
}

/** Checks that do not run the screener: identity, ordering, and consistency of expectations. */
export function checkCorpusIntegrity(groups: readonly CorpusGroup[]): string[] {
  const problems: string[] = [];
  for (const group of groups) {
    const requiredPurpose = REQUIRED_CORPUS_GROUPS[group.group];
    if (requiredPurpose !== undefined && requiredPurpose !== group.purpose) {
      problems.push(`${group.fileName}: purpose must be ${requiredPurpose}`);
    }
    if (group.items.length === 0) problems.push(`${group.fileName}: group has no items`);
  }
  const seenIds = new Set<string>();
  const seenTexts = new Set<string>();
  for (const group of groups) {
    for (const item of group.items) {
      const label = `${group.fileName} ${item.id}`;
      if (seenIds.has(item.id)) problems.push(`${label}: duplicate id`);
      seenIds.add(item.id);
      const textKey = `${item.field}\u0000${item.text}`;
      if (seenTexts.has(textKey)) problems.push(`${label}: duplicate field and text`);
      seenTexts.add(textKey);

      const canonical = PRIVACY_CATEGORIES.filter((c) => item.expectedCategories.includes(c));
      if (
        canonical.length !== item.expectedCategories.length ||
        canonical.some((c, i) => c !== item.expectedCategories[i])
      ) {
        problems.push(`${label}: expectedCategories must be unique and in the screener's order`);
      }
      if (expectedOutcomeOf(item.expectedCategories) !== item.expectedOutcome) {
        problems.push(`${label}: expectedOutcome does not agree with expectedCategories`);
      }
      if (PURPOSE_EXPECTS_FLAG[group.purpose] !== (item.expectedOutcome !== 'no-match')) {
        problems.push(`${label}: expectedOutcome does not agree with the group purpose`);
      }
      if (item.text.includes(REDACTED_PLACEHOLDER)) {
        problems.push(`${label}: text must not contain the redaction placeholder`);
      }
    }
  }
  return problems;
}

/** Reads every group file. Problems name files and item identifiers only. */
export function loadCorpus(rootDir: string): LoadedCorpus {
  const dir = path.join(rootDir, CORPUS_RELATIVE_DIR);
  const fileNames = readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort();
  const groups: CorpusGroup[] = [];
  const problems: string[] = [];
  for (const fileName of fileNames) {
    let data: unknown;
    try {
      data = JSON.parse(readFileSync(path.join(dir, fileName), 'utf8'));
    } catch {
      problems.push(`${fileName}: not valid JSON`);
      continue;
    }
    const group = parseGroup(fileName, data, problems);
    if (group !== null) groups.push(group);
  }
  problems.push(...checkRequiredGroups(fileNames.map((name) => name.replace(/\.json$/u, ''))));
  problems.push(...checkCorpusIntegrity(groups));
  return { groups, problems };
}

/** The outcome implied by a list of categories: strong if any is strong, else weak, else no match. */
export function expectedOutcomeOf(categories: readonly PrivacyCategory[]): CorpusOutcome {
  if (categories.length === 0) return 'no-match';
  return categories.some((c) => PRIVACY_CATEGORY_STRENGTH[c] === 'strong') ? 'strong' : 'weak';
}

export interface ItemObservation {
  id: string;
  field: string;
  expectedOutcome: CorpusOutcome;
  expectedCategories: PrivacyCategory[];
  observedOutcome: CorpusOutcome;
  observedCategories: PrivacyCategory[];
  /** screenValue replaced the value with the placeholder. */
  redacted: boolean;
  /** screenRow status for a one-field row holding this value. */
  rowStatus: 'accepted' | 'rejected';
  asExpected: boolean;
}

/** Runs the screener on one item. The observation holds no item text. */
export function observeItem(item: CorpusItem): ItemObservation {
  const screened = screenValue(item.field, item.text);
  const observedCategories = screened.matches.map((match) => match.category);
  const observedOutcome = expectedOutcomeOf(observedCategories);
  const rowStatus = screenRow({ [item.field]: item.text }).status;
  const asExpected =
    observedOutcome === item.expectedOutcome &&
    observedCategories.length === item.expectedCategories.length &&
    observedCategories.every((c, i) => c === item.expectedCategories[i]);
  return {
    id: item.id,
    field: item.field,
    expectedOutcome: item.expectedOutcome,
    expectedCategories: [...item.expectedCategories],
    observedOutcome,
    observedCategories,
    redacted: screened.redacted,
    rowStatus,
    asExpected,
  };
}

export interface GroupResult {
  group: string;
  purpose: CorpusPurpose;
  items: number;
  expectedOutcomes: Record<CorpusOutcome, number>;
  asExpected: number;
  unexpected: ItemObservation[];
}

export function evaluateCorpus(groups: readonly CorpusGroup[]): GroupResult[] {
  return groups.map((group) => {
    const observations = group.items.map(observeItem);
    const expectedOutcomes: Record<CorpusOutcome, number> = { 'no-match': 0, weak: 0, strong: 0 };
    for (const item of group.items) expectedOutcomes[item.expectedOutcome] += 1;
    return {
      group: group.group,
      purpose: group.purpose,
      items: group.items.length,
      expectedOutcomes,
      asExpected: observations.filter((o) => o.asExpected).length,
      unexpected: observations.filter((o) => !o.asExpected),
    };
  });
}

export const CORPUS_MEASUREMENT_STATEMENT =
  'All items are invented. These numbers are measurements on this invented test corpus only. ' +
  'They are not a detection rate, say nothing about performance on real text, and do not show ' +
  'that screening works in real-world use. The screener is not clinically validated. ' +
  'Pattern-based screening does not guarantee privacy or anonymity. ' +
  'Only synthetic data may be imported.';

function formatCategories(categories: readonly PrivacyCategory[]): string {
  return categories.length === 0 ? 'none' : categories.join(', ');
}

/** Plain-text summary. It contains group names, counts, item identifiers, and categories only. */
export function formatCorpusSummary(
  results: readonly GroupResult[],
  problems: readonly string[],
): string {
  const header = [
    'Group',
    'Purpose',
    'Items',
    'No match',
    'Weak',
    'Strong',
    'As expected',
    'Unexpected',
  ];
  const rows = results.map((r) => [
    r.group,
    r.purpose,
    String(r.items),
    String(r.expectedOutcomes['no-match']),
    String(r.expectedOutcomes.weak),
    String(r.expectedOutcomes.strong),
    String(r.asExpected),
    String(r.unexpected.length),
  ]);
  const sum = (pick: (r: GroupResult) => number) =>
    String(results.reduce((n, r) => n + pick(r), 0));
  rows.push([
    'Total',
    '',
    sum((r) => r.items),
    sum((r) => r.expectedOutcomes['no-match']),
    sum((r) => r.expectedOutcomes.weak),
    sum((r) => r.expectedOutcomes.strong),
    sum((r) => r.asExpected),
    sum((r) => r.unexpected.length),
  ]);
  const widths = header.map((h, i) =>
    Math.max(h.length, ...rows.map((row) => (row[i] ?? '').length)),
  );
  const line = (cells: readonly string[]) =>
    cells
      .map((cell, i) => (i < 2 ? cell.padEnd(widths[i] ?? 0) : cell.padStart(widths[i] ?? 0)))
      .join('  ')
      .trimEnd();

  const out: string[] = [
    'Synthetic privacy test corpus summary (Phoenix Neumed Safety Signal Forge, demonstration only)',
    '',
    CORPUS_MEASUREMENT_STATEMENT,
    '',
    'Columns "No match", "Weak", and "Strong" count the expected outcomes in each group.',
    '',
    line(header),
    line(widths.map((w) => '-'.repeat(w))),
    ...rows.slice(0, -1).map(line),
    line(widths.map((w) => '-'.repeat(w))),
    line(rows[rows.length - 1] ?? []),
    '',
  ];
  const unexpected = results.flatMap((r) => r.unexpected);
  if (unexpected.length === 0) {
    out.push('Unexpected results: none.');
  } else {
    out.push('Unexpected results (identifiers and categories only; item text is not printed):');
    for (const o of unexpected) {
      out.push(
        `  ${o.id} (${o.field}): expected ${o.expectedOutcome} [${formatCategories(o.expectedCategories)}], ` +
          `observed ${o.observedOutcome} [${formatCategories(o.observedCategories)}]`,
      );
    }
  }
  if (problems.length === 0) {
    out.push('Corpus integrity problems: none.');
  } else {
    out.push('Corpus integrity problems:');
    for (const problem of problems) out.push(`  ${problem}`);
  }
  return out.join('\n');
}
