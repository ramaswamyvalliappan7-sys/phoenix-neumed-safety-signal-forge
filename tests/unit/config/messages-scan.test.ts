// Forbidden-wording scan of every user-visible screening-configuration text:
// labels, notices, band and age-group labels, and every kind of validation
// problem message (task 5.1; task 1.3 scanner).
// Requirements: ADS-5.13, ADS-6.3, ADS-6.6, ADS-6.7, ADS-8.6, ADS-12.5, INT-8.6.
import { describe, expect, it } from 'vitest';
import {
  SCREENING_CONFIG_TEXT,
  lastValidKeptText,
  validateBundledConfig,
  validateConfig,
} from '../../../src/core/config/index.ts';
import { formatFindings, scanCopy } from '../../support/forbidden-wording.ts';

type Mutable = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function defaults(): Mutable {
  const result = validateBundledConfig();
  if (!result.ok) throw new Error('defaults invalid');
  return structuredClone(result.config) as Mutable;
}

// Inputs that, together, produce every message template of validateConfig.
const BROKEN_INPUTS: ((cfg: Mutable) => unknown)[] = [
  () => null,
  (cfg) => {
    delete cfg.label;
    cfg.schemaVersion = 2;
    cfg.adjacentAgeGroups = 'maybe';
    cfg.exclude = true;
    cfg.unknownSetting = 1;
    cfg.reportingThreshold = 'x';
    cfg.bands = 'x';
    cfg.signals = [];
    return cfg;
  },
  (cfg) => {
    cfg.label = ' ';
    cfg.signals.onsetDate.conflictDays = 'x';
    cfg.ageGroups = {};
    cfg.recordLimit = Symbol.for('x');
    return cfg;
  },
  (cfg) => {
    for (const id of Object.keys(cfg.signals)) cfg.signals[id].weight = -1.5;
    for (const id of ['ageGroup', 'sex', 'onsetDate']) cfg.signals[id].conflictPenalty = -1;
    for (const id of [
      'ageGroup',
      'suspectProducts',
      'eventTerms',
      'onsetDate',
      'otherDates',
      'narrative',
    ]) {
      cfg.signals[id].approximateCredit = 1;
    }
    cfg.signals.suspectProducts.approximateThreshold = 0;
    cfg.signals.eventTerms.approximateThreshold = 2;
    cfg.narrativeThreshold = 0;
    cfg.signals.otherDates.toleranceDays = -1;
    cfg.signals.onsetDate.conflictDays = 1;
    cfg.reportingThreshold = 0;
    cfg.bands = [
      { id: 'a', label: 'A', minScore: 5 },
      { id: 'a', label: 'B', minScore: 101 },
      { id: 'c', label: 'C', minScore: 50 },
    ];
    cfg.criticalConflictRules = [{ signal: 'narrative', capBand: 'none' }];
    cfg.ageGroups = [
      { id: 'a', label: 'A', minYears: 1, maxYearsExclusive: null },
      { id: 'b', label: 'B', minYears: 5, maxYearsExclusive: 5 },
      { id: 'c', label: 'C', minYears: 9, maxYearsExclusive: 20 },
    ];
    cfg.minEvidenceCoverage = 101;
    cfg.recordLimit = 1;
    return cfg;
  },
  (cfg) => {
    cfg.bands = [];
    cfg.ageGroups = [];
    return cfg;
  },
];

function allProblems(): string[] {
  return BROKEN_INPUTS.flatMap((build) => {
    const result = validateConfig(build(defaults()));
    if (result.ok) throw new Error('expected an invalid configuration');
    return result.problems;
  });
}

function allTexts(): Record<string, string> {
  const cfg = defaults();
  const texts: Record<string, string> = { label: cfg.label };
  for (const [key, text] of Object.entries(SCREENING_CONFIG_TEXT)) texts[`text.${key}`] = text;
  texts.lastValidKept = lastValidKeptText('cfg_0123456789abcdef');
  for (const band of cfg.bands) texts[`band.${band.id}`] = band.label;
  for (const group of cfg.ageGroups) texts[`ageGroup.${group.id}`] = group.label;
  allProblems().forEach((problem, index) => (texts[`problem.${index}`] = problem));
  return texts;
}

describe('screening configuration texts: forbidden-wording scan', () => {
  it('the broken inputs produce messages for every rule V1 to V11', () => {
    const rules = new Set(allProblems().map((problem) => problem.split(':')[0]));
    expect([...rules].sort()).toEqual(
      ['V1', 'V2', 'V3', 'V4', 'V5', 'V6', 'V7', 'V8', 'V9', 'V10', 'V11'].sort(),
    );
  });

  it('finds no forbidden wording in any configuration text', () => {
    const findings = scanCopy(allTexts());
    expect(findings, `Forbidden wording found:\n${formatFindings(findings)}`).toEqual([]);
  });

  it('labels the configuration as unvalidated demonstration defaults', () => {
    expect(defaults().label).toMatch(/\(unvalidated\)$/);
    expect(SCREENING_CONFIG_TEXT.settingsPageLabel).toBe(
      'Unvalidated demonstration defaults for scientific-lead review',
    );
    expect(SCREENING_CONFIG_TEXT.valueLabel).toBe(
      'Unvalidated demonstration default; not a regulatory or clinical standard',
    );
    expect(SCREENING_CONFIG_TEXT.heuristicScore).toContain('not a probability');
  });

  it('negative control: the scanner reports an approval claim in a configuration label', () => {
    expect(
      scanCopy({ label: 'Clinically validated defaults, regulatory approval 2026' }).length,
    ).toBe(2);
  });
});
